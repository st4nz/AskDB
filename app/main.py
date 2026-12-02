from pathlib import Path
from time import perf_counter

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
import openai
import psycopg
from pydantic import BaseModel

from app.agent import generate_sql, run_sql_agent, summarize_results
from app.config import get_settings
from app.db import (
    execute_readonly_query,
    get_column_samples,
    get_schema,
    get_table_rows,
    validate_readonly_sql,
)
from app.rag import retrieve_relevant_schema

app = FastAPI(title="Text-to-SQL Agent")
INDEX_HTML = Path(__file__).resolve().parent / "static" / "index.html"
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


class QueryRequest(BaseModel):
    question: str
    include_telemetry: bool = False
    explain: bool = False


class SqlRequest(BaseModel):
    sql: str
    max_rows: int = 200


class SampleRequest(BaseModel):
    table: str
    column: str
    schema_name: str = "public"
    limit: int = 5


class TableRequest(BaseModel):
    table: str
    schema_name: str = "public"
    page: int = 1
    page_size: int = 50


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
def schema():
    return _run_with_http_errors(
        lambda: {"schema": get_schema(get_settings().database_url)},
        fallback_detail="Failed to load schema",
    )


@app.post("/sql")
def run_sql(request: SqlRequest):
    def _exec():
        settings = get_settings()
        safe_sql = validate_readonly_sql(request.sql)
        started = perf_counter()
        result = execute_readonly_query(settings.database_url, safe_sql, max_rows=request.max_rows)
        return {
            "sql": safe_sql,
            "columns": result["columns"],
            "rows": result["rows"],
            "latency_ms": round((perf_counter() - started) * 1000, 2),
        }

    return _run_with_http_errors(_exec, fallback_detail="Failed to execute SQL")


@app.post("/sample")
def sample(request: SampleRequest):
    def _exec():
        settings = get_settings()
        samples = get_column_samples(
            settings.database_url,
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
        settings = get_settings()
        return get_table_rows(
            settings.database_url,
            request.table,
            schema=request.schema_name,
            page=request.page,
            page_size=request.page_size,
        )

    return _run_with_http_errors(_exec, fallback_detail="Failed to load table rows")


@app.post("/query")
def query(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    def _exec():
        settings = get_settings()
        schema_text = retrieve_relevant_schema(question, get_schema(settings.database_url))
        result = run_sql_agent(
            question,
            schema_text,
            settings,
            execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
            validate_fn=validate_readonly_sql,
            initial_generate_fn=generate_sql,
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
