import json
import re
from collections.abc import Callable
from time import perf_counter

from openai import BadRequestError, OpenAI
import sqlglot
from sqlglot import expressions as exp

DEFAULT_LLM_TIMEOUT = 30.0
MAX_HISTORY_TURNS = 6


SYSTEM_PROMPT = (
    "You are a Postgres SQL generator. "
    "Return only one read-only SELECT or WITH query using ONLY tables in the provided database schema. "
    "No explanation, no markdown. "
    "If the question cannot be answered from the provided schema or is unrelated to the database "
    "(e.g., general trivia, news, coding help), reply ONLY with `OUT_OF_SCOPE: <brief reason>` "
    "and never fabricate answers using literal SELECT statements."
)


def extract_sql(text: str) -> str:
    """Extract a single SQL statement from raw or fenced model output."""
    cleaned = text.strip()
    fence = re.search(r"```(?:sql)?\s*(.*?)```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    cleaned = re.sub(r"^sql\s+", "", cleaned, flags=re.IGNORECASE)
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    return cleaned


def _sanitize_history(history: list[dict[str, str]] | None) -> list[dict[str, str]]:
    if not history:
        return []
    cleaned: list[dict[str, str]] = []
    for turn in history[-MAX_HISTORY_TURNS:]:
        role = turn.get("role")
        content = (turn.get("content") or "").strip()
        if role in {"user", "assistant"} and content:
            cleaned.append({"role": role, "content": content[:1200]})
    return cleaned


def _build_messages(
    question: str,
    schema: str,
    *,
    allow_sampling: bool = False,
    history: list[dict[str, str]] | None = None,
) -> list[dict[str, str]]:
    system_content = SYSTEM_PROMPT
    if allow_sampling:
        system_content += (
            " If unsure about exact literal values (e.g. status or category), "
            "you may reply once with `SAMPLE: schema.table.column` to inspect up to 5 distinct values."
        )
    return [
        {"role": "system", "content": system_content},
        *_sanitize_history(history),
        {"role": "user", "content": f"Database schema:\n{schema}\n\nQuestion:\n{question}"},
    ]


def _extract_usage(response) -> dict[str, int]:
    usage = getattr(response, "usage", None)
    if usage is None:
        return {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    return {
        "prompt_tokens": int(getattr(usage, "prompt_tokens", 0) or 0),
        "completion_tokens": int(getattr(usage, "completion_tokens", 0) or 0),
        "total_tokens": int(getattr(usage, "total_tokens", 0) or 0),
    }


def _consume_completion(
    response,
    on_token: Callable[[str], None] | None = None,
) -> tuple[str, dict[str, int]]:
    """Collect text and usage from either a streaming OpenAI response or a mock object."""
    if hasattr(response, "choices"):
        content = response.choices[0].message.content or ""
        if on_token is not None and content:
            on_token(content)
        return content, _extract_usage(response)

    parts: list[str] = []
    usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    for chunk in response:
        if getattr(chunk, "usage", None) is not None:
            usage = _extract_usage(chunk)
        choices = getattr(chunk, "choices", None) or []
        if not choices:
            continue
        delta = getattr(choices[0], "delta", None)
        piece = getattr(delta, "content", None) if delta is not None else None
        if piece:
            parts.append(piece)
            if on_token is not None:
                on_token(piece)
    return "".join(parts), usage


def _create_completion_stream(
    client: OpenAI,
    *,
    model: str,
    messages: list[dict[str, str]],
    temperature: float = 0,
):
    try:
        return client.chat.completions.create(
            model=model,
            temperature=temperature,
            messages=messages,
            stream=True,
            stream_options={"include_usage": True},
        )
    except BadRequestError:
        # Fallback for OpenAI-compatible proxies that reject stream_options.
        return client.chat.completions.create(
            model=model,
            temperature=temperature,
            messages=messages,
            stream=True,
        )


def _complete_sql_with_usage(
    client: OpenAI,
    model: str,
    messages: list[dict[str, str]],
    on_token: Callable[[str], None] | None = None,
) -> tuple[str, dict[str, int]]:
    response = _create_completion_stream(client, model=model, messages=messages, temperature=0)
    content, usage = _consume_completion(response, on_token=on_token)
    return extract_sql(content), usage


def _complete_sql(
    client: OpenAI,
    model: str,
    messages: list[dict[str, str]],
    on_token: Callable[[str], None] | None = None,
) -> str:
    sql, _ = _complete_sql_with_usage(client, model, messages, on_token=on_token)
    return sql


def _create_client(settings) -> OpenAI:
    return OpenAI(
        api_key=settings.openai_api_key,
        base_url=settings.openai_base_url,
        timeout=DEFAULT_LLM_TIMEOUT,
    )


def test_llm_connection(settings) -> dict:
    """Verify that the configured OpenAI-compatible endpoint and model respond."""
    client = _create_client(settings)
    client.chat.completions.create(
        model=settings.openai_model,
        messages=[{"role": "user", "content": "Reply with ok."}],
        max_tokens=1,
    )
    return {"ok": True, "model": settings.openai_model}


def generate_sql(
    question: str,
    schema: str,
    settings,
    *,
    on_token: Callable[[str], None] | None = None,
    history: list[dict[str, str]] | None = None,
) -> str:
    """Generate a single SQL query from a natural-language question and schema."""
    client = _create_client(settings)
    return _complete_sql(
        client,
        settings.openai_model,
        _build_messages(question, schema, history=history),
        on_token=on_token,
    )


def propose_sql(
    question: str,
    schema: str,
    settings,
    *,
    on_token: Callable[[str], None] | None = None,
    history: list[dict[str, str]] | None = None,
) -> str:
    """Generate one read-only or DML (INSERT/UPDATE/DELETE with WHERE) SQL proposal."""
    client = _create_client(settings)
    messages = [
        {
            "role": "system",
            "content": (
                "You are a Postgres SQL generator. "
                "Return only one SQL statement using ONLY tables in the provided schema: SELECT, WITH, INSERT, "
                "UPDATE (with WHERE), or DELETE (with WHERE). No DDL (DROP/ALTER/TRUNCATE), no explanation, no markdown. "
                "If the question is unrelated to the database schema, reply ONLY with `OUT_OF_SCOPE: <brief reason>`."
            ),
        },
        *_sanitize_history(history),
        {"role": "user", "content": f"Database schema:\n{schema}\n\nQuestion:\n{question}"},
    ]
    return _complete_sql(client, settings.openai_model, messages, on_token=on_token)


def _extract_schema_table_names(schema: str) -> list[str]:
    tables: list[str] = []
    for raw_line in schema.splitlines():
        line = raw_line.strip()
        if not line or line == "No tables found." or "(" not in line:
            continue
        name = line.split("(", 1)[0].strip()
        if name and name not in tables:
            tables.append(name)
    return tables


def parse_out_of_scope(text: str) -> str | None:
    """Return the refusal reason if model output starts with OUT_OF_SCOPE:."""
    match = re.match(r"^OUT_OF_SCOPE:\s*(.+)$", text.strip(), flags=re.IGNORECASE | re.DOTALL)
    return match.group(1).strip() if match else None


def _format_refusal_message(reason: str | None, schema: str) -> str:
    base = reason or "I can only answer questions about the connected database."
    tables = _extract_schema_table_names(schema)
    if tables and "table" not in base.lower():
        preview = ", ".join(tables[:4])
        suffix = "..." if len(tables) > 4 else ""
        return f"{base} Available tables: {preview}{suffix}."
    return base


def _is_tableless_literal_select(sql: str) -> bool:
    """Detect constant SELECT queries with string literals and zero table references."""
    try:
        tree = sqlglot.parse_one(sql, read="postgres")
    except Exception:
        return False
    if not isinstance(tree, (exp.Select, exp.SetOperation)):
        return False
    has_tables = any(True for _ in tree.find_all(exp.Table))
    if has_tables:
        return False
    return any(isinstance(node, exp.Literal) and node.is_string for node in tree.walk())


def _parse_sample_request(text: str) -> tuple[str, str] | None:
    match = re.match(r"^SAMPLE:\s*([A-Za-z_][A-Za-z0-9_.]*)$", text.strip(), flags=re.IGNORECASE)
    if not match:
        return None
    parts = match.group(1).split(".")
    if len(parts) == 3:
        return f"{parts[0]}.{parts[1]}", parts[2]
    if len(parts) == 2:
        return parts[0], parts[1]
    return None


def run_sql_agent(
    question: str,
    schema: str,
    settings,
    execute_fn: Callable[[str], dict],
    validate_fn: Callable[[str], str] | None = None,
    *,
    max_attempts: int = 3,
    initial_generate_fn: Callable[[str, str, object], str] | None = None,
    non_retryable: tuple[type[BaseException], ...] = (),
    sample_fn: Callable[[str, str], list] | None = None,
    on_event: Callable[[dict], None] | None = None,
    history: list[dict[str, str]] | None = None,
) -> dict:
    """Generate, validate, and execute SQL, feeding errors or sample values back."""
    if max_attempts <= 0:
        raise ValueError("max_attempts must be positive")

    def emit(event: dict) -> None:
        if on_event is not None:
            on_event(event)

    messages = _build_messages(
        question,
        schema,
        allow_sampling=sample_fn is not None,
        history=history,
    )
    client: OpenAI | None = None
    attempt = 1
    sample_peeks = 0
    started = perf_counter()
    token_totals = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

    def refusal_result(reason: str | None, attempts_used: int) -> dict:
        return {
            "sql": "",
            "columns": [],
            "rows": [],
            "attempts": attempts_used,
            "out_of_scope": True,
            "answer": _format_refusal_message(reason, schema),
            "followups": [],
            "telemetry": {
                "model": settings.openai_model,
                "attempts": attempts_used,
                "sample_peeks": sample_peeks,
                "latency_ms": round((perf_counter() - started) * 1000, 2),
                **token_totals,
            },
        }

    if not schema.strip() or schema.strip() == "No tables found.":
        return refusal_result("No database tables are available to query.", 0)

    while attempt <= max_attempts:
        if attempt == 1 and sample_peeks == 0:
            emit({"type": "stage", "stage": "crafting", "attempt": attempt})
        elif sample_peeks > 0 and attempt == 1:
            emit({"type": "stage", "stage": "evaluating", "detail": "Evaluating sampled values", "attempt": attempt})
        else:
            emit({"type": "stage", "stage": "refining", "detail": f"Refining query (attempt {attempt})", "attempt": attempt})

        if attempt == 1 and sample_peeks == 0 and initial_generate_fn is not None:
            sql = initial_generate_fn(question, schema, settings)
            if sql:
                emit({"type": "sql_delta", "delta": sql})
        else:
            if client is None:
                client = _create_client(settings)
            sql, call_usage = _complete_sql_with_usage(
                client,
                settings.openai_model,
                messages,
                on_token=lambda tok: emit({"type": "sql_delta", "delta": tok}),
            )
            for key in token_totals:
                token_totals[key] += call_usage[key]

        out_of_scope_reason = parse_out_of_scope(sql)
        if out_of_scope_reason is not None:
            return refusal_result(out_of_scope_reason, attempt)

        if _is_tableless_literal_select(sql):
            return refusal_result(
                "This question cannot be answered from the connected database.",
                attempt,
            )

        sample_target = _parse_sample_request(sql) if sample_fn is not None and sample_peeks < 2 else None
        if sample_target is not None:
            sample_peeks += 1
            table_ref, col_name = sample_target
            emit({"type": "stage", "stage": "sampling", "detail": f"Peeking {table_ref}.{col_name}", "attempt": attempt})
            messages.append({"role": "assistant", "content": sql})
            try:
                samples = sample_fn(table_ref, col_name)
                feedback = (
                    f"Sample distinct values for {table_ref}.{col_name}: {samples}\n"
                    "Now return only one read-only SELECT or WITH query."
                )
            except Exception as exc:
                if non_retryable and isinstance(exc, non_retryable):
                    raise
                feedback = (
                    f"Could not sample {table_ref}.{col_name}: {exc}\n"
                    "Now return only one read-only SELECT or WITH query."
                )
            messages.append({"role": "user", "content": feedback})
            continue

        try:
            emit({"type": "stage", "stage": "evaluating", "detail": "Validating & running SQL", "attempt": attempt})
            safe_sql = validate_fn(sql) if validate_fn is not None else sql
            result = execute_fn(safe_sql)
            return {
                "sql": safe_sql,
                "columns": result["columns"],
                "rows": result["rows"],
                "attempts": attempt,
                "telemetry": {
                    "model": settings.openai_model,
                    "attempts": attempt,
                    "sample_peeks": sample_peeks,
                    "latency_ms": round((perf_counter() - started) * 1000, 2),
                    **token_totals,
                },
            }
        except Exception as exc:
            if (non_retryable and isinstance(exc, non_retryable)) or attempt == max_attempts:
                raise
            messages.append({"role": "assistant", "content": sql})
            messages.append(
                {
                    "role": "user",
                    "content": (
                        f"That SQL failed with error:\n{exc}\n\n"
                        "Fix the query using only valid tables and columns from the schema. "
                        "Return only one read-only SELECT or WITH query."
                    ),
                }
            )
            attempt += 1


class _JsonAnswerStreamer:
    """Incrementally extract the JSON `"answer"` string value from streamed chunks."""

    _KEY_RE = re.compile(r'"answer"\s*:\s*"')
    _SIMPLE_ESCAPES = {'"': '"', "\\": "\\", "/": "/", "n": "\n", "r": "\r", "t": "\t"}

    def __init__(self) -> None:
        self._buf = ""
        self._pos = 0
        self._state = "searching"
        self._escaped = False
        self._unicode_buf: str | None = None

    def feed(self, chunk: str) -> str:
        if not chunk or self._state == "done":
            return ""
        self._buf += chunk
        if self._state == "searching":
            match = self._KEY_RE.search(self._buf)
            if not match:
                return ""
            self._pos = match.end()
            self._state = "in_value"

        out: list[str] = []
        while self._pos < len(self._buf) and self._state == "in_value":
            ch = self._buf[self._pos]
            self._pos += 1
            if self._unicode_buf is not None:
                self._unicode_buf += ch
                if len(self._unicode_buf) == 4:
                    try:
                        out.append(chr(int(self._unicode_buf, 16)))
                    except ValueError:
                        out.append("\\u" + self._unicode_buf)
                    self._unicode_buf = None
                continue
            if self._escaped:
                self._escaped = False
                if ch == "u":
                    self._unicode_buf = ""
                    continue
                out.append(self._SIMPLE_ESCAPES.get(ch, ch))
                continue
            if ch == "\\":
                self._escaped = True
            elif ch == '"':
                self._state = "done"
                break
            else:
                out.append(ch)
        return "".join(out)


def _parse_summary_json(text: str) -> dict:
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict) and "answer" in parsed:
            followups = parsed.get("followups") or []
            return {
                "answer": str(parsed["answer"]).strip(),
                "followups": [str(item).strip() for item in followups[:2] if str(item).strip()],
            }
    except json.JSONDecodeError:
        pass
    return {"answer": cleaned, "followups": []}


def summarize_results(
    question: str,
    sql: str,
    columns: list[str],
    rows: list[list],
    settings,
    *,
    on_answer_delta: Callable[[str], None] | None = None,
) -> dict:
    """Summarize SQL query results into a concise answer and up to 2 follow-up questions."""
    client = _create_client(settings)
    preview = json.dumps({"columns": columns, "rows": rows[:20], "total_rows": len(rows)})
    response = _create_completion_stream(
        client,
        model=settings.openai_model,
        temperature=0,
        messages=[
            {
                "role": "system",
                "content": (
                    "Summarize SQL query results strictly from the provided rows. "
                    'Respond ONLY with JSON: {"answer": "1-2 short sentences", "followups": ["q1", "q2"]}.'
                ),
            },
            {
                "role": "user",
                "content": f"Question: {question}\nSQL: {sql}\nResults: {preview}",
            },
        ],
    )
    streamer = _JsonAnswerStreamer() if on_answer_delta is not None else None

    def _on_tok(tok: str) -> None:
        if streamer is not None and on_answer_delta is not None:
            piece = streamer.feed(tok)
            if piece:
                on_answer_delta(piece)

    content, _ = _consume_completion(response, on_token=_on_tok if on_answer_delta is not None else None)
    return _parse_summary_json(content)
