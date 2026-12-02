from types import SimpleNamespace

from app.agent import extract_sql, generate_sql


def test_extract_sql_strips_fences():
    text = "```sql\nSELECT * FROM users;\n```"
    assert extract_sql(text) == "SELECT * FROM users"


def test_generate_sql_uses_llm_response(monkeypatch):
    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="SELECT id FROM users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)
    sql = generate_sql("list users", "public.users(id integer)", settings)
    assert sql == "SELECT id FROM users"
