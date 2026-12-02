import type { SchemaColumn, SchemaTable } from "./types";

export function parseSchemaText(schemaText: string): SchemaTable[] {
  const tables: SchemaTable[] = [];
  for (const rawLine of schemaText.split("\n")) {
    const line = rawLine.trim();
    if (!line || line === "No tables found." || !line.includes("(")) continue;

    const openIdx = line.indexOf("(");
    const fullName = line.slice(0, openIdx).trim();
    const dotIdx = fullName.indexOf(".");
    const schema = dotIdx >= 0 ? fullName.slice(0, dotIdx) : "public";
    const name = dotIdx >= 0 ? fullName.slice(dotIdx + 1) : fullName;

    const inner = line.slice(openIdx + 1, line.endsWith(")") ? -1 : undefined);
    const columns: SchemaColumn[] = inner
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const fkSplit = part.split("->");
        const left = fkSplit[0].trim();
        const fkTarget = fkSplit[1] ? fkSplit[1].trim() : null;
        const tokens = left.split(/\s+/);
        const colName = tokens[0] || "";
        const isPk = tokens[tokens.length - 1] === "PK";
        const typeTokens = isPk ? tokens.slice(1, -1) : tokens.slice(1);
        return {
          name: colName,
          dataType: typeTokens.join(" ") || "unknown",
          isPk,
          fkTarget,
        };
      });

    tables.push({ fullName, schema, name, columns });
  }
  return tables;
}
