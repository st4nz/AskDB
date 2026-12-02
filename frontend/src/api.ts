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

export async function fetchSchema(databaseUrl?: string | null): Promise<string> {
  const qs = databaseUrl ? `?database_url=${encodeURIComponent(databaseUrl)}` : "";
  const res = await fetch(`/schema${qs}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.detail || `Failed to load schema (${res.status})`);
  }
  return data.schema as string;
}

export function askAgent(
  question: string,
  profile?: ModelProfile | null,
  databaseUrl?: string | null,
  allowWriteProposal = false,
): Promise<QueryResult> {
  return postJson<QueryResult>("/query", {
    question,
    explain: true,
    include_telemetry: true,
    allow_write_proposal: allowWriteProposal,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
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

export function testDbConnection(databaseUrl: string): Promise<{ ok: boolean; tables: number }> {
  return postJson("/db/test", { database_url: databaseUrl });
}

export function runReadonlySql(
  sql: string,
  maxRows = 200,
  databaseUrl?: string | null,
): Promise<QueryResult> {
  return postJson<QueryResult>("/sql", {
    sql,
    max_rows: maxRows,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function executeWriteSql(
  sql: string,
  databaseUrl?: string | null,
): Promise<QueryResult> {
  return postJson<QueryResult>("/sql/write", {
    sql,
    confirm: true,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function sampleColumn(
  table: string,
  column: string,
  schemaName = "public",
  limit = 5,
  databaseUrl?: string | null,
): Promise<{ table: string; column: string; samples: unknown[] }> {
  return postJson("/sample", {
    table,
    column,
    schema_name: schemaName,
    limit,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function fetchTableRows(
  table: string,
  schemaName = "public",
  page = 1,
  pageSize = 50,
  databaseUrl?: string | null,
): Promise<TablePageResult> {
  return postJson<TablePageResult>("/table", {
    table,
    schema_name: schemaName,
    page,
    page_size: pageSize,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function insertTableRow(
  table: string,
  values: Record<string, unknown>,
  schemaName = "public",
  databaseUrl?: string | null,
): Promise<{ columns: string[]; rows: unknown[][] }> {
  return postJson("/table/insert", {
    table,
    values,
    schema_name: schemaName,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function updateTableRow(
  table: string,
  pk: Record<string, unknown>,
  updates: Record<string, unknown>,
  schemaName = "public",
  databaseUrl?: string | null,
): Promise<{ updated: number; columns: string[]; rows: unknown[][] }> {
  return postJson("/table/update", {
    table,
    pk,
    updates,
    schema_name: schemaName,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function deleteTableRow(
  table: string,
  pk: Record<string, unknown>,
  schemaName = "public",
  databaseUrl?: string | null,
): Promise<{ deleted: number }> {
  return postJson("/table/delete", {
    table,
    pk,
    schema_name: schemaName,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}

export function importCsvTable(
  tableName: string,
  csvText: string,
  schemaName = "public",
  databaseUrl?: string | null,
): Promise<{ table: string; columns: string[]; rows_imported: number }> {
  return postJson("/import/csv", {
    table_name: tableName,
    csv_text: csvText,
    schema_name: schemaName,
    ...(databaseUrl ? { database_url: databaseUrl } : {}),
  });
}
