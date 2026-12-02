import pytest

from app.db import apply_row_limit, execute_readonly_query, validate_readonly_sql


def test_validate_readonly_accepts_select():
    assert validate_readonly_sql("SELECT * FROM users") == "SELECT * FROM users"


def test_validate_readonly_accepts_with():
    sql = "WITH x AS (SELECT 1) SELECT * FROM x"
    assert validate_readonly_sql(sql) == sql


def test_validate_readonly_accepts_union():
    sql = "SELECT id FROM users UNION ALL SELECT id FROM admins"
    assert validate_readonly_sql(sql) == sql


def test_validate_readonly_allows_keyword_named_columns_and_literals():
    sql = "SELECT comment, updated_at FROM orders WHERE status = 'delete'"
    assert validate_readonly_sql(sql) == sql


def test_validate_readonly_rejects_insert():
    with pytest.raises(ValueError):
        validate_readonly_sql("INSERT INTO users(name) VALUES ('a')")


def test_validate_readonly_rejects_multi_statement():
    with pytest.raises(ValueError):
        validate_readonly_sql("SELECT 1; DROP TABLE users")


def test_validate_readonly_rejects_data_modifying_cte():
    with pytest.raises(ValueError):
        validate_readonly_sql("WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d")


def test_validate_readonly_rejects_select_into():
    with pytest.raises(ValueError):
        validate_readonly_sql("SELECT * INTO new_users FROM users")


def test_validate_readonly_rejects_for_update():
    with pytest.raises(ValueError):
        validate_readonly_sql("SELECT id FROM users FOR UPDATE")


def test_validate_readonly_rejects_dangerous_function():
    with pytest.raises(ValueError):
        validate_readonly_sql("SELECT pg_sleep(5)")


def test_apply_row_limit_wraps_query():
    assert apply_row_limit("SELECT id FROM users", 100) == (
        "SELECT * FROM (SELECT id FROM users) AS _q LIMIT 100"
    )


def test_execute_readonly_query_sets_readonly_timeout_and_limit(monkeypatch):
    executed = []

    class FakeCursor:
        description = [("id",)]

        def execute(self, sql):
            executed.append(("cursor", sql))

        def fetchall(self):
            return [(1,)]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            executed.append(("conn", sql))

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    result = execute_readonly_query("postgresql://test", "SELECT id FROM users", max_rows=50, timeout_ms=2500)

    assert result == {"columns": ["id"], "rows": [[1]]}
    assert executed == [
        ("conn", "SET TRANSACTION READ ONLY"),
        ("conn", "SET LOCAL statement_timeout = 2500"),
        ("cursor", "SELECT * FROM (SELECT id FROM users) AS _q LIMIT 50"),
    ]
