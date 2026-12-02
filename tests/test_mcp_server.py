import asyncio
import json
from types import SimpleNamespace

from mcp.server.mcpserver.exceptions import ToolError
import pytest

from app.mcp_server import mcp


def test_mcp_registers_expected_tools():
    tools = asyncio.run(mcp.list_tools())
    names = {t.name for t in tools}
    assert names == {"describe_schema", "sample_column", "run_readonly_sql", "ask_database"}


def test_mcp_describe_schema_uses_refresh_flag(monkeypatch):
    calls = []
    monkeypatch.setattr(
        "app.mcp_server.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )

    def fake_get_schema(db_url, *, use_cache=True):
        calls.append((db_url, use_cache))
        return "public.users(id integer PK)"

    monkeypatch.setattr("app.mcp_server.get_schema", fake_get_schema)

    res = asyncio.run(mcp.call_tool("describe_schema", {"refresh": True}))
    assert not res.is_error
    assert res.content[0].text == "public.users(id integer PK)"
    assert calls == [("postgresql://db", False)]


def test_mcp_run_readonly_sql_executes_and_blocks_mutations(monkeypatch):
    monkeypatch.setattr(
        "app.mcp_server.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.mcp_server.execute_readonly_query",
        lambda db_url, sql, max_rows=200: {"columns": ["id"], "rows": [[1]]},
    )

    ok = asyncio.run(mcp.call_tool("run_readonly_sql", {"sql": "SELECT id FROM users", "max_rows": 10}))
    assert not ok.is_error
    assert json.loads(ok.content[0].text) == {"columns": ["id"], "rows": [[1]]}


def test_mcp_run_readonly_sql_rejects_write_via_real_executor(monkeypatch):
    monkeypatch.setattr(
        "app.mcp_server.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )

    with pytest.raises(ToolError, match="SELECT/WITH"):
        asyncio.run(mcp.call_tool("run_readonly_sql", {"sql": "DELETE FROM users"}))


def test_mcp_ask_database_runs_agent_loop(monkeypatch):
    monkeypatch.setattr(
        "app.mcp_server.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr("app.mcp_server.get_schema", lambda db_url: "public.users(id integer PK)")
    monkeypatch.setattr(
        "app.mcp_server.run_sql_agent",
        lambda q, s, cfg, execute_fn, validate_fn, max_attempts=3, initial_generate_fn=None, non_retryable=(), sample_fn=None: {
            "sql": "SELECT id FROM users",
            "columns": ["id"],
            "rows": [[1]],
            "attempts": 1,
        },
    )

    res = asyncio.run(mcp.call_tool("ask_database", {"question": "list user ids"}))
    assert not res.is_error
    assert json.loads(res.content[0].text) == {
        "sql": "SELECT id FROM users",
        "columns": ["id"],
        "rows": [[1]],
        "attempts": 1,
    }


def test_mcp_sample_column_returns_values(monkeypatch):
    monkeypatch.setattr(
        "app.mcp_server.get_settings",
        lambda: SimpleNamespace(
            database_url="postgresql://db", openai_api_key="k", openai_model="m", openai_base_url=None
        ),
    )
    monkeypatch.setattr(
        "app.mcp_server.get_column_samples",
        lambda db_url, table, column, schema="public", limit=5: ["paid", "pending"],
    )

    res = asyncio.run(
        mcp.call_tool("sample_column", {"table": "orders", "column": "status", "limit": 5})
    )
    assert not res.is_error
    assert json.loads(res.content[0].text) == {"samples": ["paid", "pending"]}
