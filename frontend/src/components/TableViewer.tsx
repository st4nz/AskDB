import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Code2, Download, RefreshCw } from "lucide-react";
import { fetchTableRows } from "../api";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { SchemaTable, TablePageResult } from "../types";

interface Props {
  table: SchemaTable;
  onOpenInSql: (table: SchemaTable) => void;
}

export function TableViewer({ table, onOpenInSql }: Props) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<TablePageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });

  const loadPage = useCallback(
    async (targetPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTableRows(table.fullName, table.schema, targetPage, 50);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [table.fullName, table.schema],
  );

  useEffect(() => {
    setPage(1);
    setSortState({ col: -1, asc: true });
  }, [table.fullName]);

  useEffect(() => {
    loadPage(page);
  }, [loadPage, page]);

  const columns = data?.columns ?? [];
  const rows = data?.rows ?? [];
  const numericIndices = useMemo(() => getNumericColumnIndices(columns, rows), [columns, rows]);
  const sorted = useMemo(() => sortRows(rows, sortState), [rows, sortState]);

  const colMetaMap = useMemo(() => {
    const map = new Map<string, string>();
    table.columns.forEach((c) => {
      const tag = c.isPk ? " · PK" : c.fkTarget ? " · FK" : "";
      map.set(c.name, `${c.dataType}${tag}`);
    });
    return map;
  }, [table.columns]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total_rows / data.page_size)) : 1;

  return (
    <div className="table-viewer">
      <div className="results-head">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontFamily: "var(--mono)", fontSize: "0.82rem", fontWeight: 600 }}>
            {table.fullName}
          </span>
          {data && (
            <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
              {data.total_rows} total rows · Page {page} of {totalPages}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn-outline"
            disabled={loading || page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            <ChevronLeft size={13} />
            <span>Prev</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={loading || page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            aria-label="Next page"
          >
            <span>Next</span>
            <ChevronRight size={13} />
          </button>
          <button
            type="button"
            className="btn-outline"
            disabled={loading}
            onClick={() => loadPage(page)}
          >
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
          <button
            type="button"
            className="btn-outline"
            onClick={() => onOpenInSql(table)}
          >
            <Code2 size={13} />
            <span>Open in SQL</span>
          </button>
        </div>
      </div>

      <div className="results-body">
        {loading && (
          <div>
            <div className="skeleton-bar" style={{ width: "40%", marginBottom: 10 }} />
            <div className="skeleton-bar" style={{ width: "100%", height: 180 }} />
          </div>
        )}

        {!loading && error && <div className="msg-error">{error}</div>}

        {!loading && !error && data && data.rows.length === 0 && (
          <p style={{ margin: "10px 0", color: "var(--text-muted)", fontSize: "0.86rem" }}>
            Table {table.fullName} has 0 rows.
          </p>
        )}

        {!loading && !error && data && data.rows.length > 0 && (
          <div className="table-scroll" style={{ maxHeight: "100%" }}>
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
                        {meta && (
                          <div
                            style={{
                              fontSize: "0.68rem",
                              fontWeight: 400,
                              fontFamily: "var(--mono)",
                              color: "var(--text-muted)",
                            }}
                          >
                            {meta}
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {sorted.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => {
                      const isNum = numericIndices.includes(cIdx);
                      return (
                        <td key={cIdx} className={isNum ? "num" : undefined}>
                          {cell === null ? (
                            <span style={{ color: "var(--text-muted)", fontFamily: "var(--mono)" }}>
                              NULL
                            </span>
                          ) : (
                            String(cell)
                          )}
                        </td>
                      );
                    })}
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
