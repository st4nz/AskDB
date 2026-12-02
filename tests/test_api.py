from types import SimpleNamespace

from fastapi.testclient import TestClient
import openai
import psycopg

from app.main import app


def test_query_happy_path(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT id FROM users")
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: {"columns": ["id"], "rows": [[1]]},
    )
    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 200
    assert r.json() == {"sql": "SELECT id FROM users", "columns": ["id"], "rows": [[1]]}


def test_query_rejects_empty_question():
    client = TestClient(app)
    r = client.post("/query", json={"question": "  "})
    assert r.status_code == 400


def test_query_self_corrects_bad_sql(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT bad_col FROM users")

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="SELECT id FROM users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)

    def fake_execute(db, sql):
        if "bad_col" in sql:
            raise RuntimeError('column "bad_col" does not exist')
        return {"columns": ["id"], "rows": [[1]]}

    monkeypatch.setattr("app.main.execute_readonly_query", fake_execute)

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 200
    assert r.json() == {"sql": "SELECT id FROM users", "columns": ["id"], "rows": [[1]]}


def test_query_returns_400_when_sql_stays_forbidden(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "DROP TABLE users")

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="DROP TABLE users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)

    client = TestClient(app)
    r = client.post("/query", json={"question": "drop users"})
    assert r.status_code == 400


def test_query_returns_503_when_db_unavailable(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.get_schema",
        lambda db: (_ for _ in ()).throw(psycopg.OperationalError("connection refused")),
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 503


def test_query_returns_504_on_query_timeout(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT id FROM users")

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="SELECT id FROM users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: (_ for _ in ()).throw(psycopg.errors.QueryCanceled("timeout")),
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 504


def test_query_returns_502_on_openai_error(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr(
        "app.main.generate_sql",
        lambda q, s, cfg: (_ for _ in ()).throw(openai.OpenAIError("upstream failed")),
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 502


def test_query_returns_422_when_sql_execution_fails(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT missing FROM users")

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="SELECT missing FROM users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: (_ for _ in ()).throw(psycopg.errors.UndefinedColumn("no such col")),
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users"})
    assert r.status_code == 422


def test_query_includes_telemetry_when_requested(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT id FROM users")
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: {"columns": ["id"], "rows": [[1]]},
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users", "include_telemetry": True})
    assert r.status_code == 200
    body = r.json()
    assert body["sql"] == "SELECT id FROM users"
    assert body["telemetry"]["model"] == "m"
    assert body["telemetry"]["attempts"] == 1
    assert body["telemetry"]["latency_ms"] >= 0


def test_query_includes_answer_and_followups_when_explain_enabled(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")
    monkeypatch.setattr("app.main.generate_sql", lambda q, s, cfg: "SELECT id FROM users")
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: {"columns": ["id"], "rows": [[1]]},
    )
    monkeypatch.setattr(
        "app.main.summarize_results",
        lambda q, sql, cols, rows, cfg: {
            "answer": "Found 1 user.",
            "followups": ["Newest users?"],
        },
    )

    client = TestClient(app)
    r = client.post("/query", json={"question": "list users", "explain": True})
    assert r.status_code == 200
    body = r.json()
    assert body["answer"] == "Found 1 user."
    assert body["followups"] == ["Newest users?"]


def test_root_serves_web_playground():
    client = TestClient(app)
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]
    assert "Text-to-SQL Agent" in r.text


def test_schema_endpoint_returns_schema(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id integer PK)")

    client = TestClient(app)
    r = client.get("/schema")
    assert r.status_code == 200
    assert r.json() == {"schema": "public.users(id integer PK)"}


def test_sql_endpoint_executes_readonly_sql(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql, max_rows=200: {"columns": ["id"], "rows": [[1]]},
    )

    client = TestClient(app)
    r = client.post("/sql", json={"sql": "SELECT id FROM users;"})
    assert r.status_code == 200
    body = r.json()
    assert body["sql"] == "SELECT id FROM users"
    assert body["columns"] == ["id"]
    assert body["rows"] == [[1]]
    assert body["latency_ms"] >= 0


def test_sql_endpoint_rejects_mutations(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    client = TestClient(app)
    r = client.post("/sql", json={"sql": "DROP TABLE users"})
    assert r.status_code == 400


def test_sample_endpoint_returns_column_values(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.get_column_samples",
        lambda db, table, column, schema="public", limit=5: ["alice@example.com"],
    )

    client = TestClient(app)
    r = client.post("/sample", json={"table": "public.users", "column": "email"})
    assert r.status_code == 200
    assert r.json() == {
        "table": "public.users",
        "column": "email",
        "samples": ["alice@example.com"],
    }


def test_table_endpoint_returns_paginated_rows(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.get_table_rows",
        lambda db, table, schema="public", page=1, page_size=50: {
            "table": "public.users",
            "page": page,
            "page_size": page_size,
            "total_rows": 2,
            "columns": ["id", "email"],
            "rows": [[1, "alice@example.com"]],
        },
    )

    client = TestClient(app)
    r = client.post("/table", json={"table": "public.users", "page": 1, "page_size": 50})
    assert r.status_code == 200
    assert r.json()["total_rows"] == 2
    assert r.json()["rows"] == [[1, "alice@example.com"]]


def test_query_uses_custom_llm_override(monkeypatch):
    captured = {}

    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db",
            openai_api_key="env-key",
            openai_model="env-model",
            openai_base_url=None,
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id int)")

    def fake_generate(q, s, cfg):
        captured["key"] = cfg.openai_api_key
        captured["model"] = cfg.openai_model
        captured["base_url"] = cfg.openai_base_url
        return "SELECT id FROM users"

    monkeypatch.setattr("app.main.generate_sql", fake_generate)
    monkeypatch.setattr(
        "app.main.execute_readonly_query",
        lambda db, sql: {"columns": ["id"], "rows": [[1]]},
    )

    client = TestClient(app)
    r = client.post(
        "/query",
        json={
            "question": "list users",
            "include_telemetry": True,
            "llm": {
                "base_url": "https://openrouter.ai/api/v1",
                "api_key": "sk-user-secret",
                "model": "qwen/qwen-2.5-72b",
            },
        },
    )
    assert r.status_code == 200
    assert captured == {
        "key": "sk-user-secret",
        "model": "qwen/qwen-2.5-72b",
        "base_url": "https://openrouter.ai/api/v1",
    }
    assert r.json()["telemetry"]["model"] == "qwen/qwen-2.5-72b"
    assert "sk-user-secret" not in r.text


def test_llm_test_endpoint_checks_model_connection(monkeypatch):
    seen = {}

    class FakeCompletions:
        def create(self, **kwargs):
            seen["model"] = kwargs["model"]
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="ok"))])

    class FakeClient:
        def __init__(self, **kwargs):
            seen["api_key"] = kwargs["api_key"]
            seen["base_url"] = kwargs["base_url"]
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="env-key", openai_model="env-model", openai_base_url=None
        ),
    )

    client = TestClient(app)
    r = client.post(
        "/llm/test",
        json={"base_url": "https://api.example.com/v1", "api_key": "sk-test", "model": "m1"},
    )
    assert r.status_code == 200
    assert r.json() == {"ok": True, "model": "m1"}
    assert seen == {
        "api_key": "sk-test",
        "base_url": "https://api.example.com/v1",
        "model": "m1",
    }


def test_db_test_endpoint_checks_postgres_connection(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_schema",
        lambda db, use_cache=True: "public.users(id integer PK)\npublic.orders(id integer PK)",
    )

    client = TestClient(app)
    r = client.post("/db/test", json={"database_url": "postgresql://localhost:5432/other"})
    assert r.status_code == 200
    assert r.json() == {"ok": True, "tables": 2}


def test_schema_and_sql_honor_database_url_override(monkeypatch):
    seen_dbs = []
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://default",
            openai_api_key="k",
            openai_model="m",
            openai_base_url=None,
        ),
    )

    def fake_schema(db):
        seen_dbs.append(db)
        return "public.items(id integer PK)"

    def fake_exec(db, sql, max_rows=200):
        seen_dbs.append(db)
        return {"columns": ["id"], "rows": [[1]]}

    monkeypatch.setattr("app.main.get_schema", fake_schema)
    monkeypatch.setattr("app.main.execute_readonly_query", fake_exec)

    client = TestClient(app)
    r1 = client.get("/schema", params={"database_url": "postgresql://custom"})
    r2 = client.post("/sql", json={"sql": "SELECT id FROM items", "database_url": "postgresql://custom"})
    assert r1.status_code == 200
    assert r2.status_code == 200
    assert seen_dbs == ["postgresql://custom", "postgresql://custom"]


def test_sql_write_endpoint_requires_confirm_and_executes(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.execute_write_query",
        lambda db, sql: {"sql": sql, "rowcount": 1, "columns": [], "rows": []},
    )

    client = TestClient(app)
    r_unconfirmed = client.post(
        "/sql/write", json={"sql": "DELETE FROM users WHERE id = 1", "confirm": False}
    )
    assert r_unconfirmed.status_code == 400

    r_ok = client.post(
        "/sql/write", json={"sql": "DELETE FROM users WHERE id = 1", "confirm": True}
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["rowcount"] == 1


def test_table_crud_endpoints_delegate_to_db(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.insert_table_row",
        lambda db, table, values, schema="public": {"columns": ["id"], "rows": [[5]]},
    )
    monkeypatch.setattr(
        "app.main.update_table_row",
        lambda db, table, pk, updates, schema="public": {
            "updated": 1,
            "columns": ["id", "email"],
            "rows": [[5, "x@y.com"]],
        },
    )
    monkeypatch.setattr(
        "app.main.delete_table_row",
        lambda db, table, pk, schema="public": {"deleted": 1},
    )

    client = TestClient(app)
    r1 = client.post("/table/insert", json={"table": "public.users", "values": {"email": "x@y.com"}})
    r2 = client.post(
        "/table/update",
        json={"table": "public.users", "pk": {"id": 5}, "updates": {"email": "x@y.com"}},
    )
    r3 = client.post("/table/delete", json={"table": "public.users", "pk": {"id": 5}})

    assert r1.status_code == 200 and r1.json()["rows"] == [[5]]
    assert r2.status_code == 200 and r2.json()["updated"] == 1
    assert r3.status_code == 200 and r3.json()["deleted"] == 1


def test_query_write_proposal_mode_never_auto_executes(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.main.get_schema", lambda db: "public.users(id integer PK, email text)")
    monkeypatch.setattr(
        "app.main.propose_sql",
        lambda q, s, cfg: "UPDATE users SET email = 'z@co.com' WHERE id = 1",
    )

    def must_not_run(*args, **kwargs):
        raise AssertionError("Write SQL must not execute automatically")

    monkeypatch.setattr("app.main.execute_readonly_query", must_not_run)

    client = TestClient(app)
    r = client.post(
        "/query",
        json={"question": "change user 1 email to z@co.com", "allow_write_proposal": True},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["requires_approval"] is True
    assert body["sql"] == "UPDATE users SET email = 'z@co.com' WHERE id = 1"
    assert body["rows"] == []


def test_import_csv_endpoint_imports_and_returns_summary(monkeypatch):
    monkeypatch.setattr(
        "app.main.get_settings",
        lambda: SimpleNamespace(
            database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.main.import_csv_table",
        lambda db, table_name, csv_text, schema="public": {
            "table": f"{schema}.{table_name}",
            "columns": ["name", "score"],
            "rows_imported": 2,
        },
    )

    client = TestClient(app)
    r = client.post(
        "/import/csv",
        json={"table_name": "scores", "csv_text": "name,score\nA,10\nB,20\n"},
    )
    assert r.status_code == 200
    assert r.json() == {"table": "public.scores", "columns": ["name", "score"], "rows_imported": 2}
