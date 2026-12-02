from pathlib import Path
from time import perf_counter

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
import openai
import psycopg
from pydantic import BaseModel

from app.agent import generate_sql, propose_sql, run_sql_agent, summarize_results, test_llm_connection
from app.config import Settings, get_settings
from app.db import (
    delete_table_row,
    execute_readonly_query,
    execute_write_query,
    get_column_samples,
    get_schema,
    get_table_rows,
    import_csv_table,
    insert_table_row,
    update_table_row,
    validate_readonly_sql,
    validate_write_sql,
)
from app.rag import retrieve_relevant_schema

app = FastAPI(title="Text-to-SQL Agent")
INDEX_HTML = Path(__file__).resolve().parent / "static" / "index.html"
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


class LlmOverride(BaseModel):
    base_url: str | None = None
    api_key: str | None = None
    model: str | None = None


class QueryRequest(BaseModel):
    question: str
    include_telemetry: bool = False
    explain: bool = False
    allow_write_proposal: bool = False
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


def _run_with_http_errors(fn, *, fallback_detail: str = "Failed to process query"):
    """Map domain, database, and LLM errors to consistent HTTP status codes."""
    try:
        return fn()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except psycopg.errors.QueryCanceled as exc:
        raise HTTPException(status_code=504, detail="Database query timed out") from exc
    except psycopg.OperationalError as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc
    except psycopg.Error as exc:
        raise HTTPException(status_code=422, detail=f"Generated SQL failed: {exc}") from exc
    except openai.OpenAIError as exc:
        raise HTTPException(status_code=502, detail=f"LLM request failed: {exc}") from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=fallback_detail) from exc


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


@app.post("/query")
def query(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    def _exec():
        base_settings = get_settings()
        settings = _resolve_llm_settings(base_settings, request.llm, request.database_url)
        schema_text = retrieve_relevant_schema(question, get_schema(settings.database_url))

        initial_fn = generate_sql
        if request.allow_write_proposal:
            proposed = propose_sql(question, schema_text, settings)
            try:
                validate_readonly_sql(proposed)
                initial_fn = lambda _q, _s, _c: proposed
            except ValueError:
                safe_write = validate_write_sql(proposed)
                return {
                    "sql": safe_write,
                    "columns": [],
                    "rows": [],
                    "requires_approval": True,
                    "answer": "Write SQL proposed. Review it in the editor and click Approve & Execute to apply.",
                    "followups": [],
                }

        result = run_sql_agent(
            question,
            schema_text,
            settings,
            execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
            validate_fn=validate_readonly_sql,
            initial_generate_fn=initial_fn,
            non_retryable=(psycopg.OperationalError,),
            sample_fn=lambda t, c: get_column_samples(settings.database_url, t, c),
        )
        payload = {"sql": result["sql"], "columns": result["columns"], "rows": result["rows"]}
        if request.explain:
            summary = summarize_results(
                question, result["sql"], result["columns"], result["rows"], settings
            )
            payload["answer"] = summary["answer"]
            payload["followups"] = summary["followups"]
        if request.include_telemetry:
            payload["telemetry"] = result["telemetry"]
        return payload

    return _run_with_http_errors(_exec)
