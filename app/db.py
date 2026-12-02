import re

import psycopg


FORBIDDEN_KEYWORDS = {
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "CREATE",
    "TRUNCATE",
    "GRANT",
    "REVOKE",
    "COPY",
    "CALL",
    "DO",
    "VACUUM",
    "ANALYZE",
    "COMMENT",
    "REFRESH",
    "REINDEX",
    "CLUSTER",
    "SECURITY",
}


def validate_readonly_sql(sql: str) -> str:
    cleaned = sql.strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned:
        raise ValueError("SQL is empty")
    if ";" in cleaned:
        raise ValueError("Multiple SQL statements are not allowed")

    first = re.match(r"[A-Za-z]+", cleaned)
    if not first or first.group(0).upper() not in {"SELECT", "WITH"}:
        raise ValueError("Only read-only SELECT/WITH queries are allowed")

    upper_tokens = set(re.findall(r"[A-Za-z_]+", cleaned.upper()))
    forbidden = upper_tokens & FORBIDDEN_KEYWORDS
    if forbidden:
        raise ValueError("Only read-only SELECT queries are allowed")

    return cleaned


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


def execute_readonly_query(database_url: str, sql: str) -> dict:
    safe_sql = validate_readonly_sql(sql)
    with psycopg.connect(database_url) as conn:
        conn.execute("SET TRANSACTION READ ONLY")
        with conn.cursor() as cur:
            cur.execute(safe_sql)
            columns = [desc[0] for desc in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
    return {"columns": columns, "rows": [list(row) for row in rows]}
