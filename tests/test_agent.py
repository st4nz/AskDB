from types import SimpleNamespace

import pytest

from app.agent import extract_sql, generate_sql, run_sql_agent, summarize_results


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


def test_run_sql_agent_self_corrects_on_execution_error(monkeypatch):
    recorded_messages = []
    client_inits = 0
    responses = iter(["SELECT bad_col FROM users", "SELECT id FROM users"])

    class FakeCompletions:
        def create(self, **kwargs):
            recorded_messages.append([dict(m) for m in kwargs["messages"]])
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=next(responses)))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            nonlocal client_inits
            client_inits += 1
            self.chat = SimpleNamespace(completions=FakeCompletions())

    def fake_execute(sql):
        if "bad_col" in sql:
            raise RuntimeError('column "bad_col" does not exist')
        return {"columns": ["id"], "rows": [[1]]}

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    result = run_sql_agent(
        "list users",
        "public.users(id integer)",
        settings,
        execute_fn=fake_execute,
        validate_fn=lambda sql: sql,
        max_attempts=3,
    )

    assert client_inits == 1
    assert result["sql"] == "SELECT id FROM users"
    assert result["columns"] == ["id"]
    assert result["rows"] == [[1]]
    assert result["attempts"] == 2
    assert result["telemetry"]["attempts"] == 2
    assert len(recorded_messages) == 2
    assert 'column "bad_col" does not exist' in recorded_messages[1][-1]["content"]


def test_run_sql_agent_self_corrects_on_validation_error(monkeypatch):
    responses = iter(["DELETE FROM users", "SELECT id FROM users"])

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=next(responses)))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    def fake_validate(sql):
        if sql.startswith("DELETE"):
            raise ValueError("Only read-only SELECT/WITH queries are allowed")
        return sql

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    result = run_sql_agent(
        "list users",
        "public.users(id integer)",
        settings,
        execute_fn=lambda sql: {"columns": ["id"], "rows": [[1]]},
        validate_fn=fake_validate,
        max_attempts=3,
    )

    assert result["sql"] == "SELECT id FROM users"
    assert result["attempts"] == 2


def test_run_sql_agent_raises_after_max_attempts(monkeypatch):
    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content="SELECT bad FROM users"))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    with pytest.raises(RuntimeError, match="column does not exist"):
        run_sql_agent(
            "list users",
            "public.users(id integer)",
            settings,
            execute_fn=lambda sql: (_ for _ in ()).throw(RuntimeError("column does not exist")),
            validate_fn=lambda sql: sql,
            max_attempts=2,
        )


def test_run_sql_agent_uses_sample_fn_before_sql(monkeypatch):
    responses = iter(["SAMPLE: public.orders.status", "SELECT id FROM orders WHERE status = 'paid'"])
    recorded_messages = []
    sample_calls = []

    class FakeCompletions:
        def create(self, **kwargs):
            recorded_messages.append([dict(m) for m in kwargs["messages"]])
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=next(responses)))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    def fake_sample(table, column):
        sample_calls.append((table, column))
        return ["paid", "pending"]

    result = run_sql_agent(
        "paid orders",
        "public.orders(id integer, status text)",
        settings,
        execute_fn=lambda sql: {"columns": ["id"], "rows": [[1]]},
        validate_fn=lambda sql: sql,
        sample_fn=fake_sample,
    )

    assert sample_calls == [("public.orders", "status")]
    assert result["sql"] == "SELECT id FROM orders WHERE status = 'paid'"
    assert "paid" in recorded_messages[1][-1]["content"]


def test_run_sql_agent_aggregates_token_and_latency_telemetry(monkeypatch):
    responses = iter(["SELECT bad FROM users", "SELECT id FROM users"])

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=next(responses)))],
                usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5, total_tokens=15),
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="gpt-test", openai_base_url=None)

    def fake_execute(sql):
        if "bad" in sql:
            raise RuntimeError("bad column")
        return {"columns": ["id"], "rows": [[1]]}

    result = run_sql_agent(
        "list users",
        "public.users(id integer)",
        settings,
        execute_fn=fake_execute,
        validate_fn=lambda sql: sql,
    )

    telemetry = result["telemetry"]
    assert telemetry["model"] == "gpt-test"
    assert telemetry["attempts"] == 2
    assert telemetry["prompt_tokens"] == 20
    assert telemetry["completion_tokens"] == 10
    assert telemetry["total_tokens"] == 30
    assert telemetry["latency_ms"] >= 0


def test_summarize_results_parses_json_and_handles_plain_text_fallback(monkeypatch):
    responses = iter(
        [
            '```json\n{"answer": "Bob spent the most at $99.", "followups": ["Monthly trend?", "Average order?"]}\n```',
            "Two rows returned with top spend of 99.",
        ]
    )

    class FakeCompletions:
        def create(self, **kwargs):
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=next(responses)))]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    first = summarize_results(
        "top spender",
        "SELECT email, total FROM ...",
        ["email", "total"],
        [["bob@example.com", 99.0]],
        settings,
    )
    assert first == {
        "answer": "Bob spent the most at $99.",
        "followups": ["Monthly trend?", "Average order?"],
    }

    second = summarize_results("top spender", "SELECT 1", ["c"], [[1]], settings)
    assert second == {"answer": "Two rows returned with top spend of 99.", "followups": []}
