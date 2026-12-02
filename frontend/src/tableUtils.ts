export function getNumericColumnIndices(columns: string[], rows: unknown[][]): number[] {
  if (rows.length === 0) return [];
  return columns
    .map((_, idx) => idx)
    .filter((idx) =>
      rows.some((row) => typeof row[idx] === "number" && Number.isFinite(row[idx])),
    );
}

export function sortRows(
  rows: unknown[][],
  sortState: { col: number; asc: boolean },
): unknown[][] {
  if (sortState.col < 0) return rows;
  const idx = sortState.col;
  const factor = sortState.asc ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = a[idx];
    const vb = b[idx];
    if (va === vb) return 0;
    if (va === null || va === undefined) return 1;
    if (vb === null || vb === undefined) return -1;
    return (va > vb ? 1 : -1) * factor;
  });
}

export function downloadCsv(filename: string, columns: string[], rows: unknown[][]): void {
  const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const csv = [columns.map(esc).join(","), ...rows.map((row) => row.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
