import test from "node:test";
import assert from "node:assert/strict";

import { askAgentStream } from "../src/api.ts";
import { buildChartData, inferChartType, inferDimension, inferMetric } from "../src/chartData.ts";
import { parseSchemaText } from "../src/schemaParser.ts";
import { filterSlashCommands, parseSampleTarget, parseSlashCommand, resolveModelMatch } from "../src/slashCommands.ts";
import { getNumericColumnIndices, sortRows } from "../src/tableUtils.ts";

test("parseSchemaText extracts tables, PKs, and FK targets", () => {
  const schema = [
    "public.users(id integer PK, email text)",
    "public.orders(id integer PK, user_id integer -> public.users.id, total numeric)",
  ].join("\n");
  const tables = parseSchemaText(schema);
  assert.equal(tables.length, 2);
  assert.equal(tables[0].fullName, "public.users");
  assert.equal(tables[0].columns[0].isPk, true);
  assert.equal(tables[1].columns[1].fkTarget, "public.users.id");
});

test("tableUtils detects numeric columns and sorts nulls last", () => {
  const cols = ["name", "total"];
  const rows = [["b", 20], ["a", null], ["c", 5]];
  assert.deepEqual(getNumericColumnIndices(cols, rows), [1]);
  assert.deepEqual(sortRows(rows, { col: 1, asc: true }), [["c", 5], ["b", 20], ["a", null]]);
});

test("chartData infers dimensions/metrics and aggregates grouped values", () => {
  const cols = ["created_at", "total_amount"];
  const rows = [
    ["2026-01-01", 10],
    ["2026-01-01", 15],
    ["2026-01-02", 20],
  ];
  const dim = inferDimension(cols, rows);
  const metric = inferMetric(cols, rows);
  assert.equal(dim, 0);
  assert.equal(metric, 1);
  assert.equal(inferChartType(cols, rows, dim), "line");
  const chart = buildChartData(cols, rows, {
    dimensionIdx: dim,
    metricIdx: metric,
    aggregation: "sum",
    chartType: "line",
  });
  assert.deepEqual(
    chart.data.map((d) => ({ label: d.label, value: d.value })),
    [
      { label: "2026-01-01", value: 25 },
      { label: "2026-01-02", value: 20 },
    ],
  );
});

test("askAgentStream parses SSE stage, token, result, and done frames", async () => {
  const sseBody = [
    'data: {"type":"stage","stage":"thinking","detail":"Scanning"}',
    'data: {"type":"sql_delta","delta":"SELECT 1"}',
    'data: {"type":"result","sql":"SELECT 1","columns":["n"],"rows":[[1]]}',
    'data: {"type":"answer_delta","delta":"One row."}',
    'data: {"type":"done","answer":"One row.","followups":["More?"]}',
  ].join("\n\n") + "\n\n";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseBody));
          controller.close();
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );

  try {
    const stages: string[] = [];
    let sqlText = "";
    let answerText = "";
    const res = await askAgentStream("count", null, null, false, {
      onStage: (s) => stages.push(s),
      onSqlDelta: (d) => {
        sqlText += d;
      },
      onAnswerDelta: (d) => {
        answerText += d;
      },
    });
    assert.deepEqual(stages, ["thinking"]);
    assert.equal(sqlText, "SELECT 1");
    assert.equal(answerText, "One row.");
    assert.equal(res.sql, "SELECT 1");
    assert.deepEqual(res.followups, ["More?"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("slashCommands parses commands, filters autocomplete, and splits sample targets", () => {
  assert.deepEqual(parseSlashCommand("normal question"), { kind: "none" });
  assert.deepEqual(parseSlashCommand("/sql SELECT * FROM users"), {
    kind: "known",
    command: "/sql",
    arg: "SELECT * FROM users",
  });
  assert.deepEqual(parseSlashCommand("/Schema users"), {
    kind: "known",
    command: "/schema",
    arg: "users",
  });
  assert.deepEqual(parseSlashCommand("/yolo off"), {
    kind: "known",
    command: "/yolo",
    arg: "off",
  });
  assert.deepEqual(parseSlashCommand("/bogus"), { kind: "unknown", command: "/bogus" });

  assert.deepEqual(
    filterSlashCommands("/s").map((c) => c.name),
    ["/schema", "/sql", "/sample", "/settings"],
  );
  assert.deepEqual(filterSlashCommands("/sql SELECT"), []);

  assert.deepEqual(parseSampleTarget("orders.status"), {
    schema: "public",
    table: "orders",
    column: "status",
  });
  assert.deepEqual(parseSampleTarget("analytics.events.kind"), {
    schema: "analytics",
    table: "analytics.events",
    column: "kind",
  });
  assert.equal(parseSampleTarget("invalid"), null);

  const models = [
    { id: "m1", label: "OpenRouter Free", baseUrl: "https://openrouter.ai/api/v1", apiKey: "", model: "openrouter/free" },
    { id: "m2", label: "Groq Fast", baseUrl: "https://api.groq.com/openai/v1", apiKey: "", model: "llama-3.3-70b" },
  ];
  assert.deepEqual(resolveModelMatch("default", models), { kind: "default" });
  assert.deepEqual(resolveModelMatch("2", models), { kind: "profile", profile: models[1] });
  assert.deepEqual(resolveModelMatch("openrouter", models), { kind: "profile", profile: models[0] });
  assert.deepEqual(resolveModelMatch("missing", models), { kind: "none" });
});

test("askAgentStream rejects cleanly with AbortError when aborted mid-stream", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(streamController) {
          streamController.enqueue(
            new TextEncoder().encode('data: {"type":"stage","stage":"thinking"}\n\n'),
          );
        },
      }),
      { status: 200, headers: { "Content-Type": "text/event-stream" } },
    );

  try {
    await assert.rejects(
      askAgentStream("hang", null, null, false, {
        signal: controller.signal,
        onStage: () => controller.abort(),
      }),
      (err: unknown) => err instanceof DOMException && err.name === "AbortError",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
