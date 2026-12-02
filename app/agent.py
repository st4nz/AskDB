import json
import re
from collections.abc import Callable
from time import perf_counter

from openai import OpenAI


SYSTEM_PROMPT = (
    "You are a Postgres SQL generator. "
    "Return only one read-only SELECT or WITH query. "
    "No explanation, no markdown."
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


def _build_messages(question: str, schema: str, *, allow_sampling: bool = False) -> list[dict[str, str]]:
    system_content = SYSTEM_PROMPT
    if allow_sampling:
        system_content += (
            " If unsure about exact literal values (e.g. status or category), "
            "you may reply once with `SAMPLE: schema.table.column` to inspect up to 5 distinct values."
        )
    return [
        {"role": "system", "content": system_content},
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


def _complete_sql_with_usage(
    client: OpenAI, model: str, messages: list[dict[str, str]]
) -> tuple[str, dict[str, int]]:
    response = client.chat.completions.create(
        model=model,
        temperature=0,
        messages=messages,
    )
    content = response.choices[0].message.content or ""
    return extract_sql(content), _extract_usage(response)


def _complete_sql(client: OpenAI, model: str, messages: list[dict[str, str]]) -> str:
    sql, _ = _complete_sql_with_usage(client, model, messages)
    return sql


def _create_client(settings) -> OpenAI:
    return OpenAI(api_key=settings.openai_api_key, base_url=settings.openai_base_url)


def test_llm_connection(settings) -> dict:
    """Verify that the configured OpenAI-compatible endpoint and model respond."""
    client = _create_client(settings)
    client.chat.completions.create(
        model=settings.openai_model,
        messages=[{"role": "user", "content": "Reply with ok."}],
        max_tokens=1,
    )
    return {"ok": True, "model": settings.openai_model}


def generate_sql(question: str, schema: str, settings) -> str:
    """Generate a single SQL query from a natural-language question and schema."""
    client = _create_client(settings)
    return _complete_sql(client, settings.openai_model, _build_messages(question, schema))


def propose_sql(question: str, schema: str, settings) -> str:
    """Generate one read-only or DML (INSERT/UPDATE/DELETE with WHERE) SQL proposal."""
    client = _create_client(settings)
    messages = [
        {
            "role": "system",
            "content": (
                "You are a Postgres SQL generator. "
                "Return only one SQL statement: SELECT, WITH, INSERT, UPDATE (with WHERE), "
                "or DELETE (with WHERE). No DDL (DROP/ALTER/TRUNCATE), no explanation, no markdown."
            ),
        },
        {"role": "user", "content": f"Database schema:\n{schema}\n\nQuestion:\n{question}"},
    ]
    return _complete_sql(client, settings.openai_model, messages)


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
) -> dict:
    """Generate, validate, and execute SQL, feeding errors or sample values back."""
    if max_attempts <= 0:
        raise ValueError("max_attempts must be positive")

    messages = _build_messages(question, schema, allow_sampling=sample_fn is not None)
    client: OpenAI | None = None
    attempt = 1
    sample_peeks = 0
    started = perf_counter()
    token_totals = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

    while attempt <= max_attempts:
        if attempt == 1 and sample_peeks == 0 and initial_generate_fn is not None:
            sql = initial_generate_fn(question, schema, settings)
        else:
            if client is None:
                client = _create_client(settings)
            sql, call_usage = _complete_sql_with_usage(client, settings.openai_model, messages)
            for key in token_totals:
                token_totals[key] += call_usage[key]

        sample_target = _parse_sample_request(sql) if sample_fn is not None and sample_peeks < 2 else None
        if sample_target is not None:
            sample_peeks += 1
            table_ref, col_name = sample_target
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
) -> dict:
    """Summarize SQL query results into a concise answer and up to 2 follow-up questions."""
    client = _create_client(settings)
    preview = json.dumps({"columns": columns, "rows": rows[:20], "total_rows": len(rows)})
    response = client.chat.completions.create(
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
    content = response.choices[0].message.content or ""
    return _parse_summary_json(content)
