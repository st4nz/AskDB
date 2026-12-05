from types import SimpleNamespace

from app.rag import (
    PgVectorSchemaStore,
    build_openai_embed_fn,
    clear_embedding_cache,
    parse_schema_tables,
    retrieve_relevant_schema,
)


BIG_SCHEMA = "\n".join(
    [
        "public.users(id integer PK, email text)",
        "public.orders(id integer PK, user_id integer -> public.users.id, total numeric)",
        "public.products(id integer PK, sku text, price numeric)",
        "public.warehouses(id integer PK, region text)",
        "public.audit_logs(id integer PK, actor text, action text)",
        "public.sessions(id integer PK, token text, expires_at timestamp)",
    ]
)


def test_parse_schema_tables_extracts_fk_references():
    tables = parse_schema_tables(BIG_SCHEMA)
    assert len(tables) == 6
    orders = next(t for t in tables if t["table"] == "public.orders")
    assert orders["refs"] == ["public.users"]


def test_retrieve_relevant_schema_returns_full_when_within_top_k():
    assert retrieve_relevant_schema("anything", BIG_SCHEMA, top_k=6) == BIG_SCHEMA


def test_retrieve_relevant_schema_selects_relevant_and_expands_fk_neighbors():
    # Lexical fallback: "orders total" matches public.orders; FK expansion brings public.users
    selected = retrieve_relevant_schema("total orders", BIG_SCHEMA, top_k=1)
    assert "public.orders(" in selected
    assert "public.users(" in selected
    assert "public.sessions(" not in selected


def test_retrieve_relevant_schema_uses_embeddings_when_provided():
    def fake_embed(texts):
        # texts[0] is question; tables follow
        vectors = []
        for t in texts:
            if "products" in t or "price" in t:
                vectors.append([1.0, 0.0])
            else:
                vectors.append([0.0, 1.0])
        return vectors

    selected = retrieve_relevant_schema("item price", BIG_SCHEMA, top_k=1, embed_fn=fake_embed)
    assert selected == "public.products(id integer PK, sku text, price numeric)"


def test_pgvector_schema_store_indexes_and_searches(monkeypatch):
    executed = []

    class FakeCursor:
        def execute(self, query, params=None):
            executed.append((str(query), params))

        def fetchall(self):
            return [("public.orders(id integer PK, user_id integer -> public.users.id, total numeric)",)]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.rag.psycopg.connect", lambda url: FakeConn())

    store = PgVectorSchemaStore(dims=2)
    store.index_schema(
        "postgresql://db",
        "public.orders(id integer PK, user_id integer -> public.users.id, total numeric)",
        embed_fn=lambda texts: [[0.5, 0.5] for _ in texts],
    )
    matches = store.search(
        "postgresql://db",
        "order totals",
        embed_fn=lambda texts: [[0.5, 0.5] for _ in texts],
        top_k=2,
    )

    assert matches == [
        "public.orders(id integer PK, user_id integer -> public.users.id, total numeric)"
    ]
    assert any("CREATE EXTENSION IF NOT EXISTS vector" in q for q, _ in executed)
    assert any("<=>" in q for q, _ in executed)


def test_build_openai_embed_fn_caches_repeated_texts(monkeypatch):
    clear_embedding_cache()
    calls = []

    class FakeEmbeddings:
        def create(self, *, model, input):
            calls.append((model, list(input)))
            return SimpleNamespace(
                data=[SimpleNamespace(embedding=[float(len(text)), 1.0]) for text in input]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.embeddings = FakeEmbeddings()

    monkeypatch.setattr("app.rag.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_base_url=None)
    embed_fn = build_openai_embed_fn(settings, model="text-embed-test")

    first = embed_fn(["users", "orders"])
    second = embed_fn(["orders", "products"])

    assert first == [[5.0, 1.0], [6.0, 1.0]]
    assert second == [[6.0, 1.0], [8.0, 1.0]]
    assert calls == [
        ("text-embed-test", ["users", "orders"]),
        ("text-embed-test", ["products"]),
    ]