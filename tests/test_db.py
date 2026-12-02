import pytest

from app.db import validate_readonly_sql


def test_validate_readonly_accepts_select():
    assert validate_readonly_sql("SELECT * FROM users") == "SELECT * FROM users"


def test_validate_readonly_accepts_with():
    sql = "WITH x AS (SELECT 1) SELECT * FROM x"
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
