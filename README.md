# AskDB

AskDB is a VS Code-inspired Postgres SQL IDE and streaming AI analyst built with FastAPI, React, TypeScript, and CodeMirror. Ask questions in plain English, stream SQL and explanations token-by-token, inspect schemas and ER diagrams, and run queries inside strict read-only AST and transaction guards.

![AskDB Interface](docs/askdb-ui.png)

## Features

- **VS Code-Style 3-Pane IDE**
  - **Activity Bar & Schema Explorer**: Collapsible left rail with `Explorer`, `Search`, `Timeline` (per-entry delete), `ER Diagram`, `Import CSV`, and `Settings` (`Interface` & `SQL Editor` font size sliders).
  - **SQL Workspace**: Multi-tab CodeMirror PostgreSQL editor with schema-aware table/column autocomplete, `Copy SQL`, `Explain` (`EXPLAIN` query plans), `Run SQL` (`⌘/Ctrl + Enter`), sortable result tables, CSV export, and interactive charts (`Bar`, `Line`, `Area`, `Pie` via Recharts).
  - **Table Viewer & CSV Import**: Paginated table browser with parameterized primary-key row insert/update/delete and CSV-to-Postgres table import with type inference.
- **Streaming AI SQL Agent**
  - **Token & Stage Streaming (`POST /query/stream`)**: Streams LLM tokens (`stream=True`) over SSE with live status phases (`Thinking`, `Crafting`, `Evaluating`, `Distilling`), mid-stream `Stop` cancellation, and multi-turn conversation history.
  - **Self-Healing Query Loop**: Automatically samples distinct column values (`SAMPLE: schema.table.column`) and retries invalid or failing SQL up to 3 attempts.
  - **Schema RAG Retrieval**: Selects relevant tables + 1-hop foreign-key neighbors using TTL-cached OpenAI embeddings (with lexical fallback) or optional `pgvector` storage.
  - **Scope Guard**: Refuses non-database trivia questions cleanly using `OUT_OF_SCOPE:` detection and a `sqlglot` AST check blocking table-less literal `SELECT` answers.
  - **Safe vs. YOLO Write Modes**: Off by default (`YOLO: OFF`) so write proposals require clicking **Approve & Execute**; toggling `/yolo on` executes `validate_write_sql`-checked DML (`INSERT`, `UPDATE`/`DELETE` with `WHERE`) automatically while still blocking DDL (`DROP`/`ALTER`/`TRUNCATE`).
- **Chat Slash Commands**
  - `/model [name]` — List or switch the active AI model profile (`default` or configured profile)
  - `/yolo [on|off]` — Toggle YOLO auto-write execution mode
  - `/schema [table]` — List tables or inspect columns directly in chat
  - `/sql <query>` — Load SQL into the active editor tab and run it
  - `/explain [sql]` — Inspect the Postgres `EXPLAIN` plan
  - `/sample <table>.<col>` — Peek up to 5 distinct column values
  - `/settings`, `/clear`, `/help` — Open Settings, clear chat, or show available commands
- **MCP Server & Eval Harness**
  - Expose `describe_schema`, `sample_column`, `run_readonly_sql`, and `ask_database` over stdio (`python -m app.mcp_server`) plus an automated accuracy/telemetry benchmark (`python -m app.eval`).

## Safety Guarantees

- **Read-only AST guard (`sqlglot`)**: `/sql`, `/sql/explain`, and read-only agent runs permit only a single `SELECT`, `WITH`, or set-operation query and block data-modifying CTEs, `SELECT INTO`, `FOR UPDATE`, and dangerous Postgres functions (`pg_sleep`, `pg_read_file`, etc.).
- **Database sandbox**: Read-only queries run inside `SET TRANSACTION READ ONLY`, `SET LOCAL statement_timeout = 5000`, and a `LIMIT 200` wrapper.
- **Write guard**: Write proposals validate single DML statements and require `WHERE` clauses on `UPDATE` and `DELETE`; DDL (`DROP`, `ALTER`, `CREATE`, `TRUNCATE`) is always blocked.

## Setup

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Configure `.env`:

```env
DATABASE_URL=postgresql://user:password@localhost:5432/mydb
OPENAI_API_KEY=your-key-here
OPENAI_MODEL=gpt-4o-mini
# OPENAI_BASE_URL=https://api.openai.com/v1
```

Build the frontend bundle (served automatically by FastAPI on `GET /`):

```bash
cd frontend && npm install && npm run build
```

## Run

```bash
# API + built UI on http://127.0.0.1:8000
.venv/bin/uvicorn app.main:app --reload --port 8000

# Optional Vite dev server on http://localhost:5173 (proxies API to :8000)
cd frontend && npm run dev
```

Additional entrypoints:

```bash
.venv/bin/python -m app.mcp_server   # Run MCP stdio server
.venv/bin/python -m app.eval         # Run SQL eval benchmark (evals/cases.json)
```

## API Endpoints

- `GET /`, `GET /health`, `GET /schema`
- `POST /query` (JSON), `POST /query/stream` (SSE)
- `POST /sql`, `POST /sql/explain`, `POST /sql/write`
- `POST /table`, `POST /table/insert`, `POST /table/update`, `POST /table/delete`
- `POST /sample`, `POST /import/csv`, `POST /db/test`, `POST /llm/test`

## Tests

```bash
# Backend unit & API tests (82 tests)
.venv/bin/pytest -v

# Frontend unit tests & production build (6 tests)
cd frontend && npm test && npm run build
```
