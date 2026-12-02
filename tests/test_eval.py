import json
from types import SimpleNamespace

from app.eval import DEFAULT_CASES_PATH, rows_match, run_eval_suite


def test_rows_match_ignores_order_unless_requested():
    assert rows_match([["a", 1], ["b", 2]], [["b", 2.0], ["a", 1]], ordered=False)
    assert not rows_match([["a", 1], ["b", 2]], [["b", 2], ["a", 1]], ordered=True)
    assert rows_match([["b", 2], ["a", 1]], [["b", 2], ["a", 1]], ordered=True)


def test_default_eval_cases_file_is_valid():
    cases = json.loads(DEFAULT_CASES_PATH.read_text())
    assert len(cases) >= 5
    for case in cases:
        assert {"id", "question", "expected_rows"} <= set(case)


def test_run_eval_suite_computes_accuracy_and_self_correction_metrics():
    cases = [
        {"id": "c1", "question": "count users", "expected_rows": [[2]], "ordered": False},
        {"id": "c2", "question": "top user", "expected_rows": [["bob@example.com"]], "ordered": True},
        {"id": "c3", "question": "bad question", "expected_rows": [[999]], "ordered": False},
    ]

    def fake_generate(question, schema, settings):
        if "count" in question:
            return "SELECT COUNT(*) FROM users"
        if "top" in question:
            return "SELECT email FROM users ORDER BY id DESC LIMIT 1"
        return "DROP TABLE users"

    def fake_execute(sql):
        if "COUNT" in sql:
            return {"columns": ["count"], "rows": [[2]]}
        return {"columns": ["email"], "rows": [["bob@example.com"]]}

    # Prevent real OpenAI retries on c3 by keeping max_attempts=1
    settings = SimpleNamespace(
        database_url="db", openai_api_key="k", openai_model="m", openai_base_url=None
    )
    report = run_eval_suite(
        cases,
        settings=settings,
        schema="public.users(id integer PK, email text)",
        execute_fn=fake_execute,
        generate_fn=fake_generate,
        max_attempts=1,
    )

    assert report["total"] == 3
    assert report["passed"] == 2
    assert report["executed"] == 2
    assert report["accuracy"] == 0.6667
    assert report["execution_rate"] == 0.6667
    assert report["results"][0]["matched"] is True
    assert report["results"][2]["matched"] is False
    assert report["results"][2]["error"] is not None
