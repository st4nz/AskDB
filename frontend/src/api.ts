import type { ModelProfile, QueryResult, TablePageResult } from "./types";

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.detail || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchSchema(): Promise<string> {
  const res = await fetch("/schema");
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.detail || `Failed to load schema (${res.status})`);
  }
  return data.schema as string;
}

export function askAgent(question: string, profile?: ModelProfile | null): Promise<QueryResult> {
  return postJson<QueryResult>("/query", {
    question,
    explain: true,
    include_telemetry: true,
    ...(profile
      ? {
          llm: {
            base_url: profile.baseUrl || null,
            api_key: profile.apiKey || null,
            model: profile.model,
          },
        }
      : {}),
  });
}

export function testLlmConnection(
  baseUrl: string,
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; model: string }> {
  return postJson("/llm/test", {
    base_url: baseUrl || null,
    api_key: apiKey || null,
    model,
  });
}

export function runReadonlySql(sql: string, maxRows = 200): Promise<QueryResult> {
  return postJson<QueryResult>("/sql", { sql, max_rows: maxRows });
}

export function sampleColumn(
  table: string,
  column: string,
  schemaName = "public",
  limit = 5,
): Promise<{ table: string; column: string; samples: unknown[] }> {
  return postJson("/sample", { table, column, schema_name: schemaName, limit });
}

export function fetchTableRows(
  table: string,
  schemaName = "public",
  page = 1,
  pageSize = 50,
): Promise<TablePageResult> {
  return postJson<TablePageResult>("/table", {
    table,
    schema_name: schemaName,
    page,
    page_size: pageSize,
  });
}
