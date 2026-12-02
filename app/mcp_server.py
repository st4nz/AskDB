import openai
import psycopg
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.agent import generate_sql, run_sql_agent
from app.config import get_settings
from app.db import (
    DEFAULT_MAX_ROWS,
    execute_readonly_query,
    get_column_samples,
    get_schema,
    validate_readonly_sql,
)
from app.rag import retrieve_relevant_schema

mcp = MCPServer("text-to-sql-agent")


@mcp.tool()
def describe_schema(refresh: bool = False) -> str:
    """Return the Postgres schema with columns, primary keys, and foreign keys."""
    settings = get_settings()
    return get_schema(settings.database_url, use_cache=not refresh)


@mcp.tool()
def sample_column(table: str, column: str, schema: str = "public", limit: int = 5) -> dict:
    """Return up to 5 distinct non-null values from a table column to verify literals."""
    settings = get_settings()
    try:
        samples = get_column_samples(
            settings.database_url, table, column, schema=schema, limit=limit
        )
        return {"samples": samples}
    except (ValueError, psycopg.Error) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
def run_readonly_sql(sql: str, max_rows: int = DEFAULT_MAX_ROWS) -> dict:
    """Validate and execute a single read-only Postgres SELECT or WITH query."""
    settings = get_settings()
    try:
        return execute_readonly_query(settings.database_url, sql, max_rows=max_rows)
    except (ValueError, psycopg.Error) as exc:
        raise ToolError(str(exc)) from exc


@mcp.tool()
def ask_database(question: str, max_attempts: int = 3) -> dict:
    """Translate a plain-English question into safe read-only SQL and return rows."""
    cleaned = question.strip()
    if not cleaned:
        raise ToolError("Question must not be empty")

    settings = get_settings()
    try:
        schema = retrieve_relevant_schema(cleaned, get_schema(settings.database_url))
        return run_sql_agent(
            cleaned,
            schema,
            settings,
            execute_fn=lambda sql: execute_readonly_query(settings.database_url, sql),
            validate_fn=validate_readonly_sql,
            max_attempts=max_attempts,
            initial_generate_fn=generate_sql,
            non_retryable=(psycopg.OperationalError,),
            sample_fn=lambda t, c: get_column_samples(settings.database_url, t, c),
        )
    except (ValueError, psycopg.Error, openai.OpenAIError) as exc:
        raise ToolError(str(exc)) from exc


if __name__ == "__main__":
    mcp.run()
