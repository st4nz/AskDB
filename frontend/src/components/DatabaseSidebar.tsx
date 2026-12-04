import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  History,
  Network,
  Play,
  RefreshCw,
  Settings,
  Table2,
  Trash2,
  Upload,
} from "lucide-react";
import type { HistoryEntry, SchemaTable } from "../types";

interface Props {
  tables: SchemaTable[];
  schemaError: string | null;
  schemaLoading: boolean;
  history: HistoryEntry[];
  settingsActive: boolean;
  onRefreshSchema: () => void;
  onOpenDiagram: () => void;
  onOpenSettings: () => void;
  onImportCsv: (tableName: string, csvText: string) => Promise<void>;
  onOpenTableTab: (table: SchemaTable) => void;
  onSelectTableSql: (table: SchemaTable) => void;
  onInsertIdentifier: (identifier: string) => void;
  onSampleColumn: (table: SchemaTable, columnName: string) => Promise<unknown[]>;
  onSelectHistory: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
}

export function DatabaseSidebar({
  tables,
  schemaError,
  schemaLoading,
  history,
  settingsActive,
  onOpenSettings,
  onRefreshSchema,
  onOpenDiagram,
  onImportCsv,
  onOpenTableTab,
  onSelectTableSql,
  onInsertIdentifier,
  onSampleColumn,
  onSelectHistory,
  onClearHistory,
}: Props) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [showImport, setShowImport] = useState(false);
  const [csvTableName, setCsvTableName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const toggleTable = (fullName: string) => {
    setExpanded((prev) => ({ ...prev, [fullName]: !(prev[fullName] ?? true) }));
  };

  const handleSample = async (table: SchemaTable, columnName: string) => {
    const key = `${table.fullName}.${columnName}`;
    setSamples((prev) => ({ ...prev, [key]: "Loading..." }));
    try {
      const vals = await onSampleColumn(table, columnName);
      setSamples((prev) => ({
        ...prev,
        [key]: vals.length ? vals.map((v) => JSON.stringify(v)).join(", ") : "(empty)",
      }));
    } catch (err) {
      setSamples((prev) => ({
        ...prev,
        [key]: err instanceof Error ? err.message : "Failed to sample",
      }));
    }
  };

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    const derived = file.name
      .replace(/\.csv$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!csvTableName.trim()) {
      setCsvTableName(derived || "imported_data");
    }
    setCsvText(await file.text());
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvTableName.trim() || !csvText.trim()) return;
    setImporting(true);
    setImportError(null);
    try {
      await onImportCsv(csvTableName.trim(), csvText);
      setCsvTableName("");
      setCsvText("");
      setShowImport(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <aside className="pane-left" aria-label="Database explorer and history">
      <div className="pane-head">
        <h2>EXPLORER</h2>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenDiagram}
            title="Open ER Diagram"
            aria-label="Open ER Diagram"
          >
            <Network size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowImport((v) => !v)}
            title="Import CSV"
            aria-label="Import CSV"
          >
            <Upload size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onRefreshSchema}
            title="Reload schema"
            aria-label="Reload schema"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="pane-scroll">
        {showImport && (
          <form className="csv-import-card" onSubmit={handleImportSubmit}>
            <div className="tree-label" style={{ padding: 0, marginBottom: 8 }}>
              <span>IMPORT CSV TO POSTGRES</span>
            </div>
            <label className="field">
              <span>CSV File</span>
              <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} required />
            </label>
            <label className="field" style={{ marginTop: 8 }}>
              <span>Target Table Name</span>
              <input
                type="text"
                value={csvTableName}
                onChange={(e) => setCsvTableName(e.target.value)}
                placeholder="e.g. sales_2026"
                required
              />
            </label>
            {importError && (
              <div className="msg-error" style={{ marginTop: 8 }}>
                {importError}
              </div>
            )}
            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <button
                type="submit"
                className="btn-run"
                disabled={importing || !csvText || !csvTableName.trim()}
              >
                <span>{importing ? "Importing..." : "Import"}</span>
              </button>
              <button type="button" className="btn-outline" onClick={() => setShowImport(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="tree-group">
          <div className="tree-label">
            <span>TABLES ({tables.length})</span>
          </div>

          {schemaLoading && (
            <div style={{ padding: "6px" }}>
              <div className="skeleton-bar" style={{ width: "80%", marginBottom: 8 }} />
              <div className="skeleton-bar" style={{ width: "65%" }} />
            </div>
          )}

          {schemaError && <div className="msg-error">{schemaError}</div>}

          {!schemaLoading && !schemaError && tables.length === 0 && (
            <p className="text-muted-note">No tables found.</p>
          )}

          {tables.map((table) => {
            const isOpen = expanded[table.fullName] ?? true;
            return (
              <div key={table.fullName} className="table-node">
                <div className="table-row">
                  <button
                    type="button"
                    className="table-toggle"
                    onClick={() => toggleTable(table.fullName)}
                    aria-expanded={isOpen}
                  >
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Table2 size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                    <span>{table.fullName}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={`View table rows: ${table.fullName}`}
                    aria-label={`View table rows: ${table.fullName}`}
                    onClick={() => onOpenTableTab(table)}
                  >
                    <Table2 size={12} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={`Preview in SQL editor: ${table.fullName}`}
                    aria-label={`Preview in SQL editor: ${table.fullName}`}
                    onClick={() => onSelectTableSql(table)}
                  >
                    <Play size={12} />
                  </button>
                </div>

                {isOpen && (
                  <div className="col-list">
                    {table.columns.map((col) => {
                      const sampleKey = `${table.fullName}.${col.name}`;
                      return (
                        <div key={col.name}>
                          <div className="col-row">
                            <button
                              type="button"
                              className="col-name"
                              onClick={() => onInsertIdentifier(col.name)}
                              title={`Insert ${col.name}`}
                            >
                              {col.name}
                            </button>
                            <span className="col-meta">
                              {col.isPk && <span className="badge-pk">PK</span>}
                              {col.fkTarget && (
                                <span className="badge-fk" title={`-> ${col.fkTarget}`}>
                                  FK
                                </span>
                              )}
                              <span>{col.dataType}</span>
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ padding: "2px" }}
                                title={`Sample values for ${col.name}`}
                                aria-label={`Sample values for ${col.name}`}
                                onClick={() => handleSample(table, col.name)}
                              >
                                <Eye size={11} />
                              </button>
                            </span>
                          </div>
                          {samples[sampleKey] && (
                            <div className="sample-drawer">{samples[sampleKey]}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="tree-group">
          <div className="tree-label">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <History size={12} /> HISTORY ({history.length})
            </span>
            {history.length > 0 && (
              <button
                type="button"
                className="icon-btn"
                onClick={onClearHistory}
                title="Clear history"
                aria-label="Clear history"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <p className="text-muted-note">Run SQL or ask the agent to save history.</p>
          ) : (
            history.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="table-row history-btn"
                onClick={() => onSelectHistory(entry)}
              >
                <div style={{ minWidth: 0, width: "100%" }}>
                  <div className="history-label">{entry.label}</div>
                  <div className="text-meta-mono">
                    {entry.rowCount} rows{entry.latencyMs !== undefined ? ` · ${entry.latencyMs} ms` : ""}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="pane-foot">
        <button
          type="button"
          className="sidebar-action"
          aria-pressed={settingsActive}
          onClick={onOpenSettings}
        >
          <Settings size={13} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  );
}
