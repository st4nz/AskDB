import argparse
from collections.abc import Callable
import json
from pathlib import Path
import sys
from time import perf_counter

import psycopg

from app.agent import generate_sql, run_sql_agent
from app.config import get_settings
from app.db import execute_readonly_query, get_schema, validate_readonly_sql
from app.rag import retrieve_relevant_schema


DEFAULT_CASES_PATH = Path(__file__).resolve().parent.parent / "evals" / "cases.json"


def _normalize_cell(value):
    if isinstance(value, bool):
        return (0, int(value))
    if isinstance(value, (int, float)):
        return (1, round(float(value), 6))
    if value is None:
        return (2, "")
    return (3, str(value))


def _normalize_row(row: list) -> tuple:
    return tuple(_normalize_cell(cell) for cell in row)


def rows_match(actual_rows: list[list], expected_rows: list[list], *, ordered: bool = False) -> bool:
    """Compare query output rows with numeric normalization and optional row ordering."""
    if len(actual_rows) != len(expected_rows):
        return False
    actual_norm = [_normalize_row(r) for r in actual_rows]
    expected_norm = [_normalize_row(r) for r in expected_rows]
    if ordered:
        return actual_norm == expected_norm
    return sorted(actual_norm) == sorted(expected_norm)


def run_eval_suite(
    cases: list[dict],
    *,
    settings=None,
    schema: str | None = None,
    execute_fn: Callable[[str], dict] | None = None,
    validate_fn: Callable[[str], str] = validate_readonly_sql,
    generate_fn: Callable[[str, str, object], str] = generate_sql,
    max_attempts: int = 3,
) -> dict:
    """Run benchmark cases through run_sql_agent and compute execution and match metrics."""
    cfg = settings or get_settings()
    db_schema = schema if schema is not None else get_schema(cfg.database_url)
    executor = execute_fn or (lambda sql: execute_readonly_query(cfg.database_url, sql))

    results = []
    passed = 0
    executed = 0
    total_attempts = 0
    total_latency_ms = 0.0
    total_tokens = 0

    for case in cases:
        start = perf_counter()
        try:
            outcome = run_sql_agent(
                case["question"],
                retrieve_relevant_schema(case["question"], db_schema),
                cfg,
                execute_fn=executor,
                validate_fn=validate_fn,
                max_attempts=max_attempts,
                initial_generate_fn=generate_fn,
                non_retryable=(psycopg.OperationalError,),
            )
            elapsed_ms = round((perf_counter() - start) * 1000, 2)
            matched = rows_match(
                outcome["rows"],
                case["expected_rows"],
                ordered=case.get("ordered", False),
            )
            executed += 1
            if matched:
                passed += 1
            total_attempts += outcome["attempts"]
            total_latency_ms += elapsed_ms
            case_tokens = outcome.get("telemetry", {}).get("total_tokens", 0)
            total_tokens += case_tokens
            results.append(
                {
                    "id": case["id"],
                    "question": case["question"],
                    "executed": True,
                    "matched": matched,
                    "attempts": outcome["attempts"],
                    "latency_ms": elapsed_ms,
                    "total_tokens": case_tokens,
                    "sql": outcome["sql"],
                    "actual_rows": outcome["rows"],
                    "error": None,
                }
            )
        except Exception as exc:
            elapsed_ms = round((perf_counter() - start) * 1000, 2)
            total_attempts += max_attempts
            total_latency_ms += elapsed_ms
            results.append(
                {
                    "id": case["id"],
                    "question": case["question"],
                    "executed": False,
                    "matched": False,
                    "attempts": max_attempts,
                    "latency_ms": elapsed_ms,
                    "total_tokens": 0,
                    "sql": None,
                    "actual_rows": None,
                    "error": str(exc),
                }
            )

    total = len(cases)
    return {
        "total": total,
        "passed": passed,
        "executed": executed,
        "accuracy": round(passed / total, 4) if total else 0.0,
        "execution_rate": round(executed / total, 4) if total else 0.0,
        "avg_attempts": round(total_attempts / total, 2) if total else 0.0,
        "avg_latency_ms": round(total_latency_ms / total, 2) if total else 0.0,
        "total_tokens": total_tokens,
        "results": results,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Text-to-SQL benchmark cases.")
    parser.add_argument("--cases", type=Path, default=DEFAULT_CASES_PATH)
    parser.add_argument("--max-attempts", type=int, default=3)
    args = parser.parse_args(argv)

    cases = json.loads(args.cases.read_text())
    report = run_eval_suite(cases, max_attempts=args.max_attempts)
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] == report["total"] else 1


if __name__ == "__main__":
    sys.exit(main())
