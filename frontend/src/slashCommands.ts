import type { ModelProfile } from "./types";

export interface SlashCommandSpec {
  name: string;
  usage: string;
  description: string;
  takesArgs: boolean;
}

export const SLASH_COMMANDS: SlashCommandSpec[] = [
  { name: "/model", usage: "/model [name]", description: "List or switch active AI model", takesArgs: false },
  { name: "/yolo", usage: "/yolo [on|off]", description: "Toggle YOLO auto-write mode", takesArgs: false },
  { name: "/schema", usage: "/schema [table]", description: "List tables or inspect columns", takesArgs: false },
  { name: "/sql", usage: "/sql <query>", description: "Run read-only SQL in the editor", takesArgs: true },
  { name: "/explain", usage: "/explain [sql]", description: "Show Postgres EXPLAIN plan", takesArgs: false },
  { name: "/sample", usage: "/sample <table>.<col>", description: "Peek 5 distinct column values", takesArgs: true },
  { name: "/settings", usage: "/settings", description: "Open Models, DB & Font Settings", takesArgs: false },
  { name: "/clear", usage: "/clear", description: "Clear chat messages", takesArgs: false },
  { name: "/help", usage: "/help", description: "Show available / commands", takesArgs: false },
];

export type ParsedSlashCommand =
  | { kind: "none" }
  | { kind: "known"; command: string; arg: string }
  | { kind: "unknown"; command: string };

export function parseSlashCommand(input: string): ParsedSlashCommand {
  const trimmed = input.trim();
  if (!trimmed.startsWith("/")) {
    return { kind: "none" };
  }
  const spaceIdx = trimmed.search(/\s/);
  const command = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
  const matched = SLASH_COMMANDS.some((spec) => spec.name === command);
  if (!matched) {
    return { kind: "unknown", command };
  }
  return { kind: "known", command, arg };
}

export function filterSlashCommands(draft: string): SlashCommandSpec[] {
  const trimmedStart = draft.trimStart();
  if (!trimmedStart.startsWith("/") || /\s/.test(trimmedStart)) {
    return [];
  }
  const needle = trimmedStart.toLowerCase();
  return SLASH_COMMANDS.filter((spec) => spec.name.startsWith(needle));
}

export function resolveModelMatch(
  query: string,
  profiles: ModelProfile[],
): { kind: "default" } | { kind: "profile"; profile: ModelProfile } | { kind: "none" } {
  const needle = query.trim().toLowerCase();
  if (!needle) return { kind: "none" };
  if (needle === "default" || needle === "server" || needle === ".env") {
    return { kind: "default" };
  }
  const asIndex = Number(needle);
  if (Number.isInteger(asIndex) && asIndex >= 1 && asIndex <= profiles.length) {
    return { kind: "profile", profile: profiles[asIndex - 1] };
  }
  const exact = profiles.find(
    (p) => p.label.toLowerCase() === needle || p.model.toLowerCase() === needle,
  );
  if (exact) return { kind: "profile", profile: exact };
  const partial = profiles.find(
    (p) => p.label.toLowerCase().includes(needle) || p.model.toLowerCase().includes(needle),
  );
  return partial ? { kind: "profile", profile: partial } : { kind: "none" };
}

export function parseSampleTarget(arg: string): { table: string; column: string; schema: string } | null {
  const cleaned = arg.trim();
  if (!cleaned) return null;
  const parts = cleaned.split(".").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    return { schema: "public", table: parts[0], column: parts[1] };
  }
  if (parts.length === 3) {
    return { schema: parts[0], table: `${parts[0]}.${parts[1]}`, column: parts[2] };
  }
  return null;
}
