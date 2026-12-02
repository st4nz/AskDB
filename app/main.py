from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
import openai
import psycopg
from pydantic import BaseModel

from app.agent import generate_sql, run_sql_agent, summarize_results
from app.config import get_settings
from app.db import execute_readonly_query, get_column_samples, get_schema, validate_readonly_sql
from app.rag import retrieve_relevant_schema

app = FastAPI(title="Text-to-SQL Agent")
INDEX_HTML = Path(__file__).resolve().parent / "static" / "index.html"


class QueryRequest(BaseModel):
    question: str
    include_telemetry: bool = False
    explain: bool = False


@app.get("/", response_class=HTMLResponse)
def index():
    return INDEX_HTML.read_text(encoding="utf-8")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/schema")
def schema():
    try:
        settings = get_settings()
        return {"schema": get_schema(settings.database_url)}
    except psycopg.OperationalError as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Failed to load schema") from exc


@app.post("/query")
def query(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    try:
        settings = get_settings()
        schema = retrieve_relevant_schema(question, get_schema(settings.database_url))
        result = run_sql_agent(
            question,
            schema,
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
        raise HTTPException(status_code=500, detail="Failed to process query") from exc
