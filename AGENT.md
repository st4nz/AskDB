# Text-to-SQL Agent

FastAPI + Postgres service evolving into an **Agentic MCP Data Analyst** (safe SQL execution, schema intelligence, self-healing query loop, automated evals, and MCP integration).

## Architecture

- `frontend/` — React + Vite + TypeScript Executive Briefing Desk UI: dark ink-slate `NavigationRail` (`Ask & Briefings`, `Recent Briefings`, bottom `Data Tools`), hero `BriefingWorkspace` (plain-English takeaway, inline model picker, write-proposal toggle, chart + table, collapsible `View SQL` drawer, follow-up chips), and secondary drawers (`TablesWorkspace` with CRUD `TableViewer`, `SqlWorkspace` with CodeMirror, `ErDiagram` with PNG export, `CsvImportView`, and `SettingsPanel`).
- `app/main.py` & `app/static/index.html` — FastAPI app (`GET /`, `GET /health`, `GET /schema`, `POST /db/test`, `POST /llm/test`, `POST /sql`, `POST /sql/write`, `POST /sample`, `POST /table`, `POST /table/insert`, `POST /table/update`, `POST /table/delete`, `POST /import/csv`, `POST /query`) with typed HTTP error mapping (`400`, `422`, `502`, `503`, `504`).
- `app/agent.py` — LLM SQL generation (`generate_sql`, `propose_sql`, `extract_sql`), multi-attempt retry + sample-peeking + telemetry loop (`run_sql_agent`), and result summarizer (`summarize_results`).
- `app/db.py` — Postgres `sqlglot` AST guards (`validate_readonly_sql`, `validate_write_sql`), row-limit wrapper (`apply_row_limit`), PK/FK schema introspection with TTL cache (`get_schema`, `clear_schema_cache`), distinct sampling (`get_column_samples`), paginated read (`get_table_rows`), parameterized PK row CRUD (`insert_table_row`, `update_table_row`, `delete_table_row`), CSV sandbox import (`import_csv_table`), and query executors (`execute_readonly_query`, `execute_write_query`).
- `app/rag.py` — Schema RAG retrieval (`retrieve_relevant_schema` with embedding + lexical scoring and 1-hop FK expansion) plus optional `PgVectorSchemaStore`.
- `app/mcp_server.py` — MCP server (`MCPServer`) exposing `describe_schema`, `sample_column`, `run_readonly_sql`, and `ask_database` tools over stdio for Claude/Cursor.
- `app/eval.py` & `evals/cases.json` — Automated SQL eval harness measuring execution rate, exact result match, attempts, tokens, and latency.
- `app/config.py` — Environment config (`DATABASE_URL`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`).
- `tests/` — Unit and API tests (`test_agent.py`, `test_api.py`, `test_config.py`, `test_db.py`, `test_mcp_server.py`, `test_eval.py`, `test_rag.py`).

## Commands

```bash
.venv/bin/pytest -v               # Run test suite (required before every commit)
.venv/bin/uvicorn app.main:app --reload  # Run API server (serves frontend/dist if built)
cd frontend && npm run dev        # Run React + Vite dev server (proxies API to :8000)
cd frontend && npm run build      # Build React production bundle into frontend/dist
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
- [x] Column sample-value explorer (`get_column_samples`, `sample_column`) + Schema RAG & `pgvector` store (`app/rag.py`)
- [x] Token/latency telemetry, NL result summarizer (`summarize_results`), and web playground (`GET /`)
