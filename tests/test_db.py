from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID

import pytest

from app.db import (
    apply_row_limit,
    clear_schema_cache,
    delete_table_row,
    execute_readonly_query,
    execute_write_query,
    explain_readonly_sql,
    get_column_samples,
    get_schema,
    get_table_rows,
    import_csv_table,
    insert_table_row,
    update_table_row,
    validate_readonly_sql,
    validate_write_sql,
)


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


def test_execute_readonly_query_normalizes_postgres_types(monkeypatch):
    uid = UUID("12345678-1234-5678-1234-567812345678")
    created = datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)
    day = date(2026, 1, 2)

    class FakeCursor:
        description = [("id",), ("amount",), ("created_at",), ("day",), ("raw",)]

        def execute(self, sql):
            pass

        def fetchall(self):
            return [(uid, Decimal("19.95"), created, day, b"\xab\xcd")]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            pass

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    result = execute_readonly_query("postgresql://test", "SELECT 1")

    assert result["rows"] == [
        [
            "12345678-1234-5678-1234-567812345678",
            19.95,
            "2026-01-02T03:04:05+00:00",
            "2026-01-02",
            "abcd",
        ]
    ]


def test_get_schema_includes_primary_and_foreign_keys_and_caches(monkeypatch):
    clear_schema_cache()
    connect_calls = 0

    class FakeCursor:
        def __init__(self):
            self._rows = []

        def execute(self, query):
            if "information_schema.columns" in query:
                self._rows = [
                    ("public", "users", "id", "integer"),
                    ("public", "users", "email", "text"),
                    ("public", "orders", "id", "integer"),
                    ("public", "orders", "user_id", "integer"),
                ]
            elif "contype = 'p'" in query:
                self._rows = [
                    ("public", "users", "id"),
                    ("public", "orders", "id"),
                ]
            elif "contype = 'f'" in query:
                self._rows = [
                    ("public", "orders", "user_id", "public", "users", "id"),
                ]

        def fetchall(self):
            return self._rows

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_connect(url):
        nonlocal connect_calls
        connect_calls += 1
        return FakeConn()

    monkeypatch.setattr("app.db.psycopg.connect", fake_connect)

    schema_1 = get_schema("postgresql://test")
    schema_2 = get_schema("postgresql://test")

    assert connect_calls == 1
    assert schema_1 == schema_2
    assert schema_1 == (
        "public.users(id integer PK, email text)\n"
        "public.orders(id integer PK, user_id integer -> public.users.id)"
    )

    clear_schema_cache()
    get_schema("postgresql://test")
    assert connect_calls == 2


def test_get_column_samples_validates_and_serializes(monkeypatch):
    queries = []

    class FakeCursor:
        def __init__(self):
            self._rows = []

        def execute(self, query, params=None):
            queries.append((str(query), params))
            if "information_schema.columns" in str(query):
                self._rows = [(1,)]
            else:
                self._rows = [(Decimal("10.5"),), (Decimal("20.0"),)]

        def fetchone(self):
            return self._rows[0] if self._rows else None

        def fetchall(self):
            return self._rows

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            pass

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    samples = get_column_samples("postgresql://test", "public.orders", "amount", limit=5)

    assert samples == [10.5, 20.0]
    assert queries[0][1] == ("public", "orders", "amount")
    assert queries[1][1] == (5,)


def test_get_column_samples_rejects_unknown_column(monkeypatch):
    class FakeCursor:
        def execute(self, query, params=None):
            pass

        def fetchone(self):
            return None

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            pass

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    with pytest.raises(ValueError, match="Unknown column"):
        get_column_samples("postgresql://test", "orders", "nonexistent")


def test_get_table_rows_paginates_and_serializes(monkeypatch):
    queries = []

    class FakeCursor:
        def __init__(self):
            self._rows = []
            self.description = [("id",), ("amount",)]

        def execute(self, query, params=None):
            q_str = str(query)
            queries.append((q_str, params))
            if "information_schema.tables" in q_str:
                self._rows = [(1,)]
            elif "COUNT(*)" in q_str:
                self._rows = [(120,)]
            else:
                self._rows = [(51, Decimal("42.50"))]

        def fetchone(self):
            return self._rows[0] if self._rows else None

        def fetchall(self):
            return self._rows

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            pass

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    res = get_table_rows("postgresql://test", "public.orders", page=2, page_size=50)

    assert res == {
        "table": "public.orders",
        "page": 2,
        "page_size": 50,
        "total_rows": 120,
        "columns": ["id", "amount"],
        "rows": [[51, 42.5]],
    }
    assert queries[0][1] == ("public", "orders")
    assert queries[2][1] == (50, 50)


def test_get_table_rows_rejects_unknown_table(monkeypatch):
    class FakeCursor:
        def execute(self, query, params=None):
            pass

        def fetchone(self):
            return None

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            pass

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())
    with pytest.raises(ValueError, match="Unknown table"):
        get_table_rows("postgresql://test", "nonexistent")


def test_validate_write_sql_accepts_dml_with_where_and_rejects_ddl_or_unbounded():
    assert validate_write_sql("INSERT INTO users(email) VALUES ('a@b.com')") == (
        "INSERT INTO users(email) VALUES ('a@b.com')"
    )
    assert validate_write_sql("UPDATE users SET email = 'x' WHERE id = 1") == (
        "UPDATE users SET email = 'x' WHERE id = 1"
    )
    assert validate_write_sql("DELETE FROM users WHERE id = 1") == (
        "DELETE FROM users WHERE id = 1"
    )

    with pytest.raises(ValueError, match="WHERE"):
        validate_write_sql("DELETE FROM users")
    with pytest.raises(ValueError, match="WHERE"):
        validate_write_sql("UPDATE users SET email = 'x'")
    with pytest.raises(ValueError):
        validate_write_sql("DROP TABLE users")


def test_insert_update_delete_table_row_use_parameterized_pk_queries(monkeypatch):
    executed = []

    class FakeCursor:
        def __init__(self):
            self.rowcount = 1
            self.description = [("id",), ("email",)]
            self._rows = []

        def execute(self, query, params=None):
            q_str = str(query)
            executed.append((q_str, params))
            if "information_schema.columns" in q_str:
                self._rows = [("id",), ("email",)]
            elif "contype = 'p'" in q_str:
                self._rows = [("id",)]
            else:
                self._rows = [(3, "new@co.com")]

        def fetchall(self):
            return self._rows

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            executed.append((sql, None))

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())

    ins = insert_table_row("postgresql://db", "public.users", {"email": "new@co.com"})
    assert ins["rows"] == [[3, "new@co.com"]]

    upd = update_table_row(
        "postgresql://db", "public.users", {"id": 3}, {"email": "updated@co.com"}
    )
    assert upd["updated"] == 1
    assert upd["rows"] == [[3, "new@co.com"]]

    deleted = delete_table_row("postgresql://db", "public.users", {"id": 3})
    assert deleted == {"deleted": 1}


def test_execute_write_query_runs_inside_timeout_transaction(monkeypatch):
    executed = []

    class FakeCursor:
        rowcount = 1
        description = None

        def execute(self, query):
            executed.append(("cursor", query))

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
    res = execute_write_query("postgresql://db", "DELETE FROM users WHERE id = 2")
    assert res == {"sql": "DELETE FROM users WHERE id = 2", "rowcount": 1, "columns": [], "rows": []}
    assert executed == [
        ("conn", "SET LOCAL statement_timeout = 5000"),
        ("cursor", "DELETE FROM users WHERE id = 2"),
    ]


def test_import_csv_table_infers_types_and_inserts_rows(monkeypatch):
    executed = []
    batch_rows = []

    class FakeCursor:
        def execute(self, query, params=None):
            executed.append((str(query), params))

        def executemany(self, query, params_seq):
            executed.append((str(query), "BATCH"))
            batch_rows.extend(params_seq)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            executed.append((sql, None))

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())

    csv_data = "User Name,Age,Active,Total\nAlice,30,true,12.5\nBob,25,false,99\n"
    res = import_csv_table("postgresql://db", "customers_csv", csv_data)

    assert res == {
        "table": "public.customers_csv",
        "columns": ["user_name", "age", "active", "total"],
        "rows_imported": 2,
    }
    ddl = executed[1][0]
    assert "_row_id" in ddl and "PRIMARY KEY" in ddl
    assert '"age") BIGINT' in ddl or "BIGINT" in ddl
    assert "DOUBLE PRECISION" in ddl
    assert "BOOLEAN" in ddl
    assert batch_rows == [
        ("Alice", 30, True, 12.5),
        ("Bob", 25, False, 99.0),
    ]


def test_import_csv_table_rejects_bad_table_name_or_empty_csv():
    with pytest.raises(ValueError, match="Invalid table name"):
        import_csv_table("postgresql://db", "bad; DROP TABLE users", "a,b\n1,2\n")
    with pytest.raises(ValueError, match="empty"):
        import_csv_table("postgresql://db", "valid_tbl", "")


def test_explain_readonly_sql_runs_explain_in_readonly_transaction(monkeypatch):
    statements = []

    class FakeCursor:
        def execute(self, sql):
            statements.append(sql)

        def fetchall(self):
            return [("Seq Scan on users  (cost=0.00..1.01 rows=1 width=4)",)]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeConn:
        def execute(self, sql):
            statements.append(sql)

        def cursor(self):
            return FakeCursor()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.db.psycopg.connect", lambda url: FakeConn())

    res = explain_readonly_sql("postgresql://db", "SELECT id FROM users;")
    assert res["sql"] == "SELECT id FROM users"
    assert "Seq Scan on users" in res["plan"]
    assert statements[0] == "SET TRANSACTION READ ONLY"
    assert "statement_timeout" in statements[1]
    assert statements[2] == "EXPLAIN SELECT id FROM users"

    with pytest.raises(ValueError):
        explain_readonly_sql("postgresql://db", "DELETE FROM users WHERE id = 1")
