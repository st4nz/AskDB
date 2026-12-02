from types import SimpleNamespace

from fastapi.testclient import TestClient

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
