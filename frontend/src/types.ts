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
  rowcount?: number;
  requires_approval?: boolean;
  answer?: string;
  followups?: string[];
  telemetry?: Telemetry;
}

export interface BriefingEntry {
  id: string;
  question: string;
  answer: string;
  sql: string;
  columns: string[];
  rows: unknown[][];
  followups: string[];
  telemetry?: Telemetry;
  requiresApproval?: boolean;
  rowcount?: number;
}

export interface TablePageResult {
  table: string;
  page: number;
  page_size: number;
  total_rows: number;
  columns: string[];
  rows: unknown[][];
}

export interface ModelProfile {
  id: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface DbProfile {
  id: string;
  label: string;
  databaseUrl: string;
}

export type WorkspaceSection = "briefings" | "tables" | "diagram" | "sql" | "csv" | "settings";

export interface SqlTab {
  id: string;
  title: string;
  sql: string;
}
