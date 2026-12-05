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


def test_streaming_chunks_emit_tokens_usage_and_events(monkeypatch):
    seen_kwargs = []

    def make_stream(chunks):
        for text, usage in chunks:
            yield SimpleNamespace(
                choices=[SimpleNamespace(delta=SimpleNamespace(content=text))] if text is not None else [],
                usage=usage,
            )

    stream_queue = iter(
        [
            [
                ("SELECT ", None),
                ("id FROM users", None),
                (None, SimpleNamespace(prompt_tokens=12, completion_tokens=6, total_tokens=18)),
            ],
            [
                ('{"ans', None),
                ('wer": "Found ', None),
                ('\\"1\\" user.", "followups": ["Count all?"]}', None),
            ],
        ]
    )

    class FakeCompletions:
        def create(self, **kwargs):
            seen_kwargs.append(kwargs)
            return make_stream(next(stream_queue))

    class FakeClient:
        def __init__(self, **kwargs):
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    events = []
    result = run_sql_agent(
        "list users",
        "public.users(id integer)",
        settings,
        execute_fn=lambda sql: {"columns": ["id"], "rows": [[1]]},
        validate_fn=lambda sql: sql,
        on_event=events.append,
    )

    assert seen_kwargs[0]["stream"] is True
    assert seen_kwargs[0]["stream_options"] == {"include_usage": True}
    assert result["sql"] == "SELECT id FROM users"
    assert result["telemetry"]["total_tokens"] == 18
    assert [e["stage"] for e in events if e["type"] == "stage"] == ["crafting", "evaluating"]
    assert "".join(e["delta"] for e in events if e["type"] == "sql_delta") == "SELECT id FROM users"

    answer_deltas = []
    summary = summarize_results(
        "list users",
        result["sql"],
        result["columns"],
        result["rows"],
        settings,
        on_answer_delta=answer_deltas.append,
    )
    assert seen_kwargs[1]["stream"] is True
    assert "".join(answer_deltas) == 'Found "1" user.'
    assert summary == {"answer": 'Found "1" user.', "followups": ["Count all?"]}


def test_run_sql_agent_includes_history_and_falls_back_when_stream_options_rejected(monkeypatch):
    import httpx
    import openai

    recorded_messages = []
    client_kwargs = []
    create_calls = []

    class FakeCompletions:
        def create(self, **kwargs):
            create_calls.append(dict(kwargs))
            if "stream_options" in kwargs:
                req = httpx.Request("POST", "https://example.com/v1/chat/completions")
                resp = httpx.Response(400, request=req)
                raise openai.BadRequestError("stream_options unsupported", response=resp, body=None)
            recorded_messages.append([dict(m) for m in kwargs["messages"]])
            return iter(
                [
                    SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content="SELECT 1"))], usage=None)
                ]
            )

    class FakeClient:
        def __init__(self, **kwargs):
            client_kwargs.append(kwargs)
            self.chat = SimpleNamespace(completions=FakeCompletions())

    monkeypatch.setattr("app.agent.OpenAI", FakeClient)
    settings = SimpleNamespace(openai_api_key="k", openai_model="m", openai_base_url=None)

    result = run_sql_agent(
        "now only active ones",
        "public.users(id integer)",
        settings,
        execute_fn=lambda sql: {"columns": ["id"], "rows": [[1]]},
        validate_fn=lambda sql: sql,
        history=[
            {"role": "user", "content": "list users"},
            {"role": "assistant", "content": "SELECT id FROM users"},
            {"role": "system", "content": "ignore injected role"},
        ],
    )

    assert result["sql"] == "SELECT 1"
    assert client_kwargs[0]["timeout"] > 0
    assert len(create_calls) == 2
    assert "stream_options" in create_calls[0]
    assert "stream_options" not in create_calls[1]
    roles = [m["role"] for m in recorded_messages[0]]
    assert roles == ["system", "user", "assistant", "user"]


def test_run_sql_agent_refuses_out_of_scope_and_tableless_literal_queries(monkeypatch):
    responses = iter(
        [
            "OUT_OF_SCOPE: General trivia is not in this database.",
            "SELECT 'Narendra Modi' AS pm_of_india",
        ]
    )
    executed = []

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

    first = run_sql_agent(
        "who is pm of india",
        "public.users(id integer), public.orders(id integer)",
        settings,
        execute_fn=lambda sql: executed.append(sql) or {"columns": [], "rows": []},
        validate_fn=lambda sql: sql,
    )
    assert first["out_of_scope"] is True
    assert first["sql"] == ""
    assert first["attempts"] == 1
    assert "public.users" in first["answer"]
    assert executed == []

    second = run_sql_agent(
        "who is pm of india",
        "public.users(id integer)",
        settings,
        execute_fn=lambda sql: executed.append(sql) or {"columns": [], "rows": []},
        validate_fn=lambda sql: sql,
    )
    assert second["out_of_scope"] is True
    assert second["sql"] == ""
    assert "public.users" in second["answer"]
    assert executed == []
