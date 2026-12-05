import csv
from datetime import date, datetime, time
from decimal import Decimal
import io
import re
import time as _time
from uuid import UUID

import psycopg
from psycopg import sql as pg_sql
import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError


DEFAULT_MAX_ROWS = 200
DEFAULT_TIMEOUT_MS = 5000
DEFAULT_SCHEMA_TTL_SECONDS = 300

_SCHEMA_CACHE: dict[str, tuple[float, str]] = {}

FORBIDDEN_AST_NODES = (
    exp.Insert,
    exp.Update,
    exp.Delete,
    exp.Drop,
    exp.Alter,
    exp.Create,
    exp.Command,
    exp.Copy,
    exp.Merge,
    exp.TruncateTable,
    exp.Set,
    exp.Transaction,
    exp.Commit,
    exp.Rollback,
    exp.Into,
    exp.Lock,
)

FORBIDDEN_FUNCTIONS = {
    "pg_sleep",
    "pg_sleep_for",
    "pg_sleep_until",
    "pg_terminate_backend",
    "pg_cancel_backend",
    "pg_reload_conf",
    "pg_rotate_logfile",
    "dblink",
    "dblink_exec",
    "dblink_connect",
    "lo_export",
    "lo_import",
    "lo_unlink",
    "pg_read_file",
    "pg_read_binary_file",
    "pg_ls_dir",
    "query_to_xml",
}


def _parse_single_statement(sql: str) -> tuple[str, exp.Expression]:
    cleaned = sql.strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned:
        raise ValueError("SQL is empty")

    try:
        statements = [stmt for stmt in sqlglot.parse(cleaned, read="postgres") if stmt is not None]
    except ParseError as exc:
        raise ValueError(f"Invalid SQL syntax: {exc}") from exc

    if not statements:
        raise ValueError("SQL is empty")
    if len(statements) > 1:
        raise ValueError("Multiple SQL statements are not allowed")
    return cleaned, statements[0]


def _check_forbidden_functions(tree: exp.Expression) -> None:
    for node in tree.walk():
        if isinstance(node, exp.Func):
            fn_name = (node.name if isinstance(node, exp.Anonymous) else node.sql_name()).lower()
            if fn_name in FORBIDDEN_FUNCTIONS:
                raise ValueError(f"Function '{fn_name}' is not allowed")


def validate_readonly_sql(sql: str) -> str:
    """Validate that SQL is a single read-only Postgres SELECT/WITH/set-op query."""
    cleaned, tree = _parse_single_statement(sql)
    if not isinstance(tree, (exp.Select, exp.SetOperation)):
        raise ValueError("Only read-only SELECT/WITH queries are allowed")

    for node in tree.walk():
        if isinstance(node, FORBIDDEN_AST_NODES):
            raise ValueError("Only read-only SELECT queries are allowed")
    _check_forbidden_functions(tree)
    return cleaned


WRITE_BLOCKED_AST_NODES = (
    exp.Drop,
    exp.Alter,
    exp.Create,
    exp.Command,
    exp.Copy,
    exp.TruncateTable,
    exp.Set,
    exp.Transaction,
    exp.Commit,
    exp.Rollback,
    exp.Into,
    exp.Lock,
)


def validate_write_sql(sql: str) -> str:
    """Validate a single human-approved DML statement (INSERT, UPDATE/DELETE with WHERE)."""
    cleaned, tree = _parse_single_statement(sql)
    if not isinstance(tree, (exp.Insert, exp.Update, exp.Delete)):
        raise ValueError("Only INSERT, UPDATE, or DELETE statements are allowed in write mode")

    if isinstance(tree, (exp.Update, exp.Delete)) and tree.args.get("where") is None:
        raise ValueError("UPDATE and DELETE statements must include a WHERE clause")

    for node in tree.walk():
        if isinstance(node, WRITE_BLOCKED_AST_NODES):
            raise ValueError("DDL and administrative commands are not allowed")
    _check_forbidden_functions(tree)
    return cleaned


def apply_row_limit(sql: str, max_rows: int = DEFAULT_MAX_ROWS) -> str:
    """Wrap a validated query in an outer LIMIT to cap returned rows."""
    if max_rows <= 0:
        raise ValueError("max_rows must be positive")
    return f"SELECT * FROM ({sql}) AS _q LIMIT {int(max_rows)}"


def clear_schema_cache() -> None:
    """Clear cached database schema snapshots."""
    _SCHEMA_CACHE.clear()


def _serialize_value(value):
    """Convert Postgres/Python types into JSON-safe primitives."""
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value) if value.is_finite() else str(value)
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    return value


def get_schema(
    database_url: str,
    *,
    ttl_seconds: int = DEFAULT_SCHEMA_TTL_SECONDS,
    use_cache: bool = True,
) -> str:
    """Introspect Postgres tables, columns, primary keys, and foreign keys with TTL caching."""
    now = _time.monotonic()
    if use_cache and ttl_seconds > 0 and database_url in _SCHEMA_CACHE:
        cached_at, cached_schema = _SCHEMA_CACHE[database_url]
        if now - cached_at < ttl_seconds:
            return cached_schema

    columns_query = """
        SELECT table_schema, table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY table_schema, table_name, ordinal_position
    """
    pk_query = """
        SELECT ns.nspname, cls.relname, att.attname
        FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        JOIN unnest(con.conkey) AS ck(attnum) ON true
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ck.attnum
        WHERE con.contype = 'p'
          AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
    """
    fk_query = """
        SELECT
            ns.nspname,
            cls.relname,
            att.attname,
            fns.nspname,
            fcls.relname,
            fatt.attname
        FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        JOIN unnest(con.conkey) WITH ORDINALITY AS ck(attnum, ord) ON true
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ck.attnum
        JOIN pg_class fcls ON fcls.oid = con.confrelid
        JOIN pg_namespace fns ON fns.oid = fcls.relnamespace
        JOIN unnest(con.confkey) WITH ORDINALITY AS fk(attnum, ord) ON fk.ord = ck.ord
        JOIN pg_attribute fatt ON fatt.attrelid = con.confrelid AND fatt.attnum = fk.attnum
        WHERE con.contype = 'f'
          AND ns.nspname NOT IN ('pg_catalog', 'information_schema')
        ORDER BY ns.nspname, cls.relname, att.attnum
    """
    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            cur.execute(columns_query)
            column_rows = cur.fetchall()
            cur.execute(pk_query)
            pk_rows = cur.fetchall()
            cur.execute(fk_query)
            fk_rows = cur.fetchall()

    primary_keys = {(schema, table, col) for schema, table, col in pk_rows}
    foreign_keys = {
        (schema, table, col): f"{ref_schema}.{ref_table}.{ref_col}"
        for schema, table, col, ref_schema, ref_table, ref_col in fk_rows
    }

    tables: dict[tuple[str, str], list[str]] = {}
    for schema, table, column, data_type in column_rows:
        parts = [f"{column} {data_type}"]
        if (schema, table, column) in primary_keys:
            parts.append("PK")
        if (schema, table, column) in foreign_keys:
            parts.append(f"-> {foreign_keys[(schema, table, column)]}")
        tables.setdefault((schema, table), []).append(" ".join(parts))

    result = (
        "\n".join(f"{schema}.{table}({', '.join(cols)})" for (schema, table), cols in tables.items())
        if tables
        else "No tables found."
    )
    if use_cache and ttl_seconds > 0:
        _SCHEMA_CACHE[database_url] = (_time.monotonic(), result)
    return result


def execute_readonly_query(
    database_url: str,
    sql: str,
    *,
    max_rows: int = DEFAULT_MAX_ROWS,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Execute a validated read-only SQL query with row limit and statement timeout."""
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")
    safe_sql = validate_readonly_sql(sql)
    bounded_sql = apply_row_limit(safe_sql, max_rows)
    with psycopg.connect(database_url) as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(bounded_sql)
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
    return {
        "columns": columns,
        "rows": [[_serialize_value(val) for val in row] for row in rows],
    }


def explain_readonly_sql(
    database_url: str,
    sql: str,
    *,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Return the Postgres EXPLAIN plan for a validated read-only query without mutating data."""
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")
    safe_sql = validate_readonly_sql(sql)
    with psycopg.connect(database_url) as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(f"EXPLAIN {safe_sql}")
            rows = cur.fetchall()
    return {
        "sql": safe_sql,
        "plan": "\n".join(str(row[0]) for row in rows),
    }


def _parse_table_ref(table: str, schema: str = "public") -> tuple[str, str]:
    return table.split(".", 1) if "." in table else (schema, table)


def get_column_samples(
    database_url: str,
    table: str,
    column: str,
    *,
    schema: str = "public",
    limit: int = 5,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> list:
    """Return up to `limit` non-null distinct sample values for a verified column."""
    if limit <= 0 or limit > 20:
        raise ValueError("limit must be between 1 and 20")
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    table_schema, table_name = _parse_table_ref(table, schema)

    with psycopg.connect(database_url) as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = %s AND table_name = %s AND column_name = %s
                """,
                (table_schema, table_name, column),
            )
            if cur.fetchone() is None:
                raise ValueError(f"Unknown column: {table_schema}.{table_name}.{column}")

            sample_query = pg_sql.SQL(
                "SELECT DISTINCT {col} FROM {sch}.{tbl} WHERE {col} IS NOT NULL LIMIT %s"
            ).format(
                col=pg_sql.Identifier(column),
                sch=pg_sql.Identifier(table_schema),
                tbl=pg_sql.Identifier(table_name),
            )
            cur.execute(sample_query, (int(limit),))
            return [_serialize_value(row[0]) for row in cur.fetchall()]


def get_table_rows(
    database_url: str,
    table: str,
    *,
    schema: str = "public",
    page: int = 1,
    page_size: int = 50,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Return paginated rows and total count for a verified Postgres table."""
    if page < 1:
        raise ValueError("page must be >= 1")
    if page_size <= 0 or page_size > 200:
        raise ValueError("page_size must be between 1 and 200")
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    table_schema, table_name = _parse_table_ref(table, schema)
    offset = (page - 1) * page_size

    with psycopg.connect(database_url) as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT 1
                FROM information_schema.tables
                WHERE table_schema = %s AND table_name = %s
                """,
                (table_schema, table_name),
            )
            if cur.fetchone() is None:
                raise ValueError(f"Unknown table: {table_schema}.{table_name}")

            sch_id = pg_sql.Identifier(table_schema)
            tbl_id = pg_sql.Identifier(table_name)
            cur.execute(pg_sql.SQL("SELECT COUNT(*) FROM {sch}.{tbl}").format(sch=sch_id, tbl=tbl_id))
            total_rows = int(cur.fetchone()[0])

            cur.execute(
                pg_sql.SQL("SELECT * FROM {sch}.{tbl} LIMIT %s OFFSET %s").format(
                    sch=sch_id, tbl=tbl_id
                ),
                (int(page_size), int(offset)),
            )
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
            return {
                "table": f"{table_schema}.{table_name}",
                "page": page,
                "page_size": page_size,
                "total_rows": total_rows,
                "columns": columns,
                "rows": [[_serialize_value(val) for val in row] for row in rows],
            }


def _verify_table_columns(
    cur, table_schema: str, table_name: str, requested_columns: list[str]
) -> set[str]:
    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = %s AND table_name = %s
        """,
        (table_schema, table_name),
    )
    available = {row[0] for row in cur.fetchall()}
    if not available:
        raise ValueError(f"Unknown table: {table_schema}.{table_name}")
    for col in requested_columns:
        if col not in available:
            raise ValueError(f"Unknown column: {table_schema}.{table_name}.{col}")
    return available


def _get_pk_columns(cur, table_schema: str, table_name: str) -> list[str]:
    cur.execute(
        """
        SELECT att.attname
        FROM pg_constraint con
        JOIN pg_class cls ON cls.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cls.relnamespace
        JOIN unnest(con.conkey) WITH ORDINALITY AS ck(attnum, ord) ON true
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ck.attnum
        WHERE con.contype = 'p'
          AND ns.nspname = %s
          AND cls.relname = %s
        ORDER BY ck.ord
        """,
        (table_schema, table_name),
    )
    pks = [row[0] for row in cur.fetchall()]
    if not pks:
        raise ValueError(f"Table {table_schema}.{table_name} has no primary key")
    return pks


def _build_pk_where(pk_cols: list[str], pk_values: dict) -> tuple[pg_sql.Composed, list]:
    missing = [col for col in pk_cols if col not in pk_values]
    if missing:
        raise ValueError(f"Missing primary key value(s): {', '.join(missing)}")
    clauses = [
        pg_sql.SQL("{col} = %s").format(col=pg_sql.Identifier(col)) for col in pk_cols
    ]
    return pg_sql.SQL(" AND ").join(clauses), [pk_values[col] for col in pk_cols]


def insert_table_row(
    database_url: str,
    table: str,
    values: dict,
    *,
    schema: str = "public",
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Insert one row into a verified Postgres table using parameterized values."""
    if not values:
        raise ValueError("Insert values must not be empty")
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    table_schema, table_name = _parse_table_ref(table, schema)
    cols = list(values.keys())

    with psycopg.connect(database_url) as conn:
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            _verify_table_columns(cur, table_schema, table_name, cols)
            query = pg_sql.SQL(
                "INSERT INTO {sch}.{tbl} ({cols}) VALUES ({placeholders}) RETURNING *"
            ).format(
                sch=pg_sql.Identifier(table_schema),
                tbl=pg_sql.Identifier(table_name),
                cols=pg_sql.SQL(", ").join(pg_sql.Identifier(c) for c in cols),
                placeholders=pg_sql.SQL(", ").join(pg_sql.Placeholder() for _ in cols),
            )
            cur.execute(query, [values[c] for c in cols])
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
            return {
                "columns": columns,
                "rows": [[_serialize_value(val) for val in row] for row in rows],
            }


def update_table_row(
    database_url: str,
    table: str,
    pk: dict,
    updates: dict,
    *,
    schema: str = "public",
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Update a single row identified by primary key using parameterized values."""
    if not updates:
        raise ValueError("Updates must not be empty")
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    table_schema, table_name = _parse_table_ref(table, schema)
    update_cols = list(updates.keys())

    with psycopg.connect(database_url) as conn:
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            _verify_table_columns(cur, table_schema, table_name, update_cols)
            pk_cols = _get_pk_columns(cur, table_schema, table_name)
            where_sql, where_params = _build_pk_where(pk_cols, pk)

            set_sql = pg_sql.SQL(", ").join(
                pg_sql.SQL("{col} = %s").format(col=pg_sql.Identifier(c)) for c in update_cols
            )
            query = pg_sql.SQL(
                "UPDATE {sch}.{tbl} SET {sets} WHERE {where} RETURNING *"
            ).format(
                sch=pg_sql.Identifier(table_schema),
                tbl=pg_sql.Identifier(table_name),
                sets=set_sql,
                where=where_sql,
            )
            cur.execute(query, [updates[c] for c in update_cols] + where_params)
            updated = int(cur.rowcount or 0)
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
            return {
                "updated": updated,
                "columns": columns,
                "rows": [[_serialize_value(val) for val in row] for row in rows],
            }


def delete_table_row(
    database_url: str,
    table: str,
    pk: dict,
    *,
    schema: str = "public",
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Delete a single row identified by primary key."""
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    table_schema, table_name = _parse_table_ref(table, schema)

    with psycopg.connect(database_url) as conn:
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            _verify_table_columns(cur, table_schema, table_name, [])
            pk_cols = _get_pk_columns(cur, table_schema, table_name)
            where_sql, where_params = _build_pk_where(pk_cols, pk)
            query = pg_sql.SQL("DELETE FROM {sch}.{tbl} WHERE {where}").format(
                sch=pg_sql.Identifier(table_schema),
                tbl=pg_sql.Identifier(table_name),
                where=where_sql,
            )
            cur.execute(query, where_params)
            return {"deleted": int(cur.rowcount or 0)}


def execute_write_query(
    database_url: str,
    sql: str,
    *,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Execute a human-approved INSERT, UPDATE, or DELETE statement."""
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")
    safe_sql = validate_write_sql(sql)
    with psycopg.connect(database_url) as conn:
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(safe_sql)
            rowcount = int(cur.rowcount or 0)
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
    return {
        "sql": safe_sql,
        "rowcount": rowcount,
        "columns": columns,
        "rows": [[_serialize_value(val) for val in row] for row in rows],
    }


def _sanitize_identifier(raw: str, fallback: str) -> str:
    cleaned = re.sub(r"[^a-z0-9_]+", "_", raw.strip().lower()).strip("_")
    if not cleaned or not re.match(r"^[a-z_]", cleaned):
        cleaned = f"{fallback}_{cleaned}" if cleaned else fallback
    return cleaned[:63]


def _infer_column_type(values: list[str]) -> str:
    non_empty = [v.strip() for v in values if v.strip() != ""]
    if not non_empty:
        return "TEXT"
    if all(v.lower() in {"true", "false"} for v in non_empty):
        return "BOOLEAN"
    try:
        for v in non_empty:
            if "." in v:
                raise ValueError
            int(v)
        return "BIGINT"
    except ValueError:
        pass
    try:
        for v in non_empty:
            float(v)
        return "DOUBLE PRECISION"
    except ValueError:
        return "TEXT"


def _coerce_csv_value(raw: str, col_type: str):
    stripped = raw.strip()
    if stripped == "":
        return None
    if col_type == "BOOLEAN":
        return stripped.lower() == "true"
    if col_type == "BIGINT":
        return int(stripped)
    if col_type == "DOUBLE PRECISION":
        return float(stripped)
    return raw


def import_csv_table(
    database_url: str,
    table_name: str,
    csv_text: str,
    *,
    schema: str = "public",
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict:
    """Create a Postgres table from CSV text with inferred types and insert rows."""
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", table_name):
        raise ValueError("Invalid table name; use letters, numbers, and underscores")
    if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,62}", schema):
        raise ValueError("Invalid schema name")
    if not csv_text or not csv_text.strip():
        raise ValueError("CSV content is empty")
    if len(csv_text) > 2_000_000:
        raise ValueError("CSV file exceeds 2MB limit")
    if timeout_ms <= 0:
        raise ValueError("timeout_ms must be positive")

    reader = csv.reader(io.StringIO(csv_text))
    all_rows = list(reader)
    if len(all_rows) < 2:
        raise ValueError("CSV must include a header row and at least one data row")

    raw_headers = all_rows[0]
    data_rows = all_rows[1:]
    if len(data_rows) > 5000:
        raise ValueError("CSV exceeds 5000 row limit")

    columns: list[str] = []
    seen: dict[str, int] = {}
    for idx, header in enumerate(raw_headers, start=1):
        base = _sanitize_identifier(header, f"col_{idx}")
        count = seen.get(base, 0) + 1
        seen[base] = count
        columns.append(base if count == 1 else f"{base}_{count}")

    padded_rows = [
        (row + [""] * len(columns))[: len(columns)] for row in data_rows if any(c.strip() for c in row)
    ]
    if not padded_rows:
        raise ValueError("CSV contains no non-empty data rows")

    col_types = [
        _infer_column_type([r[col_idx] for r in padded_rows]) for col_idx in range(len(columns))
    ]
    typed_rows = [
        tuple(_coerce_csv_value(r[col_idx], col_types[col_idx]) for col_idx in range(len(columns)))
        for r in padded_rows
    ]

    col_defs = [
        pg_sql.SQL("{col} {typ}").format(
            col=pg_sql.Identifier(col), typ=pg_sql.SQL(col_type)
        )
        for col, col_type in zip(columns, col_types)
    ]
    if "_row_id" not in columns:
        col_defs.insert(0, pg_sql.SQL("_row_id SERIAL PRIMARY KEY"))

    sch_id = pg_sql.Identifier(schema)
    tbl_id = pg_sql.Identifier(table_name)
    create_sql = pg_sql.SQL("CREATE TABLE IF NOT EXISTS {sch}.{tbl} ({defs})").format(
        sch=sch_id, tbl=tbl_id, defs=pg_sql.SQL(", ").join(col_defs)
    )
    insert_sql = pg_sql.SQL("INSERT INTO {sch}.{tbl} ({cols}) VALUES ({placeholders})").format(
        sch=sch_id,
        tbl=tbl_id,
        cols=pg_sql.SQL(", ").join(pg_sql.Identifier(c) for c in columns),
        placeholders=pg_sql.SQL(", ").join(pg_sql.Placeholder() for _ in columns),
    )

    with psycopg.connect(database_url) as conn:
        conn.execute(f"SET LOCAL statement_timeout = {int(timeout_ms)}")
        with conn.cursor() as cur:
            cur.execute(create_sql)
            cur.executemany(insert_sql, typed_rows)

    clear_schema_cache()
    return {
        "table": f"{schema}.{table_name}",
        "columns": columns,
        "rows_imported": len(typed_rows),
    }
