export interface SchemaColumn {
  name: string;
  dataType: string;
  isPk: boolean;
  fkTarget: string | null;
}

export interface SchemaTable {
  fullName: string;
  schema: string;
  name: string;
  columns: SchemaColumn[];
}

export interface Telemetry {
  model: string;
  attempts: number;
  sample_peeks: number;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface QueryResult {
  sql: string;
  columns: string[];
  rows: unknown[][];
  latency_ms?: number;
  answer?: string;
  followups?: string[];
  telemetry?: Telemetry;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  sql?: string;
  followups?: string[];
  telemetry?: Telemetry;
  rowCount?: number;
}

export interface SqlTab {
  id: string;
  title: string;
  sql: string;
}

export interface HistoryEntry {
  id: string;
  label: string;
  sql: string;
  rowCount: number;
  latencyMs?: number;
}
