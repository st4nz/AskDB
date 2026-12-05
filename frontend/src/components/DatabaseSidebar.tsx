import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  Columns3,
  Eye,
  FilePlus2,
  Files,
  History,
  KeyRound,
  Link2,
  Network,
  Play,
  RefreshCw,
  Search,
  Settings,
  Table2,
  Upload,
  X,
} from "lucide-react";
import type { HistoryEntry, SchemaTable } from "../types";

type SidebarView = "explorer" | "search" | "history" | "import";

interface Props {
  tables: SchemaTable[];
  schemaError: string | null;
  schemaLoading: boolean;
  history: HistoryEntry[];
  sidebarOpen: boolean;
  settingsActive: boolean;
  diagramActive: boolean;
  onToggleSidebar: (open: boolean) => void;
  onRefreshSchema: () => void;
  onNewSqlTab: () => void;
  onOpenDiagram: () => void;
  onOpenSettings: () => void;
  onImportCsv: (tableName: string, csvText: string) => Promise<void>;
  onOpenTableTab: (table: SchemaTable) => void;
  onSelectTableSql: (table: SchemaTable) => void;
  onInsertIdentifier: (identifier: string) => void;
  onSampleColumn: (table: SchemaTable, columnName: string) => Promise<unknown[]>;
  onSelectHistory: (entry: HistoryEntry) => void;
  onDeleteHistoryEntry: (id: string) => void;
}

const VIEW_TITLES: Record<SidebarView, string> = {
  explorer: "EXPLORER",
  search: "SEARCH",
  history: "TIMELINE",
  import: "IMPORT CSV",
};

function shortType(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.startsWith("character varying")) return "varchar";
  if (lower.startsWith("timestamp")) return "ts";
  if (lower === "integer" || lower === "bigint") return "int";
  if (lower === "double precision") return "float";
  if (lower === "boolean") return "bool";
  return raw;
}

export function DatabaseSidebar({
  tables,
  schemaError,
  schemaLoading,
  history,
  sidebarOpen,
  settingsActive,
  diagramActive,
  onToggleSidebar,
  onOpenSettings,
  onRefreshSchema,
  onNewSqlTab,
  onOpenDiagram,
  onImportCsv,
  onOpenTableTab,
  onSelectTableSql,
  onInsertIdentifier,
  onSampleColumn,
  onSelectHistory,
  onDeleteHistoryEntry,
}: Props) {
  const [activeView, setActiveView] = useState<SidebarView>("explorer");
  const [schemaOpen, setSchemaOpen] = useState(true);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [csvTableName, setCsvTableName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const selectActivityView = (view: SidebarView) => {
    if (sidebarOpen && activeView === view) {
      onToggleSidebar(false);
      return;
    }
    setActiveView(view);
    onToggleSidebar(true);
  };

  const toggleTable = (fullName: string) => {
    setSelectedNode(fullName);
    setExpanded((prev) => ({ ...prev, [fullName]: !(prev[fullName] ?? true) }));
  };

  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    for (const t of tables) {
      next[t.fullName] = false;
    }
    setExpanded(next);
  };

  const filteredTables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tables;
    return tables
      .map((table) => {
        const tableMatches = table.fullName.toLowerCase().includes(q);
        const matchingCols = table.columns.filter((c) => c.name.toLowerCase().includes(q));
        if (tableMatches) return table;
        if (matchingCols.length > 0) return { ...table, columns: matchingCols };
        return null;
      })
      .filter((t): t is SchemaTable => t !== null);
  }, [searchQuery, tables]);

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
      setActiveView("explorer");
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const renderTableTree = (list: SchemaTable[], forceOpen = false) => (
    <div className="vsc-tree">
      {schemaLoading && (
        <div style={{ padding: "8px 12px" }}>
          <div className="skeleton-bar" style={{ width: "80%", marginBottom: 8 }} />
          <div className="skeleton-bar" style={{ width: "65%" }} />
        </div>
      )}

      {schemaError && <div className="msg-error" style={{ margin: "6px 8px" }}>{schemaError}</div>}

      {!schemaLoading && !schemaError && list.length === 0 && (
        <p className="text-muted-note" style={{ padding: "6px 12px" }}>
          {searchQuery.trim() ? "No matching tables or columns." : "No tables found."}
        </p>
      )}

      {list.map((table) => {
        const isOpen = forceOpen || (expanded[table.fullName] ?? true);
        const isSelected = selectedNode === table.fullName;
        return (
          <div key={table.fullName} className="vsc-tree-node">
            <div className={`vsc-row vsc-row-table ${isSelected ? "selected" : ""}`}>
              <button
                type="button"
                className="vsc-row-main"
                onClick={() => toggleTable(table.fullName)}
                aria-expanded={isOpen}
              >
                {isOpen ? (
                  <ChevronDown size={13} className="vsc-chevron" />
                ) : (
                  <ChevronRight size={13} className="vsc-chevron" />
                )}
                <Table2 size={13} className="vsc-icon-table" />
                <span className="vsc-name">{table.fullName}</span>
              </button>
              <span className="vsc-row-actions">
                <button
                  type="button"
                  className="vsc-inline-btn"
                  title={`Open table rows: ${table.fullName}`}
                  aria-label={`View table rows: ${table.fullName}`}
                  onClick={() => onOpenTableTab(table)}
                >
                  <Table2 size={12} />
                </button>
                <button
                  type="button"
                  className="vsc-inline-btn"
                  title={`Run SELECT preview: ${table.fullName}`}
                  aria-label={`Preview in SQL editor: ${table.fullName}`}
                  onClick={() => onSelectTableSql(table)}
                >
                  <Play size={11} />
                </button>
              </span>
              <span className="vsc-status-tag" aria-hidden="true">
                {table.columns.length}
              </span>
            </div>

            {isOpen && (
              <div className="vsc-children">
                {table.columns.map((col) => {
                  const sampleKey = `${table.fullName}.${col.name}`;
                  const colSelected = selectedNode === sampleKey;
                  const roleTag = col.isPk ? "PK" : col.fkTarget ? "FK" : shortType(col.dataType);
                  return (
                    <div key={col.name}>
                      <div className={`vsc-row vsc-row-col ${colSelected ? "selected" : ""}`}>
                        <button
                          type="button"
                          className="vsc-row-main"
                          onClick={() => {
                            setSelectedNode(sampleKey);
                            onInsertIdentifier(col.name);
                          }}
                          title={`Insert ${col.name} (${col.dataType})`}
                        >
                          {col.isPk ? (
                            <KeyRound size={12} className="vsc-icon-pk" />
                          ) : col.fkTarget ? (
                            <Link2 size={12} className="vsc-icon-fk" />
                          ) : (
                            <Columns3 size={12} className="vsc-icon-col" />
                          )}
                          <span className="vsc-name">{col.name}</span>
                        </button>
                        <span className="vsc-row-actions">
                          <button
                            type="button"
                            className="vsc-inline-btn"
                            title={`Sample distinct values for ${col.name}`}
                            aria-label={`Sample values for ${col.name}`}
                            onClick={() => handleSample(table, col.name)}
                          >
                            <Eye size={11} />
                          </button>
                        </span>
                        <span
                          className={`vsc-col-badge ${col.isPk ? "pk" : col.fkTarget ? "fk" : ""}`}
                          title={col.fkTarget ? `-> ${col.fkTarget}` : col.dataType}
                        >
                          {roleTag}
                        </span>
                      </div>
                      {samples[sampleKey] && (
                        <div className="sample-drawer vsc-sample-drawer">{samples[sampleKey]}</div>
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
  );

  const renderHistoryRows = (entries: HistoryEntry[]) =>
    entries.length === 0 ? (
      <p className="text-muted-note" style={{ padding: "8px 12px" }}>
        Run SQL or ask the agent to record timeline entries.
      </p>
    ) : (
      <div className="vsc-tree">
        {entries.map((entry) => (
          <div key={entry.id} className="vsc-history-item">
            <button
              type="button"
              className="vsc-history-row"
              onClick={() => onSelectHistory(entry)}
            >
              <div className="vsc-history-label">{entry.label}</div>
              <div className="vsc-history-meta">
                {entry.rowCount} rows{entry.latencyMs !== undefined ? ` · ${entry.latencyMs} ms` : ""}
              </div>
            </button>
            <button
              type="button"
              className="vsc-inline-btn vsc-history-remove"
              onClick={() => onDeleteHistoryEntry(entry.id)}
              data-tooltip="Remove entry"
              data-tooltip-pos="bottom-end"
              aria-label={`Remove ${entry.label}`}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>
    );

  return (
    <aside
      className={`pane-left vsc-sidebar ${sidebarOpen ? "" : "vsc-sidebar-collapsed"}`}
      aria-label="Database explorer and history"
    >
      <nav className="vsc-activity-bar" aria-label="Activity bar">
        <div className="vsc-activity-group">
          <button
            type="button"
            className={`vsc-activity-btn ${sidebarOpen && activeView === "explorer" ? "active" : ""}`}
            aria-label="Explorer"
            aria-pressed={sidebarOpen && activeView === "explorer"}
            data-tooltip={
              sidebarOpen && activeView === "explorer"
                ? "Explorer — Click to hide sidebar"
                : "Explorer — Browse tables & columns"
            }
            data-tooltip-pos="right"
            onClick={() => selectActivityView("explorer")}
          >
            <Files size={19} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className={`vsc-activity-btn ${sidebarOpen && activeView === "search" ? "active" : ""}`}
            aria-label="Search Schema"
            aria-pressed={sidebarOpen && activeView === "search"}
            data-tooltip="Search — Filter tables & columns"
            data-tooltip-pos="right"
            onClick={() => selectActivityView("search")}
          >
            <Search size={19} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className={`vsc-activity-btn ${sidebarOpen && activeView === "history" ? "active" : ""}`}
            aria-label="Query Timeline"
            aria-pressed={sidebarOpen && activeView === "history"}
            data-tooltip="Timeline — Re-run recent queries"
            data-tooltip-pos="right"
            onClick={() => selectActivityView("history")}
          >
            <History size={19} strokeWidth={1.6} />
            {history.length > 0 && (
              <span className="vsc-activity-badge">{history.length > 99 ? "99+" : history.length}</span>
            )}
          </button>

          <div className="vsc-activity-divider" aria-hidden="true" />

          <button
            type="button"
            className={`vsc-activity-btn vsc-activity-secondary ${diagramActive ? "active" : ""}`}
            aria-label="ER Diagram"
            data-tooltip="ER Diagram — Visualize table foreign keys"
            data-tooltip-pos="right"
            onClick={onOpenDiagram}
          >
            <Network size={19} strokeWidth={1.6} />
          </button>
          <button
            type="button"
            className={`vsc-activity-btn vsc-activity-secondary ${sidebarOpen && activeView === "import" ? "active" : ""}`}
            aria-label="Import CSV"
            aria-pressed={sidebarOpen && activeView === "import"}
            data-tooltip="Import CSV — Create Postgres table from CSV"
            data-tooltip-pos="right"
            onClick={() => selectActivityView("import")}
          >
            <Upload size={19} strokeWidth={1.6} />
          </button>
        </div>

        <div className="vsc-activity-group">
          <button
            type="button"
            className={`vsc-activity-btn ${settingsActive ? "active" : ""}`}
            aria-label="Settings"
            data-tooltip="Settings — Models, DB & Font Size"
            data-tooltip-pos="right"
            onClick={onOpenSettings}
          >
            <Settings size={19} strokeWidth={1.6} />
          </button>
        </div>
      </nav>

      {sidebarOpen && <div className="vsc-side-panel">
        <div className="vsc-panel-header">
          <span className="vsc-panel-title">{VIEW_TITLES[activeView]}</span>
        </div>

        {activeView === "explorer" && (
          <>
            <div className="vsc-section">
              <div className="vsc-section-head">
                <button
                  type="button"
                  className="vsc-section-toggle"
                  aria-expanded={schemaOpen}
                  onClick={() => setSchemaOpen((v) => !v)}
                >
                  {schemaOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span>POSTGRES-SCHEMA</span>
                </button>
                <div className="vsc-section-actions">
                  <button
                    type="button"
                    className="vsc-inline-btn"
                    onClick={onNewSqlTab}
                    data-tooltip="New SQL Tab"
                    data-tooltip-pos="bottom"
                    aria-label="New SQL File"
                  >
                    <FilePlus2 size={13} />
                  </button>
                  <button
                    type="button"
                    className="vsc-inline-btn"
                    onClick={onRefreshSchema}
                    data-tooltip="Refresh Schema"
                    data-tooltip-pos="bottom"
                    aria-label="Refresh Schema"
                  >
                    <RefreshCw size={13} />
                  </button>
                  <button
                    type="button"
                    className="vsc-inline-btn"
                    onClick={collapseAll}
                    data-tooltip="Collapse All"
                    data-tooltip-pos="bottom-end"
                    aria-label="Collapse Tables"
                  >
                    <ChevronsDownUp size={13} />
                  </button>
                </div>
              </div>
            </div>

            <div className="vsc-scroll">
              {schemaOpen && renderTableTree(tables)}
            </div>

            <div className="vsc-bottom-accordions">
              <div className="vsc-section vsc-section-bordered">
                <div className="vsc-section-head">
                  <button
                    type="button"
                    className="vsc-section-toggle"
                    aria-expanded={timelineOpen}
                    onClick={() => setTimelineOpen((v) => !v)}
                  >
                    {timelineOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>TIMELINE ({history.length})</span>
                  </button>
                </div>
                {timelineOpen && (
                  <div className="vsc-accordion-body">
                    {renderHistoryRows(history.slice(0, 6))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {activeView === "search" && (
          <>
            <div className="vsc-search-box">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter tables & columns..."
                aria-label="Filter tables and columns"
                autoFocus
              />
            </div>
            <div className="vsc-scroll">
              {renderTableTree(filteredTables, Boolean(searchQuery.trim()))}
            </div>
          </>
        )}

        {activeView === "history" && (
          <div className="vsc-scroll">{renderHistoryRows(history)}</div>
        )}

        {activeView === "import" && (
          <div className="vsc-scroll" style={{ padding: "10px" }}>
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
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setActiveView("explorer")}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}
      </div>}
    </aside>
  );
}
