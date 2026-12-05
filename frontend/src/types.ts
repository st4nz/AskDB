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

export type AgentStageKey =
  | "thinking"
  | "crafting"
  | "sampling"
  | "evaluating"
  | "refining"
  | "distilling";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ExplainPlanResult {
  sql: string;
  plan: string;
}

export interface AgentProgress {
  stage: AgentStageKey;
  detail?: string;
  attempt?: number;
  streamingSql: string;
  streamingAnswer: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  sql?: string;
  requiresApproval?: boolean;
  followups?: string[];
  telemetry?: Telemetry;
  rowCount?: number;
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

export interface FontSettings {
  uiSize: number;
  codeSize: number;
}

export type WorkspaceTab =
  | {
      id: string;
      kind: "sql";
      title: string;
      sql: string;
    }
  | {
      id: string;
      kind: "table";
      title: string;
      table: SchemaTable;
    }
  | {
      id: string;
      kind: "settings";
      title: string;
    }
  | {
      id: string;
      kind: "diagram";
      title: string;
    };

export interface HistoryEntry {
  id: string;
  label: string;
  sql: string;
  rowCount: number;
  latencyMs?: number;
}
