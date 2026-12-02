import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Code2, Download, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { deleteTableRow, fetchTableRows, insertTableRow, updateTableRow } from "../api";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { SchemaTable, TablePageResult } from "../types";

interface Props {
  table: SchemaTable;
  databaseUrl?: string | null;
  onOpenInSql: (table: SchemaTable) => void;
}

function parseInputValue(raw: string, dataType: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.toUpperCase() === "NULL") return null;
  if (/^(int|bigint|smallint|numeric|decimal|real|double)/i.test(dataType)) {
    const n = Number(trimmed);
    if (!Number.isNaN(n)) return n;
  }
  if (/^bool/i.test(dataType)) {
    if (trimmed.toLowerCase() === "true") return true;
    if (trimmed.toLowerCase() === "false") return false;
  }
  return raw;
}

export function TableViewer({ table, databaseUrl, onOpenInSql }: Props) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TablePageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });

  const [editingCell, setEditingCell] = useState<{ rowIdx: number; colIdx: number; value: string } | null>(null);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);
  const [showInsert, setShowInsert] = useState(false);
  const [newRowValues, setNewRowValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const loadPage = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTableRows(table.fullName, table.schema, targetPage, 50, databaseUrl);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [databaseUrl, table.fullName, table.schema],
  );

  useEffect(() => {
    setPage(1);
    setSortState({ col: -1, asc: true });
    setEditingCell(null);
    setConfirmDeleteIdx(null);
    setShowInsert(false);
    setNewRowValues({});
  }, [table.fullName, databaseUrl]);

  useEffect(() => {
    loadPage(page);
  }, [loadPage, page]);

  const columns = data?.columns ?? [];
  const rows = data?.rows ?? [];
  const numericIndices = useMemo(() => getNumericColumnIndices(columns, rows), [columns, rows]);
  const sorted = useMemo(() => sortRows(rows, sortState), [rows, sortState]);

  const pkCols = useMemo(() => table.columns.filter((c) => c.isPk).map((c) => c.name), [table.columns]);
  const colTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    table.columns.forEach((c) => map.set(c.name, c.dataType));
    return map;
  }, [table.columns]);
  const colMetaMap = useMemo(() => {
    const map = new Map<string, string>();
    table.columns.forEach((c) => {
      const tag = c.isPk ? " · PK" : c.fkTarget ? " · FK" : "";
      map.set(c.name, `${c.dataType}${tag}`);
    });
    return map;
  }, [table.columns]);

  const buildPkFromRow = (row: unknown[]): Record<string, unknown> => {
    const pk: Record<string, unknown> = {};
    pkCols.forEach((pkName) => {
      const idx = columns.indexOf(pkName);
      if (idx >= 0) pk[pkName] = row[idx];
    });
    return pk;
  };

  const handleSaveCell = async () => {
    if (!editingCell || pkCols.length === 0) return;
    const row = sorted[editingCell.rowIdx];
    const colName = columns[editingCell.colIdx];
    const dataType = colTypeMap.get(colName) ?? "text";
    setSaving(true);
    setError(null);
    try {
      await updateTableRow(
        table.fullName,
        buildPkFromRow(row),
        { [colName]: parseInputValue(editingCell.value, dataType) },
        table.schema,
        databaseUrl,
      );
      setEditingCell(null);
      await loadPage(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRow = async (row: unknown[]) => {
    if (pkCols.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await deleteTableRow(table.fullName, buildPkFromRow(row), table.schema, databaseUrl);
      setConfirmDeleteIdx(null);
      await loadPage(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleInsertRow = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = {};
    table.columns.forEach((c) => {
      const raw = newRowValues[c.name];
      if (raw !== undefined && raw.trim() !== "") {
        payload[c.name] = parseInputValue(raw, c.dataType);
      }
    });
    if (Object.keys(payload).length === 0) {
      setError("Enter at least one column value to insert.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await insertTableRow(table.fullName, payload, table.schema, databaseUrl);
      setNewRowValues({});
      setShowInsert(false);
      await loadPage(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total_rows / data.page_size)) : 1;

  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          padding: "12px 16px",
          borderBottom: "1px solid var(--border)",
          background: "var(--bg-subtle)",
        }}
      >
        <div>
          <div style={{ fontFamily: "var(--mono)", fontSize: "0.92rem", fontWeight: 700 }}>
            {table.fullName}
          </div>
          {data && (
            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              {data.total_rows} total rows · Page {page} of {totalPages}
              {pkCols.length > 0 ? " · Double-click a cell to edit" : " · Read-only (no PK)"}
            </div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <button type="button" className="btn-outline" onClick={() => setShowInsert((v) => !v)}>
            <Plus size={13} />
            <span>Add Row</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={loading || page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={13} />
            <span>Prev</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={loading || page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            <span>Next</span>
            <ChevronRight size={13} />
          </button>
          <button type="button" className="btn-outline" disabled={loading} onClick={() => loadPage(page)}>
            <RefreshCw size={13} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={!data || data.rows.length === 0}
            onClick={() => data && downloadCsv(`${table.name}.csv`, data.columns, sorted)}
          >
            <Download size={13} />
            <span>CSV</span>
          </button>
          <button type="button" className="btn-outline" onClick={() => onOpenInSql(table)}>
            <Code2 size={13} />
            <span>SQL</span>
          </button>
        </div>
      </div>

      <div style={{ padding: 14 }}>
        {showInsert && (
          <form
            onSubmit={handleInsertRow}
            style={{
              marginBottom: 14,
              padding: 14,
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--bg-subtle)",
            }}
          >
            <div className="settings-grid">
              {table.columns.map((col) => (
                <label key={col.name} className="field">
                  <span>
                    {col.name} ({col.dataType}
                    {col.isPk ? ", optional PK" : ""})
                  </span>
                  <input
                    type="text"
                    value={newRowValues[col.name] ?? ""}
                    onChange={(e) =>
                      setNewRowValues((prev) => ({ ...prev, [col.name]: e.target.value }))
                    }
                    placeholder={col.isPk ? "auto" : "value or NULL"}
                  />
                </label>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <button type="submit" className="btn-primary-sm" disabled={saving}>
                <Check size={13} />
                <span>{saving ? "Saving..." : "Insert Row"}</span>
              </button>
              <button type="button" className="btn-outline" onClick={() => setShowInsert(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading && (
          <div>
            <div className="skeleton-bar" style={{ width: "40%", marginBottom: 10 }} />
            <div className="skeleton-bar" style={{ width: "100%", height: 180 }} />
          </div>
        )}

        {!loading && error && (
          <div className="error-card" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        {!loading && data && data.rows.length === 0 && (
          <p style={{ margin: "10px 0", color: "var(--text-muted)" }}>
            Table {table.fullName} has 0 rows.
          </p>
        )}

        {!loading && data && data.rows.length > 0 && (
          <div className="table-scroll" style={{ maxHeight: 460 }}>
            <table>
              <thead>
                <tr>
                  {columns.map((col, idx) => {
                    const isNum = numericIndices.includes(idx);
                    const arrow = sortState.col === idx ? (sortState.asc ? " ▲" : " ▼") : "";
                    const meta = colMetaMap.get(col);
                    return (
                      <th
                        key={col + idx}
                        className={isNum ? "num" : undefined}
                        onClick={() =>
                          setSortState((prev) => ({
                            col: idx,
                            asc: prev.col === idx ? !prev.asc : true,
                          }))
                        }
                      >
                        <div>
                          {col}
                          {arrow}
                        </div>
                        {meta && <div className="th-meta">{meta}</div>}
                      </th>
                    );
                  })}
                  {pkCols.length > 0 && <th style={{ width: 110 }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => {
                      const colName = columns[cIdx];
                      const isPk = pkCols.includes(colName);
                      const isEditing =
                        editingCell?.rowIdx === rIdx && editingCell?.colIdx === cIdx;
                      const isNum = numericIndices.includes(cIdx);
                      return (
                        <td
                          key={cIdx}
                          className={isNum ? "num" : undefined}
                          onDoubleClick={() => {
                            if (pkCols.length > 0 && !isPk) {
                              setEditingCell({
                                rowIdx: rIdx,
                                colIdx: cIdx,
                                value: cell === null ? "" : String(cell),
                              });
                            }
                          }}
                        >
                          {isEditing ? (
                            <div className="cell-edit-inline">
                              <input
                                autoFocus
                                value={editingCell.value}
                                onChange={(e) =>
                                  setEditingCell({ ...editingCell, value: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleSaveCell();
                                  if (e.key === "Escape") setEditingCell(null);
                                }}
                              />
                              <button
                                type="button"
                                className="btn-outline"
                                style={{ padding: "3px 6px" }}
                                disabled={saving}
                                onClick={handleSaveCell}
                                aria-label="Save cell"
                              >
                                <Check size={12} />
                              </button>
                              <button
                                type="button"
                                className="btn-outline"
                                style={{ padding: "3px 6px" }}
                                onClick={() => setEditingCell(null)}
                                aria-label="Cancel edit"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ) : cell === null ? (
                            <span className="null-val">NULL</span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      );
                    })}
                    {pkCols.length > 0 && (
                      <td>
                        {confirmDeleteIdx === rIdx ? (
                          <div style={{ display: "flex", gap: 6 }}>
                            <button
                              type="button"
                              className="btn-danger-isolated"
                              style={{ marginLeft: 0 }}
                              disabled={saving}
                              onClick={() => handleDeleteRow(row)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="btn-outline"
                              style={{ padding: "4px 6px" }}
                              onClick={() => setConfirmDeleteIdx(null)}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="btn-outline"
                            style={{ padding: "4px 8px" }}
                            aria-label="Delete row"
                            onClick={() => setConfirmDeleteIdx(rIdx)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
