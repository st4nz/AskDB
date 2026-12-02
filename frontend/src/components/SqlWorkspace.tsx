import { useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { oneDark } from "@codemirror/theme-one-dark";
import { keymap } from "@codemirror/view";
import { Check, Copy, Download, Network, Play, Plus, Settings, ShieldAlert, Table2, X } from "lucide-react";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { DbProfile, ModelProfile, QueryResult, SchemaTable, WorkspaceTab } from "../types";
import { ErDiagram } from "./ErDiagram";
import { SettingsPanel } from "./SettingsPanel";
import { TableViewer } from "./TableViewer";

interface Props {
  tabs: WorkspaceTab[];
  activeTabId: string;
  tables: SchemaTable[];
  result: QueryResult | null;
  loading: boolean;
  error: string | null;
  pendingWriteSql: string | null;
  editorHeightPct: number;
  profiles: ModelProfile[];
  activeProfileId: string;
  dbProfiles: DbProfile[];
  activeDbId: string;
  activeDbUrl: string | null;
  onResizeStart: () => void;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  onChangeSql: (sqlText: string) => void;
  onRunSql: (sqlText: string) => void;
  onApproveWrite: (sqlText: string) => void;
  onCancelWrite: () => void;
  onOpenTableTab: (table: SchemaTable) => void;
  onOpenTableInSql: (table: SchemaTable) => void;
  onSaveProfile: (profile: ModelProfile) => void;
  onDeleteProfile: (id: string) => void;
  onSelectProfile: (id: string) => void;
  onSaveDbProfile: (profile: DbProfile) => void;
  onDeleteDbProfile: (id: string) => void;
  onSelectDbProfile: (id: string) => void;
}

export function SqlWorkspace({
  tabs,
  activeTabId,
  tables,
  result,
  loading,
  error,
  pendingWriteSql,
  editorHeightPct,
  profiles,
  activeProfileId,
  dbProfiles,
  activeDbId,
  activeDbUrl,
  onResizeStart,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onChangeSql,
  onRunSql,
  onApproveWrite,
  onCancelWrite,
  onOpenTableTab,
  onOpenTableInSql,
  onSaveProfile,
  onDeleteProfile,
  onSelectProfile,
  onSaveDbProfile,
  onDeleteDbProfile,
  onSelectDbProfile,
}: Props) {
  const [viewMode, setViewMode] = useState<"table" | "chart">("table");
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });
  const [metricIdx, setMetricIdx] = useState<number>(0);
  const [copied, setCopied] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const activeSql = activeTab?.kind === "sql" ? activeTab.sql : "";

  const runKeymap = useMemo(
    () =>
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            if (activeTab?.kind === "sql" && activeTab.sql.trim()) {
              onRunSql(activeTab.sql);
            }
            return true;
          },
        },
      ]),
    [activeTab, onRunSql],
  );

  const numericColIndices = useMemo(
    () => (result ? getNumericColumnIndices(result.columns, result.rows) : []),
    [result],
  );

  const sortedRows = useMemo(
    () => (result ? sortRows(result.rows, sortState) : []),
    [result, sortState],
  );

  const activeMetric = numericColIndices.includes(metricIdx)
    ? metricIdx
    : (numericColIndices[0] ?? -1);

  const labelColIdx = useMemo(() => {
    if (!result) return -1;
    return result.columns.findIndex((_, idx) => !numericColIndices.includes(idx));
  }, [result, numericColIndices]);

  const handleCopySql = async () => {
    if (!activeSql) return;
    try {
      await navigator.clipboard.writeText(activeSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <section className="pane-center" aria-label="SQL editor and database viewer">
      <div className="editor-tabs-bar">
        <div className="tabs-list" role="tablist" aria-label="Workspace tabs">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              role="tab"
              aria-selected={tab.id === activeTab.id}
              className={`tab-btn ${tab.id === activeTab.id ? "active" : ""}`}
              onClick={() => onSelectTab(tab.id)}
            >
              {tab.kind === "table" && (
                <Table2 size={12} style={{ color: "var(--accent)" }} aria-hidden="true" />
              )}
              {tab.kind === "settings" && (
                <Settings size={12} style={{ color: "var(--accent)" }} aria-hidden="true" />
              )}
              {tab.kind === "diagram" && (
                <Network size={12} style={{ color: "var(--accent)" }} aria-hidden="true" />
              )}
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

        {activeTab.kind === "sql" && (
          <div className="editor-actions">
            <button type="button" className="btn-outline" onClick={handleCopySql}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "Copied" : "Copy SQL"}</span>
            </button>
            <button
              type="button"
              className="btn-run"
              disabled={loading || !activeSql.trim()}
              onClick={() => onRunSql(activeSql)}
            >
              <Play size={13} />
              <span>{loading ? "Running..." : "Run SQL"}</span>
            </button>
          </div>
        )}
      </div>

      {activeTab.kind === "diagram" ? (
        <ErDiagram tables={tables} onOpenTable={onOpenTableTab} />
      ) : activeTab.kind === "settings" ? (
        <SettingsPanel
          profiles={profiles}
          activeProfileId={activeProfileId}
          dbProfiles={dbProfiles}
          activeDbId={activeDbId}
          onSaveProfile={onSaveProfile}
          onDeleteProfile={onDeleteProfile}
          onSelectProfile={onSelectProfile}
          onSaveDbProfile={onSaveDbProfile}
          onDeleteDbProfile={onDeleteDbProfile}
          onSelectDbProfile={onSelectDbProfile}
        />
      ) : activeTab.kind === "table" ? (
        <TableViewer table={activeTab.table} databaseUrl={activeDbUrl} onOpenInSql={onOpenTableInSql} />
      ) : (
        <>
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

          <div
            className="resizer-h"
            onMouseDown={onResizeStart}
            role="separator"
            aria-orientation="horizontal"
          />

          <div className="results-panel">
            <div className="results-head">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span className="results-title">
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
                    className="chart-select"
                    value={activeMetric}
                    onChange={(e) => setMetricIdx(Number(e.target.value))}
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
                  onClick={() => result && downloadCsv("query-results.csv", result.columns, sortedRows)}
                >
                  <Download size={13} />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            <div className="results-body">
              {pendingWriteSql && (
                <div className="write-approval-banner">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                    <ShieldAlert size={15} />
                    <span>Write approval required — review before executing</span>
                  </div>
                  <pre className="msg-sql">{pendingWriteSql}</pre>
                  <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button
                      type="button"
                      className="btn-run"
                      disabled={loading}
                      onClick={() => onApproveWrite(pendingWriteSql)}
                    >
                      <Check size={13} />
                      <span>Approve &amp; Execute</span>
                    </button>
                    <button type="button" className="btn-outline" onClick={onCancelWrite}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {loading && (
                <div>
                  <div className="skeleton-bar" style={{ width: "45%", marginBottom: 10 }} />
                  <div className="skeleton-bar" style={{ width: "100%", height: 110 }} />
                </div>
              )}

              {!loading && error && <div className="msg-error">{error}</div>}

              {!loading && !error && !result && !pendingWriteSql && (
                <p className="text-muted-note">
                  Run a read-only SQL query (⌘/Ctrl + Enter), click a table icon in Explorer to browse/edit rows, or ask the AI Agent.
                </p>
              )}

              {!loading && !error && result && result.columns.length === 0 && result.rowcount !== undefined && (
                <div className="msg-success">
                  Statement executed — {result.rowcount} row(s) affected.
                </div>
              )}

              {!loading && !error && result && result.columns.length > 0 && viewMode === "table" && (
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
                                  <span className="null-val">NULL</span>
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
        </>
      )}
    </section>
  );
}
