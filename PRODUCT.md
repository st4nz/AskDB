# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Non-technical business and operations teams who need answers from company Postgres data during day-to-day planning, reporting, and troubleshooting, without knowing SQL.

## Product Purpose

Turn plain-English business questions into verified, plain-English answers, interactive tables, and clear charts from live Postgres databases, keeping SQL and database administration accessible in secondary drawers when needed.

## Positioning

Unlike raw SQL clients or unguarded LLM wrappers, every answer is backed by AST-validated read-only Postgres execution, live schema/sample inspection, self-healing error repair, and human-approved writes—packaged so a non-technical operator sees the finding and chart first, not code.

## Operating Context

Used in browser sessions on desktop and laptop screens during live business reviews, ops triage, and ad-hoc data checks. Users ask natural-language questions, explore follow-up threads, inspect underlying tables or ER relationships when verifying lineage, import CSV datasets, and configure model endpoints or Postgres connections.

## Capabilities and Constraints

- Primary experience: conversational AI analyst + plain-English insight cards, sortable data tables, and auto-generated charts; SQL stays hidden by default unless opened in a secondary drawer.
- Secondary drawers/tools available in backend and frontend: SQL editor (`POST /sql`, `POST /sql/write`), Table Viewer with row CRUD (`POST /table`, `/table/insert`, `/table/update`, `/table/delete`), Visual ER Schema Diagram with PNG export, CSV Sandbox Importer (`POST /import/csv`), and Model/DB Settings (`POST /llm/test`, `POST /db/test`).
- Safety invariants: AI auto-execution is strictly read-only (`sqlglot` AST guard, `SET TRANSACTION READ ONLY`, `statement_timeout`, row cap); SQL writes require explicit human approval.
- Delivery stack: Python FastAPI backend (`app/`) serving a React + TypeScript + Vite frontend (`frontend/`).

## Evidence on Hand

- Live FastAPI backend with 71 passing automated unit/API tests (`tests/`), `sqlglot` AST guards, `pgvector` schema RAG, MCP server (`app/mcp_server.py`), and eval harness (`app/eval.py`).
- Demo Postgres database (`text2sql_demo`) with `public.users` and `public.orders`.
- No customer testimonials, commercial pricing, or external deployment claims exist; must not be fabricated.

## Product Principles

1. **Answer and visual first, SQL second** — Plain-English findings, tables, and charts lead the viewport; SQL and raw database tools stay tucked in secondary drawers until requested.
2. **Trust through verifiable lineage** — Every insight links to its exact row count, latency, and expandable SQL/schema source without forcing code onto the user.
3. **Read-only by default, human-gated writes** — Autonomous queries never mutate data; row edits and write statements require explicit user confirmation.
4. **Zero-setup exploration** — Users can switch models/databases in Settings or drop a CSV directly into Postgres to start asking questions immediately.

## Accessibility & Inclusion

Keyboard-accessible interactive controls, WCAG AA contrast (`>= 4.5:1` body, `>= 3:1` UI/controls), `prefers-reduced-motion` support, and clear error recovery messages for non-technical users.
