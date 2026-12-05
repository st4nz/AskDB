import json
from pathlib import Path
import queue
import threading
from time import perf_counter
from typing import Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import openai
import psycopg
from pydantic import BaseModel

from app.agent import (
    _format_refusal_message,
    generate_sql,
    parse_out_of_scope,
    propose_sql,
    run_sql_agent,
    summarize_results,
    test_llm_connection,
)
from app.config import Settings, get_settings
from app.db import (
    delete_table_row,
    execute_readonly_query,
    execute_write_query,
    explain_readonly_sql,
    get_column_samples,
    get_schema,
    get_table_rows,
    import_csv_table,
    insert_table_row,
    update_table_row,
    validate_readonly_sql,
    validate_write_sql,
)
from app.rag import build_openai_embed_fn, retrieve_relevant_schema

app = FastAPI(title="AskDB")
INDEX_HTML = Path(__file__).resolve().parent / "static" / "index.html"
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


class LlmOverride(BaseModel):
    base_url: str | None = None
    api_key: str | None = None
    model: str | None = None


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class QueryRequest(BaseModel):
    question: str
    include_telemetry: bool = False
    explain: bool = False
    allow_write_proposal: bool = False
    auto_execute_writes: bool = False
    history: list[ChatTurn] | None = None
    llm: LlmOverride | None = None
    database_url: str | None = None


class SqlWriteRequest(BaseModel):
    sql: str
    confirm: bool = False
    database_url: str | None = None


class TableInsertRequest(BaseModel):
    table: str
    values: dict
    schema_name: str = "public"
    database_url: str | None = None


class TableUpdateRequest(BaseModel):
    table: str
    pk: dict
    updates: dict
    schema_name: str = "public"
    database_url: str | None = None


class TableDeleteRequest(BaseModel):
    table: str
    pk: dict
    schema_name: str = "public"
    database_url: str | None = None


class CsvImportRequest(BaseModel):
    table_name: str
    csv_text: str
    schema_name: str = "public"
    database_url: str | None = None


class SqlRequest(BaseModel):
    sql: str
    max_rows: int = 200
    database_url: str | None = None


class SampleRequest(BaseModel):
    table: str
    column: str
    schema_name: str = "public"
    limit: int = 5
    database_url: str | None = None


class TableRequest(BaseModel):
    table: str
    schema_name: str = "public"
    page: int = 1
    page_size: int = 50
    database_url: str | None = None


class DbConnectionRequest(BaseModel):
    database_url: str


def _resolve_db_url(override_url: str | None) -> str:
    if override_url and override_url.strip():
        return override_url.strip()
    return get_settings().database_url


def _resolve_llm_settings(
    base_settings, override: LlmOverride | None, database_url: str | None = None
) -> Settings:
    db_url = database_url.strip() if database_url and database_url.strip() else base_settings.database_url
    if override is None:
        return (
            base_settings
            if db_url == base_settings.database_url
            else Settings(
                database_url=db_url,
                openai_api_key=base_settings.openai_api_key,
                openai_model=base_settings.openai_model,
                openai_base_url=base_settings.openai_base_url,
            )
        )
    base_url = override.base_url.strip() if override.base_url else base_settings.openai_base_url
    api_key = override.api_key.strip() if override.api_key else base_settings.openai_api_key
    model = override.model.strip() if override.model else base_settings.openai_model
    if not api_key:
        raise ValueError("API key is required")
    if not model:
        raise ValueError("Model name is required")
    return Settings(
        database_url=db_url,
        openai_api_key=api_key,
        openai_model=model,
        openai_base_url=base_url or None,
    )


def _map_exception_to_http(exc: Exception, *, fallback_detail: str = "Failed to process query") -> HTTPException:
    """Map domain, database, and LLM errors to consistent HTTPException values."""
    if isinstance(exc, HTTPException):
        return exc
    if isinstance(exc, ValueError):
        return HTTPException(status_code=400, detail=str(exc))
    if isinstance(exc, psycopg.errors.QueryCanceled):
        return HTTPException(status_code=504, detail="Database query timed out")
    if isinstance(exc, psycopg.OperationalError):
        return HTTPException(status_code=503, detail="Database unavailable")
    if isinstance(exc, psycopg.Error):
        return HTTPException(status_code=422, detail=f"Generated SQL failed: {exc}")
    if isinstance(exc, openai.OpenAIError):
        return HTTPException(status_code=502, detail=f"LLM request failed: {exc}")
    return HTTPException(status_code=500, detail=fallback_detail)


def _run_with_http_errors(fn, *, fallback_detail: str = "Failed to process query"):
    """Map domain, database, and LLM errors to consistent HTTP status codes."""
    try:
        return fn()
    except Exception as exc:
        raise _map_exception_to_http(exc, fallback_detail=fallback_detail) from exc


@app.get("/", response_class=HTMLResponse)
def index():
    dist_index = FRONTEND_DIST / "index.html"
    target = dist_index if dist_index.is_file() else INDEX_HTML
    return target.read_text(encoding="utf-8")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/schema")
def schema(database_url: str | None = None):
    return _run_with_http_errors(
        lambda: {"schema": get_schema(_resolve_db_url(database_url))},
        fallback_detail="Failed to load schema",
    )


@app.post("/db/test")
def db_test(request: DbConnectionRequest):
    db_url = request.database_url.strip()
    if not db_url:
        raise HTTPException(status_code=400, detail="DATABASE_URL is required")

    def _exec():
        schema_text = get_schema(db_url, use_cache=False)
        tables = (
            0
            if schema_text == "No tables found."
            else len([line for line in schema_text.splitlines() if line.strip()])
        )
        return {"ok": True, "tables": tables}

    return _run_with_http_errors(_exec, fallback_detail="Failed to connect to database")


@app.post("/sql")
def run_sql(request: SqlRequest):
    def _exec():
        db_url = _resolve_db_url(request.database_url)
        safe_sql = validate_readonly_sql(request.sql)
        started = perf_counter()
        result = execute_readonly_query(db_url, safe_sql, max_rows=request.max_rows)
        return {
            "sql": safe_sql,
            "columns": result["columns"],
            "rows": result["rows"],
            "latency_ms": round((perf_counter() - started) * 1000, 2),
        }

    return _run_with_http_errors(_exec, fallback_detail="Failed to execute SQL")


@app.post("/sql/explain")
def explain_sql(request: SqlRequest):
    def _exec():
        db_url = _resolve_db_url(request.database_url)
        return explain_readonly_sql(db_url, request.sql)

    return _run_with_http_errors(_exec, fallback_detail="Failed to explain SQL")


@app.post("/sql/write")
def run_sql_write(request: SqlWriteRequest):
    if not request.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation (confirm=true) is required")

    def _exec():
        db_url = _resolve_db_url(request.database_url)
        started = perf_counter()
        result = execute_write_query(db_url, request.sql)
        return {**result, "latency_ms": round((perf_counter() - started) * 1000, 2)}

    return _run_with_http_errors(_exec, fallback_detail="Failed to execute write SQL")


@app.post("/table/insert")
def table_insert(request: TableInsertRequest):
    return _run_with_http_errors(
        lambda: insert_table_row(
            _resolve_db_url(request.database_url),
            request.table,
            request.values,
            schema=request.schema_name,
        ),
        fallback_detail="Failed to insert row",
    )


@app.post("/table/update")
def table_update(request: TableUpdateRequest):
    return _run_with_http_errors(
        lambda: update_table_row(
            _resolve_db_url(request.database_url),
            request.table,
            request.pk,
            request.updates,
            schema=request.schema_name,
        ),
        fallback_detail="Failed to update row",
    )


@app.post("/table/delete")
def table_delete(request: TableDeleteRequest):
    return _run_with_http_errors(
        lambda: delete_table_row(
            _resolve_db_url(request.database_url),
            request.table,
            request.pk,
            schema=request.schema_name,
        ),
        fallback_detail="Failed to delete row",
    )


@app.post("/import/csv")
def import_csv(request: CsvImportRequest):
    return _run_with_http_errors(
        lambda: import_csv_table(
            _resolve_db_url(request.database_url),
            request.table_name,
            request.csv_text,
            schema=request.schema_name,
        ),
        fallback_detail="Failed to import CSV",
    )


@app.post("/sample")
def sample(request: SampleRequest):
    def _exec():
        db_url = _resolve_db_url(request.database_url)
        samples = get_column_samples(
            db_url,
            request.table,
            request.column,
            schema=request.schema_name,
            limit=request.limit,
        )
        return {"table": request.table, "column": request.column, "samples": samples}

    return _run_with_http_errors(_exec, fallback_detail="Failed to sample column")


@app.post("/table")
def table_rows(request: TableRequest):
    def _exec():
        db_url = _resolve_db_url(request.database_url)
        return get_table_rows(
            db_url,
            request.table,
            schema=request.schema_name,
            page=request.page,
            page_size=request.page_size,
        )

    return _run_with_http_errors(_exec, fallback_detail="Failed to load table rows")


@app.post("/llm/test")
def llm_test(request: LlmOverride):
    def _exec():
        settings = _resolve_llm_settings(get_settings(), request)
        return test_llm_connection(settings)

    return _run_with_http_errors(_exec, fallback_detail="Failed to reach LLM endpoint")


def _prepare_query_context(question: str, request: QueryRequest):
    base_settings = get_settings()
    settings = _resolve_llm_settings(base_settings, request.llm, request.database_url)
    embed_fn = build_openai_embed_fn(settings)
    schema_text = retrieve_relevant_schema(
        question,
        get_schema(settings.database_url),
        embed_fn=embed_fn,
    )
    history = (
        [{"role": t.role, "content": t.content} for t in request.history]
        if request.history
        else None
    )
    return settings, schema_text, history


def _resolve_proposed_sql(
    proposed: str,
    schema_text: str,
    database_url: str,
    *,
    auto_execute_writes: bool,
) -> tuple[str, object]:
    reason = parse_out_of_scope(proposed)
    if reason is not None:
        return (
            "done",
            {
                "sql": "",
                "columns": [],
                "rows": [],
                "answer": _format_refusal_message(reason, schema_text),
                "followups": [],
            },
        )
    try:
        validate_readonly_sql(proposed)
        return ("readonly", proposed)
    except ValueError:
        safe_write = validate_write_sql(proposed)
        if auto_execute_writes:
            executed = execute_write_query(database_url, safe_write)
            return (
                "done",
                {
                    "sql": safe_write,
                    "columns": executed["columns"],
                    "rows": executed["rows"],
                    "rowcount": executed["rowcount"],
                    "answer": f"YOLO mode executed write SQL ({executed['rowcount']} row(s) affected).",
                    "followups": [],
                },
            )
        return (
            "done",
            {
                "sql": safe_write,
                "columns": [],
                "rows": [],
                "requires_approval": True,
                "answer": "Write SQL proposed. Review it in the editor and click Approve & Execute to apply.",
                "followups": [],
            },
        )


@app.post("/query")
def query(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    def _exec():
        settings, schema_text, history = _prepare_query_context(question, request)

        initial_fn = generate_sql
        if request.allow_write_proposal or request.auto_execute_writes:
            proposed = (
                propose_sql(question, schema_text, settings, history=history)
                if history
                else propose_sql(question, schema_text, settings)
            )
            kind, outcome = _resolve_proposed_sql(
                proposed,
                schema_text,
                settings.database_url,
                auto_execute_writes=request.auto_execute_writes,
            )
            if kind == "done":
                return outcome
            initial_fn = lambda _q, _s, _c: outcome

        agent_kwargs = {"history": history} if history else {}
        result = run_sql_agent(
            question,
            schema_text,
            settings,
            execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
            validate_fn=validate_readonly_sql,
            initial_generate_fn=initial_fn,
            non_retryable=(psycopg.OperationalError,),
            sample_fn=lambda t, c: get_column_samples(settings.database_url, t, c),
            **agent_kwargs,
        )
        payload = {"sql": result["sql"], "columns": result["columns"], "rows": result["rows"]}
        if result.get("out_of_scope"):
            payload["answer"] = result["answer"]
            payload["followups"] = result.get("followups", [])
        elif request.explain:
            summary = summarize_results(
                question, result["sql"], result["columns"], result["rows"], settings
            )
            payload["answer"] = summary["answer"]
            payload["followups"] = summary["followups"]
        if request.include_telemetry:
            payload["telemetry"] = result["telemetry"]
        return payload

    return _run_with_http_errors(_exec)


@app.post("/query/stream")
def query_stream(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    events: queue.Queue[dict | None] = queue.Queue()

    def emit(event: dict) -> None:
        events.put(event)

    def worker() -> None:
        try:
            emit({"type": "stage", "stage": "thinking", "detail": "Mapping database schema"})
            settings, schema_text, history = _prepare_query_context(question, request)

            initial_fn = None
            if request.allow_write_proposal or request.auto_execute_writes:
                emit({"type": "stage", "stage": "crafting", "detail": "Proposing SQL statement"})
                proposed = propose_sql(
                    question,
                    schema_text,
                    settings,
                    on_token=lambda tok: emit({"type": "sql_delta", "delta": tok}),
                    history=history,
                )
                kind, outcome = _resolve_proposed_sql(
                    proposed,
                    schema_text,
                    settings.database_url,
                    auto_execute_writes=request.auto_execute_writes,
                )
                if kind == "done":
                    payload = outcome  # type: ignore[assignment]
                    emit(
                        {
                            "type": "result",
                            "sql": payload["sql"],
                            "columns": payload["columns"],
                            "rows": payload["rows"],
                            **({"rowcount": payload["rowcount"]} if "rowcount" in payload else {}),
                            **(
                                {"requires_approval": True}
                                if payload.get("requires_approval")
                                else {}
                            ),
                        }
                    )
                    emit(
                        {
                            "type": "done",
                            "answer": payload["answer"],
                            "followups": payload["followups"],
                        }
                    )
                    return
                initial_fn = lambda _q, _s, _c: outcome

            result = run_sql_agent(
                question,
                schema_text,
                settings,
                execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
                validate_fn=validate_readonly_sql,
                initial_generate_fn=initial_fn,
                non_retryable=(psycopg.OperationalError,),
                sample_fn=lambda t, c: get_column_samples(settings.database_url, t, c),
                on_event=emit,
                history=history,
            )
            result_event: dict = {
                "type": "result",
                "sql": result["sql"],
                "columns": result["columns"],
                "rows": result["rows"],
            }
            if request.include_telemetry:
                result_event["telemetry"] = result["telemetry"]
            emit(result_event)

            if result.get("out_of_scope"):
                emit({"type": "done", "answer": result["answer"], "followups": []})
            elif request.explain:
                emit({"type": "stage", "stage": "distilling", "detail": "Evaluating results & distilling insights"})
                summary = summarize_results(
                    question,
                    result["sql"],
                    result["columns"],
                    result["rows"],
                    settings,
                    on_answer_delta=lambda tok: emit({"type": "answer_delta", "delta": tok}),
                )
                emit(
                    {
                        "type": "done",
                        "answer": summary["answer"],
                        "followups": summary["followups"],
                    }
                )
            else:
                emit({"type": "done", "answer": None, "followups": []})
        except Exception as exc:
            http_exc = _map_exception_to_http(exc)
            emit({"type": "error", "status": http_exc.status_code, "detail": http_exc.detail})
        finally:
            events.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def event_generator():
        while True:
            item = events.get()
            if item is None:
                break
            yield f"data: {json.dumps(item)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
