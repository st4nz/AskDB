import { useMemo, useState } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { keymap } from "@codemirror/view";
import { ArrowLeft, Check, Copy, Download, Play, Plus, ShieldAlert, X } from "lucide-react";
import { downloadCsv, getNumericColumnIndices, sortRows } from "../tableUtils";
import type { QueryResult, SqlTab } from "../types";

interface Props {
  tabs: SqlTab[];
  activeTabId: string;
  result: QueryResult | null;
  loading: boolean;
  error: string | null;
  pendingWriteSql: string | null;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  onChangeSql: (sqlText: string) => void;
  onRunSql: (sqlText: string) => void;
  onApproveWrite: (sqlText: string) => void;
  onCancelWrite: () => void;
  onBackToBriefings: () => void;
}

export function SqlWorkspace({
  tabs,
  activeTabId,
  result,
  loading,
  error,
  pendingWriteSql,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onChangeSql,
  onRunSql,
  onApproveWrite,
  onCancelWrite,
  onBackToBriefings,
}: Props) {
  const [sortState, setSortState] = useState<{ col: number; asc: boolean }>({ col: -1, asc: true });
  const [copied, setCopied] = useState(false);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const activeSql = activeTab?.sql ?? "";

  const runKeymap = useMemo(
    () =>
      keymap.of([
        {
          key: "Mod-Enter",
          run: () => {
            if (activeSql.trim()) onRunSql(activeSql);
            return true;
          },
        },
      ]),
    [activeSql, onRunSql],
  );

  const numericIndices = useMemo(
    () => (result ? getNumericColumnIndices(result.columns, result.rows) : []),
    [result],
  );
  const sortedRows = useMemo(
    () => (result ? sortRows(result.rows, sortState) : []),
    [result, sortState],
  );

  const handleCopy = async () => {
    if (!activeSql) return;
    try {
      await navigator.clipboard.writeText(activeSql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="desk-container">
      <div className="subview-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="btn-outline" onClick={onBackToBriefings}>
            <ArrowLeft size={14} />
            <span>Back to Briefings</span>
          </button>
          <h2 className="subview-title">SQL Workbench</h2>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button type="button" className="btn-outline" onClick={handleCopy}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Copied" : "Copy SQL"}</span>
          </button>
          <button
            type="button"
            className="btn-primary-sm"
            disabled={loading || !activeSql.trim()}
            onClick={() => onRunSql(activeSql)}
          >
            <Play size={13} />
            <span>{loading ? "Running..." : "Run SQL (⌘Enter)"}</span>
          </button>
        </div>
      </div>

      <section className="surface-card" style={{ padding: 14 }}>
        <div className="chip-row" style={{ marginBottom: 10 }}>
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className="btn-outline"
              style={{
                borderColor: tab.id === activeTab.id ? "var(--accent)" : undefined,
                background: tab.id === activeTab.id ? "var(--accent-tint)" : undefined,
              }}
              onClick={() => onSelectTab(tab.id)}
            >
              <span style={{ fontFamily: "var(--mono)" }}>{tab.title}</span>
              {tabs.length > 1 && (
                <button
                  type="button"
                  style={{ border: 0, background: "transparent", padding: 0, cursor: "pointer" }}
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
          <button type="button" className="btn-outline" onClick={onAddTab}>
            <Plus size={13} />
            <span>New Query</span>
          </button>
        </div>

        <div className="sql-editor-box">
          <CodeMirror
            value={activeSql}
            height="210px"
            extensions={[sql({ dialect: PostgreSQL }), runKeymap]}
            onChange={(val) => onChangeSql(val)}
          />
        </div>
      </section>

      {pendingWriteSql && (
        <section className="write-approval-card">
          <div className="write-approval-head">
            <ShieldAlert size={16} />
            <span>Write approval required — review before executing against Postgres</span>
          </div>
          <pre className="code-block">{pendingWriteSql}</pre>
          <div className="write-approval-actions">
            <button
              type="button"
              className="btn-primary-sm"
              disabled={loading}
              onClick={() => onApproveWrite(pendingWriteSql)}
            >
              <Check size={13} />
              <span>Approve &amp; Execute Write</span>
            </button>
            <button type="button" className="btn-danger-isolated" onClick={onCancelWrite}>
              Discard
            </button>
          </div>
        </section>
      )}

      {error && <div className="error-card">{error}</div>}

      {result && result.columns.length === 0 && result.rowcount !== undefined && (
        <div className="success-card">
          Statement executed — {result.rowcount} row(s) affected.
        </div>
      )}

      {result && result.columns.length > 0 && (
        <section className="surface-card">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 12,
            }}
          >
            <span className="panel-subhead">
              Query Output ({result.rows.length} rows
              {result.latency_ms !== undefined ? ` · ${result.latency_ms} ms` : ""})
            </span>
            <button
              type="button"
              className="btn-outline"
              onClick={() => downloadCsv("sql-results.csv", result.columns, sortedRows)}
            >
              <Download size={13} />
              <span>Export CSV</span>
            </button>
          </div>
          <div className="table-scroll" style={{ maxHeight: 360 }}>
            <table>
              <thead>
                <tr>
                  {result.columns.map((col, idx) => {
                    const isNum = numericIndices.includes(idx);
                    const arrow = sortState.col === idx ? (sortState.asc ? " ▲" : " ▼") : "";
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
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className={numericIndices.includes(cIdx) ? "num" : undefined}>
                        {cell === null ? <span className="null-val">NULL</span> : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
