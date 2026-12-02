# Text-to-SQL Agent

Small FastAPI service that turns plain-English questions into read-only Postgres SQL.

## What it does

- `POST /query` accepts `{ "question": "..." }`
- Generates a read-only `SELECT`/`WITH` query using an LLM and your database schema
- Executes it against Postgres
- Returns `{ "sql": "...", "columns": [...], "rows": [...] }`

## Setup

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Fill in `.env`:

```env
DATABASE_URL=postgresql://user:password@localhost:5432/mydb
OPENAI_API_KEY=your-key-here
OPENAI_MODEL=gpt-4o-mini
# OPENAI_BASE_URL=https://api.openai.com/v1
```

## Run

```bash
uvicorn app.main:app --reload
```

## Example

```bash
curl -X POST http://127.0.0.1:8000/query \
  -H "Content-Type: application/json" \
  -d '{"question":"show 5 most recent orders"}'
```

Health check:

```bash
curl http://127.0.0.1:8000/health
```

## Notes

- Read-only guard: only single `SELECT`/`WITH` queries are allowed. This is a basic MVP guard, not a full SQL sandbox.
- Do not commit `.env`.
- Automated tests mock the LLM and database; live smoke testing needs a reachable Postgres database and LLM key.

## Tests

```bash
. .venv/bin/activate
pytest -v
```
