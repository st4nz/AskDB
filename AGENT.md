# Text-to-SQL Agent

FastAPI + Postgres service evolving into an **Agentic MCP Data Analyst** (safe SQL execution, schema intelligence, self-healing query loop, automated evals, and MCP integration).

## Architecture

- `app/main.py` — FastAPI app (`GET /health`, `POST /query`) with typed HTTP error mapping (`400` invalid input/SQL, `422` SQL execution failure after retries, `502` LLM error, `503` DB down, `504` query timeout).
- `app/agent.py` — LLM SQL generation (`generate_sql`, `extract_sql`) and multi-attempt error-feedback retry loop (`run_sql_agent`).
- `app/db.py` — Postgres `sqlglot` AST read-only guard (`validate_readonly_sql`), row-limit wrapper (`apply_row_limit`), PK/FK schema introspection with TTL cache (`get_schema`, `clear_schema_cache`), and read-only execution with `statement_timeout` + JSON type normalization (`execute_readonly_query`).
- `app/mcp_server.py` — MCP server (`MCPServer`) exposing `describe_schema`, `run_readonly_sql`, and `ask_database` tools over stdio for Claude/Cursor.
- `app/eval.py` & `evals/cases.json` — Automated SQL eval harness measuring execution rate, exact result match, attempts, and latency.
- `app/config.py` — Environment config (`DATABASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`).
- `tests/` — Unit and API tests (`test_agent.py`, `test_api.py`, `test_config.py`, `test_db.py`, `test_mcp_server.py`, `test_eval.py`).

## Commands

```bash
.venv/bin/pytest -v               # Run test suite (required before every commit)
.venv/bin/uvicorn app.main:app --reload  # Run local API server
.venv/bin/python -m app.mcp_server       # Run MCP server over stdio
.venv/bin/python -m app.eval             # Run live SQL eval benchmark
```

## Working Rules

1. **Conventional Commits after every change** — Stage and commit each logical slice immediately using Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`). Do not leave changes uncommitted across tasks.
2. **Test before commit** — Add or update tests first (TDD) and run `.venv/bin/pytest -v` so all tests pass before committing.
3. **Preserve read-only SQL guarantees** — Never weaken `validate_readonly_sql`, `SET TRANSACTION READ ONLY`, `statement_timeout`, or `apply_row_limit`.
4. **Keep API contracts backwards-compatible** — Preserve `POST /query` returning `{"sql", "columns", "rows"}` unless explicitly versioning or extending optionally.

## Roadmap

- [x] `sqlglot` AST read-only guard, row caps (`LIMIT 200`), and `statement_timeout` (`5000ms`)
- [x] Self-healing multi-attempt SQL retry loop (`run_sql_agent`)
- [x] PK/FK-aware schema introspection, 300s TTL cache, JSON-safe row serialization, typed HTTP errors
- [x] MCP server interface (`app/mcp_server.py`) + automated SQL eval harness (`app/eval.py`)
- [ ] **Next:** Schema RAG (`pgvector` table/example retrieval) + natural-language insight synthesis
