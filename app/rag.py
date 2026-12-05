from collections.abc import Callable
import math
import re
import time as _time

from openai import OpenAI
import psycopg

DEFAULT_EMBED_MODEL = "text-embedding-3-small"
_EMBED_CACHE: dict[tuple[str, str, str], tuple[float, list[float]]] = {}


def clear_embedding_cache() -> None:
    _EMBED_CACHE.clear()


def build_openai_embed_fn(
    settings,
    *,
    model: str = DEFAULT_EMBED_MODEL,
    ttl_seconds: int = 300,
) -> Callable[[list[str]], list[list[float]]]:
    """Build a cached OpenAI-compatible embedding function for schema retrieval."""
    base_url = getattr(settings, "openai_base_url", None) or ""
    api_key = getattr(settings, "openai_api_key", None) or ""

    def embed(texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        now = _time.monotonic()
        results: dict[str, list[float]] = {}
        missing: list[str] = []
        for text in texts:
            key = (base_url, model, text)
            cached = _EMBED_CACHE.get(key)
            if cached is not None and (ttl_seconds <= 0 or now - cached[0] < ttl_seconds):
                results[text] = cached[1]
            elif text not in results and text not in missing:
                missing.append(text)

        if missing:
            client = OpenAI(api_key=api_key, base_url=base_url or None, timeout=15.0)
            resp = client.embeddings.create(model=model, input=missing)
            for item, vec in zip(missing, [d.embedding for d in resp.data]):
                results[item] = vec
                if ttl_seconds > 0:
                    _EMBED_CACHE[(base_url, model, item)] = (now, vec)

        return [results[t] for t in texts]

    return embed


def parse_schema_tables(schema_text: str) -> list[dict]:
    """Parse compact schema lines into table metadata with FK target table names."""
    tables = []
    for raw_line in schema_text.splitlines():
        line = raw_line.strip()
        if not line or "(" not in line:
            continue
        table_name = line.split("(", 1)[0].strip()
        refs = []
        for ref_schema, ref_table in re.findall(r"->\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\.", line):
            target = f"{ref_schema}.{ref_table}"
            if target not in refs:
                refs.append(target)
        tables.append({"table": table_name, "line": line, "refs": refs})
    return tables


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-z0-9]+", text.lower()) if len(tok) > 1}


def _lexical_score(question: str, entry: dict) -> float:
    q_tokens = _tokenize(question)
    if not q_tokens:
        return 0.0
    table_tokens = _tokenize(entry["table"])
    line_tokens = _tokenize(entry["line"])
    return len(q_tokens & line_tokens) + 1.5 * len(q_tokens & table_tokens)


def _cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def retrieve_relevant_schema(
    question: str,
    schema_text: str,
    *,
    top_k: int = 8,
    embed_fn: Callable[[list[str]], list[list[float]]] | None = None,
) -> str:
    """Select the top-k relevant tables (via embeddings or lexical score) plus 1-hop FK neighbors."""
    tables = parse_schema_tables(schema_text)
    if not tables or top_k <= 0 or len(tables) <= top_k:
        return schema_text

    scores: list[float] | None = None
    if embed_fn is not None:
        try:
            vectors = embed_fn([question, *(entry["line"] for entry in tables)])
            if len(vectors) == len(tables) + 1:
                q_vec, table_vecs = vectors[0], vectors[1:]
                scores = [_cosine_similarity(q_vec, tv) for tv in table_vecs]
        except Exception:
            scores = None

    if scores is None:
        scores = [_lexical_score(question, entry) for entry in tables]

    ranked_indices = sorted(range(len(tables)), key=lambda i: scores[i], reverse=True)[:top_k]
    selected_names = {tables[i]["table"] for i in ranked_indices}

    # Expand 1-hop FK targets so joins remain valid.
    for i in ranked_indices:
        for ref in tables[i]["refs"]:
            selected_names.add(ref)

    return "\n".join(entry["line"] for entry in tables if entry["table"] in selected_names)


def _format_vector(vec: list[float]) -> str:
    return "[" + ",".join(str(float(x)) for x in vec) + "]"


class PgVectorSchemaStore:
    """Optional persistent pgvector store for large database schemas."""

    def __init__(self, dims: int = 1536):
        if dims <= 0:
            raise ValueError("dims must be positive")
        self.dims = int(dims)

    def index_schema(
        self,
        database_url: str,
        schema_text: str,
        embed_fn: Callable[[list[str]], list[list[float]]],
    ) -> int:
        tables = parse_schema_tables(schema_text)
        if not tables:
            return 0
        vectors = embed_fn([entry["line"] for entry in tables])
        with psycopg.connect(database_url) as conn:
            with conn.cursor() as cur:
                cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
                cur.execute(
                    f"""
                    CREATE TABLE IF NOT EXISTS schema_embeddings (
                        table_name TEXT PRIMARY KEY,
                        schema_line TEXT NOT NULL,
                        embedding vector({self.dims}) NOT NULL
                    )
                    """
                )
                for entry, vec in zip(tables, vectors):
                    cur.execute(
                        """
                        INSERT INTO schema_embeddings (table_name, schema_line, embedding)
                        VALUES (%s, %s, %s::vector)
                        ON CONFLICT (table_name) DO UPDATE
                        SET schema_line = EXCLUDED.schema_line,
                            embedding = EXCLUDED.embedding
                        """,
                        (entry["table"], entry["line"], _format_vector(vec)),
                    )
        return len(tables)

    def search(
        self,
        database_url: str,
        question: str,
        embed_fn: Callable[[list[str]], list[list[float]]],
        *,
        top_k: int = 5,
    ) -> list[str]:
        q_vec = embed_fn([question])[0]
        with psycopg.connect(database_url) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT schema_line
                    FROM schema_embeddings
                    ORDER BY embedding <=> %s::vector
                    LIMIT %s
                    """,
                    (_format_vector(q_vec), int(top_k)),
                )
                return [row[0] for row in cur.fetchall()]
