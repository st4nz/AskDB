from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from app.agent import generate_sql, run_sql_agent
from app.config import get_settings
from app.db import execute_readonly_query, get_schema, validate_readonly_sql

app = FastAPI(title="Text-to-SQL Agent")


class QueryRequest(BaseModel):
    question: str


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/query")
def query(request: QueryRequest):
    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question must not be empty")

    try:
        settings = get_settings()
        schema = get_schema(settings.database_url)
        result = run_sql_agent(
            question,
            schema,
            settings,
            execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
            validate_fn=validate_readonly_sql,
            initial_generate_fn=generate_sql,
        )
        return {"sql": result["sql"], "columns": result["columns"], "rows": result["rows"]}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Failed to process query") from exc
