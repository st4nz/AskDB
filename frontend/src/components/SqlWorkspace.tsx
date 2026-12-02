import { useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { oneDark } from "@codemirror/theme-one-dark";
import { keymap } from "@codemirror/view";
import { Check, Copy, Download, Play, Plus, X } from "lucide-react";
import type { QueryResult, SqlTab } from "../types";

interface Props {
  tabs: SqlTab[];
  activeTabId: string;
  result: QueryResult | null;
  loading: boolean;
  error: string | null;
  editorHeightPct: number;
  onResizeStart: () => void;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  onChangeSql: (sqlText: string) => void;
  onRunSql: (sqlText: string) => void;
}

export function SqlWorkspace({
  tabs,
  activeTabId,
  result,
  loading,
  error,
  editorHeightPct,
  onResizeStart,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onChangeSql,
  onRunSql,
}: Props) {
  const [viewMode, setViewMode] = useState<"table" | "chart">("table");
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });
  const [metricIdx, setMetricIdx] = useState<number>(0);
  const [copied, setCopied] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

  const runKeymap = useMemo(
    () =>
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            if (activeTab?.sql.trim()) {
              onRunSql(activeTab.sql);
            }
            return true;
          },
        },
      ]),
    [activeTab?.sql, onRunSql],
  );

  const numericColIndices = useMemo(() => {
    if (!result || result.rows.length === 0) return [];
    return result.columns
      .map((_, idx) => idx)
      .filter((idx) =>
        result.rows.some((row) => typeof row[idx] === "number" && Number.isFinite(row[idx])),
      );
  }, [result]);

  const sortedRows = useMemo(() => {
    if (!result) return [];
    if (sortState.col < 0) return result.rows;
    const idx = sortState.col;
    const factor = sortState.asc ? 1 : -1;
    return [...result.rows].sort((a, b) => {
      const va = a[idx];
      const vb = b[idx];
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return (va > vb ? 1 : -1) * factor;
    });
  }, [result, sortState]);

  const activeMetric = numericColIndices.includes(metricIdx)
    ? metricIdx
    : (numericColIndices[0] ?? -1);

  const labelColIdx = useMemo(() => {
    if (!result) return -1;
    return result.columns.findIndex((_, idx) => !numericColIndices.includes(idx));
  }, [result, numericColIndices]);

  const handleCopySql = async () => {
    if (!activeTab?.sql) return;
    try {
      await navigator.clipboard.writeText(activeTab.sql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const handleExportCsv = () => {
    if (!result) return;
    const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const csv = [
      result.columns.map(esc).join(","),
      ...sortedRows.map((row) => row.map(esc).join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "query-results.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="pane-center" aria-label="SQL editor and results">
      <div className="editor-tabs-bar">
        <div className="tabs-list" role="tablist" aria-label="SQL editor tabs">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tab"
              aria-selected={tab.id === activeTab.id}
              className={`tab-btn ${tab.id === activeTab.id ? "active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
            >
              <span>{tab.title}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  className="tab-close"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="icon-btn"
            onClick={onAddTab}
            title="New SQL tab"
            aria-label="New SQL tab"
          >
            <Plus size={14} />
          </button>
        </div>

        <div className="editor-actions">
          <button type="button" className="btn-outline" onClick={handleCopySql}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Copied" : "Copy SQL"}</span>
          </button>
          <button
            type="button"
            className="btn-run"
            disabled={loading || !activeTab.sql.trim()}
            onClick={() => onRunSql(activeTab.sql)}
          >
            <Play size={13} />
            <span>{loading ? "Running..." : "Run SQL"}</span>
          </button>
        </div>
      </div>

      <div className="editor-wrap" style={{ height: `${editorHeightPct}%` }}>
        <CodeMirror
          value={activeTab.sql}
          height="100%"
          theme={oneDark}
          extensions={[sql({ dialect: PostgreSQL }), runKeymap]}
          onChange={(val) => onChangeSql(val)}
          basicSetup={{
            lineNumbers: true,
            highlightActiveLineGutter: true,
            foldGutter: false,
          }}
        />
      </div>

      <div className="resizer-h" onMouseDown={onResizeStart} role="separator" aria-orientation="horizontal" />

      <div className="results-panel">
        <div className="results-head">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--text-secondary)" }}>
              {result ? `RESULTS (${result.rows.length} rows)` : "RESULTS"}
            </span>
            <div className="segmented" role="group" aria-label="Result view mode">
              <button
                type="button"
                aria-pressed={viewMode === "table"}
                onClick={() => setViewMode("table")}
              >
                Table
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "chart"}
                disabled={!result || numericColIndices.length === 0}
                onClick={() => setViewMode("chart")}
              >
                Chart
              </button>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {viewMode === "chart" && numericColIndices.length > 0 && result && (
              <select
                aria-label="Chart metric"
                value={activeMetric}
                onChange={(e) => setMetricIdx(Number(e.target.value))}
                style={{
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "3px 8px",
                  fontSize: "0.76rem",
                }}
              >
                {numericColIndices.map((idx) => (
                  <option key={idx} value={idx}>
                    {result.columns[idx]}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn-outline"
              disabled={!result}
              onClick={handleExportCsv}
            >
              <Download size={13} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="results-body">
          {loading && (
            <div>
              <div className="skeleton-bar" style={{ width: "45%", marginBottom: 10 }} />
              <div className="skeleton-bar" style={{ width: "100%", height: 110 }} />
            </div>
          )}

          {!loading && error && <div className="msg-error">{error}</div>}

          {!loading && !error && !result && (
            <p style={{ margin: "6px 0", color: "var(--text-muted)", fontSize: "0.85rem" }}>
              Run a read-only SQL query (⌘/Ctrl + Enter) or ask the AI Agent on the right.
            </p>
          )}

          {!loading && !error && result && viewMode === "table" && (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {result.columns.map((col, idx) => {
                      const isNum = numericColIndices.includes(idx);
                      const arrow =
                        sortState.col === idx ? (sortState.asc ? " ▲" : " ▼") : "";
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
                          {col}
                          {arrow}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => {
                        const isNum = numericColIndices.includes(cIdx);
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

          {!loading && !error && result && viewMode === "chart" && activeMetric >= 0 && (
            <div className="chart-list">
              {(() => {
                const slice = sortedRows.slice(0, 20);
                const maxVal = Math.max(
                  ...slice.map((r) => Math.abs(Number(r[activeMetric]) || 0)),
                  1,
                );
                return slice.map((row, idx) => {
                  const val = Number(row[activeMetric]) || 0;
                  const pct = Math.max((Math.abs(val) / maxVal) * 100, 2);
                  const label =
                    labelColIdx >= 0 ? String(row[labelColIdx] ?? "NULL") : `Row ${idx + 1}`;
                  return (
                    <div key={idx} className="chart-row">
                      <span className="chart-label" title={label}>
                        {label}
                      </span>
                      <div className="chart-track">
                        <div className="chart-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="chart-val">
                        {Number.isInteger(val) ? String(val) : val.toFixed(2)}
                      </span>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
