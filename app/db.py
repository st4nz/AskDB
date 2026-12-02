import psycopg
import sqlglot
from sqlglot import exp
from sqlglot.errors import ParseError


DEFAULT_MAX_ROWS = 200
DEFAULT_TIMEOUT_MS = 5000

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


def validate_readonly_sql(sql: str) -> str:
    """Validate that SQL is a single read-only Postgres SELECT/WITH/set-op query."""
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

    tree = statements[0]
    if not isinstance(tree, (exp.Select, exp.SetOperation)):
        raise ValueError("Only read-only SELECT/WITH queries are allowed")

    for node in tree.walk():
        if isinstance(node, FORBIDDEN_AST_NODES):
            raise ValueError("Only read-only SELECT queries are allowed")
        if isinstance(node, exp.Func):
            fn_name = (node.name if isinstance(node, exp.Anonymous) else node.sql_name()).lower()
            if fn_name in FORBIDDEN_FUNCTIONS:
                raise ValueError(f"Function '{fn_name}' is not allowed in read-only queries")

    return cleaned


def apply_row_limit(sql: str, max_rows: int = DEFAULT_MAX_ROWS) -> str:
    """Wrap a validated query in an outer LIMIT to cap returned rows."""
    if max_rows <= 0:
        raise ValueError("max_rows must be positive")
    return f"SELECT * FROM ({sql}) AS _q LIMIT {int(max_rows)}"


def get_schema(database_url: str) -> str:
    query = """
        SELECT table_schema, table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY table_schema, table_name, ordinal_position
    """
    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            cur.execute(query)
            rows = cur.fetchall()

    tables: dict[tuple[str, str], list[str]] = {}
    for schema, table, column, data_type in rows:
        tables.setdefault((schema, table), []).append(f"{column} {data_type}")

    if not tables:
        return "No tables found."

    lines = []
    for (schema, table), columns in tables.items():
        lines.append(f"{schema}.{table}({', '.join(columns)})")
    return "\n".join(lines)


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
    return {"columns": columns, "rows": [list(row) for row in rows]}
