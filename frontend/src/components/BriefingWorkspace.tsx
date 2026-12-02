import { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Send,
  ShieldAlert,
  ShieldCheck,
  Settings,
} from "lucide-react";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { BriefingEntry, ModelProfile, SchemaTable } from "../types";

interface Props {
  briefing: BriefingEntry | null;
  loading: boolean;
  error: string | null;
  tables: SchemaTable[];
  profiles: ModelProfile[];
  activeProfileId: string;
  allowWriteProposal: boolean;
  onSelectProfile: (id: string) => void;
  onToggleWriteProposal: (allow: boolean) => void;
  onAsk: (question: string) => void;
  onApproveWrite: (sql: string) => void;
  onDismissWrite: () => void;
  onOpenSqlInWorkbench: (sql: string) => void;
  onOpenTables: () => void;
  onOpenSettings: () => void;
}

const STARTER_QUESTIONS = [
  "Total amount spent per customer email, ordered highest first",
  "How many orders did each customer place?",
  "What is the total revenue across all orders?",
];

export function BriefingWorkspace({
  briefing,
  loading,
  error,
  tables,
  profiles,
  activeProfileId,
  allowWriteProposal,
  onSelectProfile,
  onToggleWriteProposal,
  onAsk,
  onApproveWrite,
  onDismissWrite,
  onOpenSqlInWorkbench,
  onOpenTables,
  onOpenSettings,
}: Props) {
  const [draft, setDraft] = useState("");
  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });
  const [metricIdx, setMetricIdx] = useState<number>(0);

  const columns = briefing?.columns ?? [];
  const rows = briefing?.rows ?? [];

  const numericColIndices = useMemo(
    () => getNumericColumnIndices(columns, rows),
    [columns, rows],
  );
  const sortedRows = useMemo(() => sortRows(rows, sortState), [rows, sortState]);

  const activeMetric = numericColIndices.includes(metricIdx)
    ? metricIdx
    : (numericColIndices[0] ?? -1);

  const labelColIdx = useMemo(
    () => columns.findIndex((_, idx) => !numericColIndices.includes(idx)),
    [columns, numericColIndices],
  );

  const canChart = rows.length > 0 && activeMetric >= 0;

  const submitDraft = () => {
    const q = draft.trim();
    if (!q || loading) return;
    setDraft("");
    setShowSql(false);
    setSortState({ col: -1, asc: true });
    onAsk(q);
  };

  const handleCopySql = async () => {
    if (!briefing?.sql) return;
    try {
      await navigator.clipboard.writeText(briefing.sql);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 1400);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="desk-container">
      <form
        className="ask-composer"
        onSubmit={(e) => {
          e.preventDefault();
          submitDraft();
        }}
      >
        <div className="ask-row">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder="Ask a plain-English question about your Postgres data..."
            aria-label="Ask a business question"
            rows={1}
          />
          <button type="submit" className="btn-primary" disabled={loading || !draft.trim()}>
            <Send size={15} />
            <span>{loading ? "Analyzing..." : "Ask Analyst"}</span>
          </button>
        </div>

        <div className="ask-foot">
          <div className="ask-controls">
            <select
              className="model-select"
              aria-label="Select AI model"
              value={activeProfileId}
              onChange={(e) => onSelectProfile(e.target.value)}
            >
              <option value="">Model: Server Default (.env)</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  Model: {p.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn-outline" onClick={onOpenSettings}>
              <Settings size={13} />
              <span>Endpoints &amp; Keys</span>
            </button>
            <label className="write-check">
              <input
                type="checkbox"
                checked={allowWriteProposal}
                onChange={(e) => onToggleWriteProposal(e.target.checked)}
              />
              <span>Allow write proposals (approval required)</span>
            </label>
          </div>
          <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
            Enter to ask · Shift+Enter for newline
          </span>
        </div>
      </form>

      {error && (
        <div className="error-card" role="alert">
          <strong>Could not answer question</strong>
          <div style={{ marginTop: 4 }}>{error}</div>
        </div>
      )}

      {loading && (
        <section className="briefing-sheet" aria-live="polite" aria-label="Preparing briefing">
          <div className="skeleton-bar" style={{ width: "32%" }} />
          <div className="skeleton-bar" style={{ width: "78%", height: 28 }} />
          <div className="skeleton-bar" style={{ width: "100%", height: 180 }} />
        </section>
      )}

      {!loading && !briefing && (
        <section className="briefing-sheet">
          <h2 className="briefing-headline">Ask a question to generate a verified data briefing</h2>
          <p style={{ margin: 0, color: "var(--text-secondary)", maxWidth: "66ch" }}>
            Answers run read-only against your connected Postgres database ({tables.length} tables ready). Charts and tables lead the screen; SQL stays tucked behind View SQL unless you want to inspect it.
          </p>
          <div className="chip-row">
            {STARTER_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                className="chip"
                onClick={() => {
                  setShowSql(false);
                  setSortState({ col: -1, asc: true });
                  onAsk(q);
                }}
              >
                {q}
              </button>
            ))}
          </div>
        </section>
      )}

      {!loading && briefing && (
        <article className="briefing-sheet">
          <div className="briefing-question-echo">Question: {briefing.question}</div>
          <h2 className="briefing-headline">{briefing.answer}</h2>

          <div className="lineage-strip">
            <div className="lineage-meta">
              <span className="verified-pill">
                <ShieldCheck size={13} />
                <span>{briefing.requiresApproval ? "Pending Approval" : "Verified Read-Only"}</span>
              </span>
              {!briefing.requiresApproval && (
                <span>
                  {briefing.rowcount !== undefined
                    ? `${briefing.rowcount} row(s) updated`
                    : `${briefing.rows.length} row(s)`}
                </span>
              )}
              {briefing.telemetry && (
                <>
                  <span>{briefing.telemetry.latency_ms} ms</span>
                  <span>{briefing.telemetry.model}</span>
                </>
              )}
            </div>

            <div className="lineage-actions">
              <button
                type="button"
                className="btn-outline"
                onClick={() => setShowSql((s) => !s)}
                aria-expanded={showSql}
              >
                <Code2 size={13} />
                <span>{showSql ? "Hide SQL" : "View SQL"}</span>
                {showSql ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
              {briefing.rows.length > 0 && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => downloadCsv("briefing-results.csv", columns, sortedRows)}
                >
                  <Download size={13} />
                  <span>Export CSV</span>
                </button>
              )}
              <button type="button" className="btn-outline" onClick={onOpenTables}>
                <span>Browse Tables</span>
              </button>
            </div>
          </div>

          {showSql && (
            <div className="sql-drawer">
              <div className="sql-drawer-head">
                <span>Generated Postgres SQL</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn-outline" onClick={handleCopySql}>
                    {copiedSql ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedSql ? "Copied" : "Copy SQL"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => onOpenSqlInWorkbench(briefing.sql)}
                  >
                    <Code2 size={12} />
                    <span>Edit in SQL Workbench</span>
                  </button>
                </div>
              </div>
              <pre className="code-block">{briefing.sql}</pre>
            </div>
          )}

          {briefing.requiresApproval && (
            <div className="write-approval-card">
              <div className="write-approval-head">
                <ShieldAlert size={16} />
                <span>Human approval required — this statement has not run yet</span>
              </div>
              <pre className="code-block">{briefing.sql}</pre>
              <div className="write-approval-actions">
                <div style={{ display: "flex", gap: 10 }}>
                  <button
                    type="button"
                    className="btn-primary-sm"
                    onClick={() => onApproveWrite(briefing.sql)}
                  >
                    <Check size={13} />
                    <span>Approve &amp; Execute Write</span>
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => onOpenSqlInWorkbench(briefing.sql)}
                  >
                    <span>Review in SQL Workbench</span>
                  </button>
                </div>
                <button type="button" className="btn-danger-isolated" onClick={onDismissWrite}>
                  Discard
                </button>
              </div>
            </div>
          )}

          {!briefing.requiresApproval && briefing.rowcount !== undefined && columns.length === 0 && (
            <div className="success-card">
              Write executed safely — {briefing.rowcount} row(s) updated.
            </div>
          )}

          {!briefing.requiresApproval && columns.length > 0 && (
            <div className={`data-split ${canChart ? "" : "single"}`}>
              {canChart && (
                <section className="chart-panel" aria-label="Chart breakdown">
                  <div className="panel-subhead">
                    <span>Visual Breakdown ({columns[activeMetric]})</span>
                    {numericColIndices.length > 1 && (
                      <select
                        className="model-select"
                        aria-label="Chart metric"
                        value={activeMetric}
                        onChange={(e) => setMetricIdx(Number(e.target.value))}
                      >
                        {numericColIndices.map((idx) => (
                          <option key={idx} value={idx}>
                            {columns[idx]}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="chart-bars">
                    {(() => {
                      const slice = sortedRows.slice(0, 15);
                      const maxVal = Math.max(
                        ...slice.map((r) => Math.abs(Number(r[activeMetric]) || 0)),
                        1,
                      );
                      return slice.map((row, idx) => {
                        const val = Number(row[activeMetric]) || 0;
                        const pct = Math.max((Math.abs(val) / maxVal) * 100, 3);
                        const lbl =
                          labelColIdx >= 0 ? String(row[labelColIdx] ?? "NULL") : `Row ${idx + 1}`;
                        return (
                          <div key={idx} className="chart-row">
                            <span className="chart-label" title={lbl}>
                              {lbl}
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
                </section>
              )}

              <section aria-label="Query data table">
                <div className="panel-subhead" style={{ marginBottom: 10 }}>
                  <span>Supporting Data</span>
                </div>
                <div className="table-scroll" style={{ maxHeight: 380 }}>
                  <table>
                    <thead>
                      <tr>
                        {columns.map((col, idx) => {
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
              </section>
            </div>
          )}

          {briefing.followups.length > 0 && (
            <div style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
              <div className="panel-subhead" style={{ marginBottom: 10 }}>
                <span>Suggested Follow-ups</span>
              </div>
              <div className="chip-row">
                {briefing.followups.map((fq) => (
                  <button
                    key={fq}
                    type="button"
                    className="chip"
                    onClick={() => {
                      setShowSql(false);
                      setSortState({ col: -1, asc: true });
                      onAsk(fq);
                    }}
                  >
                    {fq}
                  </button>
                ))}
              </div>
            </div>
          )}
        </article>
      )}
    </div>
  );
}
