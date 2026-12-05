import type {
  AgentStageKey,
  ChatTurn,
  ExplainPlanResult,
  ModelProfile,
  QueryResult,
  TablePageResult,
} from "./types";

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

function buildQueryBody(
  question: string,
  profile?: ModelProfile | null,
  databaseUrl?: string | null,
  allowWriteProposal = true,
  history?: ChatTurn[],
  autoExecuteWrites = false,
) {
  return {
    question,
    explain: true,
    include_telemetry: true,
    allow_write_proposal: allowWriteProposal,
    ...(autoExecuteWrites ? { auto_execute_writes: true } : {}),
    ...(history && history.length > 0 ? { history } : {}),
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
  };
}

export function askAgent(
  question: string,
  profile?: ModelProfile | null,
  databaseUrl?: string | null,
  allowWriteProposal = false,
  history?: ChatTurn[],
): Promise<QueryResult> {
  return postJson<QueryResult>(
    "/query",
    buildQueryBody(question, profile, databaseUrl, allowWriteProposal, history),
  );
}

export interface AgentStreamHandlers {
  onStage?: (stage: AgentStageKey, detail?: string, attempt?: number) => void;
  onSqlDelta?: (delta: string) => void;
  onResult?: (result: QueryResult) => void;
  onAnswerDelta?: (delta: string) => void;
  history?: ChatTurn[];
  signal?: AbortSignal;
  autoExecuteWrites?: boolean;
}

export async function askAgentStream(
  question: string,
  profile: ModelProfile | null | undefined,
  databaseUrl: string | null | undefined,
  allowWriteProposal: boolean,
  handlers: AgentStreamHandlers,
): Promise<QueryResult> {
  const res = await fetch("/query/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      buildQueryBody(
        question,
        profile,
        databaseUrl,
        allowWriteProposal,
        handlers.history,
        handlers.autoExecuteWrites,
      ),
    ),
    signal: handlers.signal,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // Ignore parse error
    }
    throw new Error(detail);
  }

  if (!res.body) {
    return askAgent(question, profile, databaseUrl, allowWriteProposal);
  }

  const reader = res.body.getReader();
  const onAbort = () => {
    reader.cancel().catch(() => {});
  };
  if (handlers.signal?.aborted) {
    onAbort();
    throw new DOMException("Aborted", "AbortError");
  }
  handlers.signal?.addEventListener("abort", onAbort, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  const streamState: {
    result: QueryResult | null;
    answer?: string;
    followups?: string[];
  } = { result: null };

  const handleFrame = (frame: string) => {
    const dataLines = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) return;

    const payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    const type = payload.type;
    if (type === "stage") {
      handlers.onStage?.(
        payload.stage as AgentStageKey,
        typeof payload.detail === "string" ? payload.detail : undefined,
        typeof payload.attempt === "number" ? payload.attempt : undefined,
      );
    } else if (type === "sql_delta" && typeof payload.delta === "string") {
      handlers.onSqlDelta?.(payload.delta);
    } else if (type === "result") {
      streamState.result = {
        sql: String(payload.sql ?? ""),
        columns: (payload.columns as string[]) ?? [],
        rows: (payload.rows as unknown[][]) ?? [],
        rowcount: typeof payload.rowcount === "number" ? payload.rowcount : undefined,
        requires_approval: Boolean(payload.requires_approval),
        telemetry: payload.telemetry as QueryResult["telemetry"],
      };
      handlers.onResult?.(streamState.result);
    } else if (type === "answer_delta" && typeof payload.delta === "string") {
      handlers.onAnswerDelta?.(payload.delta);
    } else if (type === "done") {
      if (typeof payload.answer === "string") streamState.answer = payload.answer;
      if (Array.isArray(payload.followups)) streamState.followups = payload.followups as string[];
    } else if (type === "error") {
      throw new Error(typeof payload.detail === "string" ? payload.detail : "Failed to process query");
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (handlers.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        if (frame.trim()) handleFrame(frame);
      }
    }
    if (buffer.trim()) {
      handleFrame(buffer);
    }
  } finally {
    handlers.signal?.removeEventListener("abort", onAbort);
  }

  if (!streamState.result) {
    throw new Error("Stream ended before returning a query result");
  }
  return {
    ...streamState.result,
    answer: streamState.answer ?? streamState.result.answer,
    followups: streamState.followups ?? streamState.result.followups,
  };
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

export function explainReadonlySql(
  sql: string,
  databaseUrl?: string | null,
): Promise<ExplainPlanResult> {
  return postJson<ExplainPlanResult>("/sql/explain", {
    sql,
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
