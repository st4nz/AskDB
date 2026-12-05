import { lazy, Suspense, useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { oneDark } from "@codemirror/theme-one-dark";
import { keymap } from "@codemirror/view";
import { ArrowDown, ArrowUp, Check, Copy, Download, FileSearch, Network, Play, Plus, Settings, ShieldAlert, Table2, X } from "lucide-react";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { DbProfile, ExplainPlanResult, FontSettings, ModelProfile, QueryResult, SchemaTable, WorkspaceTab } from "../types";
import { ErDiagram } from "./ErDiagram";
import { SettingsPanel } from "./SettingsPanel";
import { TableViewer } from "./TableViewer";

const ResultChart = lazy(() =>
  import("./ResultChart").then((module) => ({ default: module.ResultChart })),
);

interface Props {
  tabs: WorkspaceTab[];
  activeTabId: string;
  tables: SchemaTable[];
  result: QueryResult | null;
  explainPlan: ExplainPlanResult | null;
  loading: boolean;
  error: string | null;
  pendingWriteSql: string | null;
  editorHeightPct: number;
  profiles: ModelProfile[];
  activeProfileId: string;
  dbProfiles: DbProfile[];
  activeDbId: string;
  activeDbUrl: string | null;
  fontSettings: FontSettings;
  onChangeFontSettings: (next: FontSettings) => void;
  onResizeStart: () => void;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  onChangeSql: (sqlText: string) => void;
  onRunSql: (sqlText: string) => void;
  onExplainSql: (sqlText: string) => void;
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
  explainPlan,
  loading,
  error,
  pendingWriteSql,
  editorHeightPct,
  profiles,
  activeProfileId,
  dbProfiles,
  activeDbId,
  activeDbUrl,
  fontSettings,
  onChangeFontSettings,
  onResizeStart,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onChangeSql,
  onRunSql,
  onExplainSql,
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
  const [copied, setCopied] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const activeSql = activeTab?.kind === "sql" ? activeTab.sql : "";

  const sqlSchema = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const table of tables) {
      const cols = table.columns.map((c) => c.name);
      map[table.fullName] = cols;
      map[table.name] = cols;
    }
    return map;
  }, [tables]);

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
              className="btn-outline"
              disabled={loading || !activeSql.trim()}
              onClick={() => onExplainSql(activeSql)}
            >
              <FileSearch size={13} />
              <span>Explain</span>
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
          fontSettings={fontSettings}
          onChangeFontSettings={onChangeFontSettings}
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
              extensions={[sql({ dialect: PostgreSQL, schema: sqlSchema, defaultSchema: "public" }), runKeymap]}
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
                  {explainPlan
                    ? "EXECUTION PLAN"
                    : result
                      ? `RESULTS (${result.rows.length} rows)`
                      : "RESULTS"}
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

            <div className={`results-body ${viewMode === "chart" ? "results-body-chart" : ""}`}>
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

              {!loading && !error && !result && !explainPlan && !pendingWriteSql && (
                <p className="text-muted-note">
                  Run a read-only SQL query (⌘/Ctrl + Enter), click a table icon in Explorer to browse/edit rows, or ask the AI Agent.
                </p>
              )}

              {!loading && !error && explainPlan && (
                <pre className="msg-sql" style={{ marginTop: 0 }}>{explainPlan.plan}</pre>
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
                          const isSorted = sortState.col === idx;
                          return (
                            <th
                              key={col + idx}
                              className={isNum ? "num" : undefined}
                              aria-sort={
                                isSorted ? (sortState.asc ? "ascending" : "descending") : "none"
                              }
                              onClick={() =>
                                setSortState((prev) => ({
                                  col: idx,
                                  asc: prev.col === idx ? !prev.asc : true,
                                }))
                              }
                            >
                              <span className="th-label">
                                {col}
                                {isSorted &&
                                  (sortState.asc ? (
                                    <ArrowUp size={11} aria-hidden="true" />
                                  ) : (
                                    <ArrowDown size={11} aria-hidden="true" />
                                  ))}
                              </span>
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

              {!loading && !error && result && viewMode === "chart" && result.columns.length > 0 && (
                <Suspense fallback={<p className="chart-empty">Loading chart...</p>}>
                  <ResultChart columns={result.columns} rows={result.rows} />
                </Suspense>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
