import { useCallback, useEffect, useState } from "react";
import { Database, Network, PanelLeft, PanelRight, Settings } from "lucide-react";
import { askAgent, executeWriteSql, fetchSchema, importCsvTable, runReadonlySql, sampleColumn } from "./api";
import { AgentPanel } from "./components/AgentPanel";
import { DatabaseSidebar } from "./components/DatabaseSidebar";
import { SqlWorkspace } from "./components/SqlWorkspace";
import { parseSchemaText } from "./schemaParser";
import type {
  ChatMessage,
  DbProfile,
  HistoryEntry,
  ModelProfile,
  QueryResult,
  SchemaTable,
  WorkspaceTab,
} from "./types";

const HISTORY_KEY = "text2sql_ide_history_v1";
const MODELS_KEY = "text2sql_models_v1";
const ACTIVE_MODEL_KEY = "text2sql_active_model_v1";
const DBS_KEY = "text2sql_dbs_v1";
const ACTIVE_DB_KEY = "text2sql_active_db_v1";

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const [tables, setTables] = useState<SchemaTable[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<WorkspaceTab[]>([
    { id: "tab-1", kind: "sql", title: "query-1.sql", sql: "SELECT * FROM public.users LIMIT 25" },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-1");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [pendingWriteSql, setPendingWriteSql] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [agentLoading, setAgentLoading] = useState(false);
  const [allowWriteProposal, setAllowWriteProposal] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadJson(HISTORY_KEY, []));

  const [profiles, setProfiles] = useState<ModelProfile[]>(() => loadJson(MODELS_KEY, []));
  const [activeProfileId, setActiveProfileId] = useState<string>(
    () => localStorage.getItem(ACTIVE_MODEL_KEY) || "",
  );
  const [dbProfiles, setDbProfiles] = useState<DbProfile[]>(() => loadJson(DBS_KEY, []));
  const [activeDbId, setActiveDbId] = useState<string>(
    () => localStorage.getItem(ACTIVE_DB_KEY) || "",
  );

  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);
  const [leftWidth, setLeftWidth] = useState(260);
  const [rightWidth, setRightWidth] = useState(350);
  const [editorHeightPct, setEditorHeightPct] = useState(44);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? null;
  const activeDb = dbProfiles.find((d) => d.id === activeDbId) ?? null;
  const activeDbUrl = activeDb?.databaseUrl ?? null;

  const loadSchema = useCallback(async () => {
    setSchemaLoading(true);
    setSchemaError(null);
    try {
      const raw = await fetchSchema(activeDbUrl);
      setTables(parseSchemaText(raw));
    } catch (err) {
      setSchemaError(err instanceof Error ? err.message : String(err));
    } finally {
      setSchemaLoading(false);
    }
  }, [activeDbUrl]);

  useEffect(() => {
    loadSchema();
  }, [loadSchema]);

  const pushHistory = useCallback((entry: HistoryEntry) => {
    setHistory((prev) => {
      const next = [entry, ...prev.filter((h) => h.sql !== entry.sql || h.label !== entry.label)].slice(0, 20);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const updateActiveSql = useCallback(
    (newSql: string) => {
      setTabs((prev) => {
        const active = prev.find((t) => t.id === activeTabId);
        if (active?.kind === "sql") {
          return prev.map((t) => (t.id === activeTabId ? { ...t, sql: newSql } : t));
        }
        const firstSql = prev.find((t) => t.kind === "sql");
        if (firstSql) {
          setActiveTabId(firstSql.id);
          return prev.map((t) => (t.id === firstSql.id ? { ...t, sql: newSql } : t));
        }
        const newTab: WorkspaceTab = {
          id: `tab-${Date.now()}`,
          kind: "sql",
          title: `query-${prev.length + 1}.sql`,
          sql: newSql,
        };
        setActiveTabId(newTab.id);
        return [...prev, newTab];
      });
    },
    [activeTabId],
  );

  const openTableTab = useCallback(
    (table: SchemaTable) => {
      const existing = tabs.find((t) => t.kind === "table" && t.table.fullName === table.fullName);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
      const id = `tbl-${table.fullName}`;
      setTabs((prev) => [...prev, { id, kind: "table", title: table.fullName, table }]);
      setActiveTabId(id);
    },
    [tabs],
  );

  const openTableInSql = useCallback((table: SchemaTable) => {
    const sqlText = `SELECT * FROM ${table.fullName} LIMIT 50`;
    const newTab: WorkspaceTab = {
      id: `tab-${Date.now()}`,
      kind: "sql",
      title: `${table.name}.sql`,
      sql: sqlText,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  }, []);

  const handleRunSql = useCallback(
    async (sqlText: string) => {
      setSqlLoading(true);
      setSqlError(null);
      setPendingWriteSql(null);
      try {
        const res = await runReadonlySql(sqlText, 200, activeDbUrl);
        setResult(res);
        pushHistory({
          id: String(Date.now()),
          label: sqlText.replace(/\s+/g, " ").trim(),
          sql: res.sql,
          rowCount: res.rows.length,
          latencyMs: res.latency_ms,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/^(insert|update|delete)\b/i.test(sqlText.trim()) && /read-only/i.test(msg)) {
          setPendingWriteSql(sqlText.trim());
        } else {
          setSqlError(msg);
        }
      } finally {
        setSqlLoading(false);
      }
    },
    [activeDbUrl, pushHistory],
  );

  const handleApproveWrite = useCallback(
    async (sqlText: string) => {
      setSqlLoading(true);
      setSqlError(null);
      try {
        const res = await executeWriteSql(sqlText, activeDbUrl);
        setPendingWriteSql(null);
        setResult(res);
        pushHistory({
          id: String(Date.now()),
          label: `[WRITE] ${sqlText.replace(/\s+/g, " ").trim()}`,
          sql: res.sql,
          rowCount: res.rowcount ?? res.rows.length,
          latencyMs: res.latency_ms,
        });
      } catch (err) {
        setSqlError(err instanceof Error ? err.message : String(err));
      } finally {
        setSqlLoading(false);
      }
    },
    [activeDbUrl, pushHistory],
  );

  const handleSaveProfile = useCallback((profile: ModelProfile) => {
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      const next = exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [...prev, profile];
      localStorage.setItem(MODELS_KEY, JSON.stringify(next));
      return next;
    });
    setActiveProfileId(profile.id);
    localStorage.setItem(ACTIVE_MODEL_KEY, profile.id);
  }, []);

  const handleDeleteProfile = useCallback(
    (id: string) => {
      setProfiles((prev) => {
        const next = prev.filter((p) => p.id !== id);
        localStorage.setItem(MODELS_KEY, JSON.stringify(next));
        return next;
      });
      if (activeProfileId === id) {
        setActiveProfileId("");
        localStorage.setItem(ACTIVE_MODEL_KEY, "");
      }
    },
    [activeProfileId],
  );

  const handleSelectProfile = useCallback((id: string) => {
    setActiveProfileId(id);
    localStorage.setItem(ACTIVE_MODEL_KEY, id);
  }, []);

  const handleSaveDbProfile = useCallback((profile: DbProfile) => {
    setDbProfiles((prev) => {
      const next = [...prev, profile];
      localStorage.setItem(DBS_KEY, JSON.stringify(next));
      return next;
    });
    setActiveDbId(profile.id);
    localStorage.setItem(ACTIVE_DB_KEY, profile.id);
  }, []);

  const handleDeleteDbProfile = useCallback(
    (id: string) => {
      setDbProfiles((prev) => {
        const next = prev.filter((d) => d.id !== id);
        localStorage.setItem(DBS_KEY, JSON.stringify(next));
        return next;
      });
      if (activeDbId === id) {
        setActiveDbId("");
        localStorage.setItem(ACTIVE_DB_KEY, "");
      }
    },
    [activeDbId],
  );

  const handleSelectDbProfile = useCallback((id: string) => {
    setActiveDbId(id);
    localStorage.setItem(ACTIVE_DB_KEY, id);
  }, []);

  const openSettingsTab = useCallback(() => {
    const existing = tabs.find((t) => t.kind === "settings");
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const id = "tab-settings";
    setTabs((prev) => [...prev, { id, kind: "settings", title: "Settings" }]);
    setActiveTabId(id);
  }, [tabs]);

  const openDiagramTab = useCallback(() => {
    const existing = tabs.find((t) => t.kind === "diagram");
    if (existing) {
      setActiveTabId(existing.id);
      return;
    }
    const id = "tab-diagram";
    setTabs((prev) => [...prev, { id, kind: "diagram", title: "ER Diagram" }]);
    setActiveTabId(id);
  }, [tabs]);

  const handleImportCsv = useCallback(
    async (tableName: string, csvText: string) => {
      const imported = await importCsvTable(tableName, csvText, "public", activeDbUrl);
      const raw = await fetchSchema(activeDbUrl);
      const parsed = parseSchemaText(raw);
      setTables(parsed);
      const found = parsed.find((t) => t.fullName === imported.table);
      if (found) {
        const id = `tbl-${found.fullName}`;
        setTabs((prev) => {
          if (prev.some((t) => t.id === id)) return prev;
          return [...prev, { id, kind: "table", title: found.fullName, table: found }];
        });
        setActiveTabId(id);
      }
    },
    [activeDbUrl],
  );

  const handleAskAgent = useCallback(
    async (question: string) => {
      const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", text: question };
      setMessages((prev) => [...prev, userMsg]);
      setAgentLoading(true);
      setSqlError(null);
      try {
        const res = await askAgent(question, activeProfile, activeDbUrl, allowWriteProposal);
        updateActiveSql(res.sql);
        if (res.requires_approval) {
          setPendingWriteSql(res.sql);
        } else {
          setPendingWriteSql(null);
          setResult(res);
          pushHistory({
            id: `h-${Date.now()}`,
            label: question,
            sql: res.sql,
            rowCount: res.rows.length,
            latencyMs: res.telemetry?.latency_ms,
          });
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: res.answer || `Returned ${res.rows.length} row(s).`,
            sql: res.sql,
            requiresApproval: res.requires_approval,
            followups: res.followups,
            telemetry: res.telemetry,
            rowCount: res.rows.length,
          },
        ]);
      } catch (err) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: "error",
            text: err instanceof Error ? err.message : String(err),
          },
        ]);
      } finally {
        setAgentLoading(false);
      }
    },
    [activeDbUrl, activeProfile, allowWriteProposal, pushHistory, updateActiveSql],
  );

  const startDrag = (mode: "left" | "right" | "horiz") => {
    const onMove = (ev: MouseEvent) => {
      if (mode === "left") {
        setLeftWidth(Math.min(400, Math.max(210, ev.clientX)));
      } else if (mode === "right") {
        setRightWidth(Math.min(520, Math.max(280, window.innerWidth - ev.clientX)));
      } else {
        const workbenchTop = 48;
        const workbenchHeight = window.innerHeight - 48 - 28;
        const pct = ((ev.clientY - workbenchTop) / Math.max(workbenchHeight, 200)) * 100;
        setEditorHeightPct(Math.min(72, Math.max(22, pct)));
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const statusState = agentLoading || sqlLoading ? "busy" : schemaError || sqlError ? "err" : "ok";
  const statusLabel = agentLoading
    ? "Agent working..."
    : sqlLoading
      ? "Executing SQL..."
      : schemaError
        ? "DB Error"
        : "Postgres Ready";

  return (
    <div className="ide-root">
      <header className="ide-titlebar">
        <div className="ide-brand">
          <Database size={18} />
          <h1>Text-to-SQL Agent</h1>
        </div>
        <div className="ide-title-actions">
          <button
            type="button"
            className="pane-toggle"
            aria-pressed={showLeft}
            onClick={() => setShowLeft((v) => !v)}
          >
            <PanelLeft size={14} />
            <span>Explorer</span>
          </button>
          <button
            type="button"
            className="pane-toggle"
            aria-pressed={showRight}
            onClick={() => setShowRight((v) => !v)}
          >
            <PanelRight size={14} />
            <span>AI Agent</span>
          </button>
          <button
            type="button"
            className="pane-toggle"
            aria-pressed={tabs.some((t) => t.kind === "diagram" && t.id === activeTabId)}
            onClick={openDiagramTab}
          >
            <Network size={14} />
            <span>ER Diagram</span>
          </button>
          <button
            type="button"
            className="pane-toggle"
            aria-pressed={tabs.some((t) => t.kind === "settings" && t.id === activeTabId)}
            onClick={openSettingsTab}
          >
            <Settings size={14} />
            <span>Settings</span>
          </button>
          <span className="status-pill" data-state={statusState}>
            <span className="status-dot" aria-hidden="true" />
            <span>{statusLabel}</span>
          </span>
        </div>
      </header>

      <div className="ide-workbench">
        {showLeft && (
          <>
            <div style={{ width: leftWidth, display: "flex" }}>
              <DatabaseSidebar
                tables={tables}
                schemaError={schemaError}
                schemaLoading={schemaLoading}
                history={history}
                onRefreshSchema={loadSchema}
                onOpenDiagram={openDiagramTab}
                onImportCsv={handleImportCsv}
                onOpenTableTab={openTableTab}
                onSelectTableSql={(table) => {
                  const previewSql = `SELECT * FROM ${table.fullName} LIMIT 50`;
                  updateActiveSql(previewSql);
                  handleRunSql(previewSql);
                }}
                onInsertIdentifier={(ident) => {
                  const active = tabs.find((t) => t.id === activeTabId);
                  const current = active?.kind === "sql" ? active.sql : "";
                  const sep = current && !current.endsWith(" ") && !current.endsWith("\n") ? " " : "";
                  updateActiveSql(current + sep + ident);
                }}
                onSampleColumn={async (table, col) => {
                  const res = await sampleColumn(table.fullName, col, table.schema, 5, activeDbUrl);
                  return res.samples;
                }}
                onSelectHistory={(entry) => {
                  updateActiveSql(entry.sql);
                  handleRunSql(entry.sql);
                }}
                onClearHistory={() => {
                  localStorage.removeItem(HISTORY_KEY);
                  setHistory([]);
                }}
              />
            </div>
            <div className="resizer-v" onMouseDown={() => startDrag("left")} role="separator" />
          </>
        )}

        <SqlWorkspace
          tabs={tabs}
          activeTabId={activeTabId}
          tables={tables}
          result={result}
          loading={sqlLoading}
          error={sqlError}
          pendingWriteSql={pendingWriteSql}
          editorHeightPct={editorHeightPct}
          profiles={profiles}
          activeProfileId={activeProfileId}
          dbProfiles={dbProfiles}
          activeDbId={activeDbId}
          activeDbUrl={activeDbUrl}
          onResizeStart={() => startDrag("horiz")}
          onSelectTab={setActiveTabId}
          onAddTab={() => {
            const idx = tabs.filter((t) => t.kind === "sql").length + 1;
            const id = `tab-${Date.now()}`;
            setTabs((prev) => [...prev, { id, kind: "sql", title: `query-${idx}.sql`, sql: "" }]);
            setActiveTabId(id);
          }}
          onCloseTab={(id) => {
            setTabs((prev) => {
              const filtered = prev.filter((t) => t.id !== id);
              if (id === activeTabId && filtered.length > 0) {
                setActiveTabId(filtered[0].id);
              }
              return filtered;
            });
          }}
          onChangeSql={updateActiveSql}
          onRunSql={handleRunSql}
          onApproveWrite={handleApproveWrite}
          onCancelWrite={() => setPendingWriteSql(null)}
          onOpenTableTab={openTableTab}
          onOpenTableInSql={openTableInSql}
          onSaveProfile={handleSaveProfile}
          onDeleteProfile={handleDeleteProfile}
          onSelectProfile={handleSelectProfile}
          onSaveDbProfile={handleSaveDbProfile}
          onDeleteDbProfile={handleDeleteDbProfile}
          onSelectDbProfile={handleSelectDbProfile}
        />

        {showRight && (
          <>
            <div className="resizer-v" onMouseDown={() => startDrag("right")} role="separator" />
            <div style={{ width: rightWidth, display: "flex" }}>
              <AgentPanel
                messages={messages}
                loading={agentLoading}
                profiles={profiles}
                activeProfileId={activeProfileId}
                allowWriteProposal={allowWriteProposal}
                onToggleWriteProposal={setAllowWriteProposal}
                onSelectProfile={handleSelectProfile}
                onOpenSettings={openSettingsTab}
                onSendQuestion={handleAskAgent}
                onApplySql={(sqlText, runNow, isProposal) => {
                  updateActiveSql(sqlText);
                  if (isProposal) {
                    setPendingWriteSql(sqlText);
                  } else if (runNow) {
                    handleRunSql(sqlText);
                  }
                }}
                onApproveWrite={handleApproveWrite}
                onClearChat={() => setMessages([])}
              />
            </div>
          </>
        )}
      </div>

      <footer className="ide-statusbar">
        <div className="statusbar-group">
          <span>{activeDb ? `DB: ${activeDb.label}` : "DB: .env default"}</span>
          <span>Tables: {tables.length}</span>
          {result && <span>Rows: {result.rows.length}</span>}
        </div>
        <div className="statusbar-group">
          <span>{activeProfile ? `Model: ${activeProfile.label}` : "Model: .env default"}</span>
          {result?.telemetry && (
            <>
              <span>Tokens: {result.telemetry.total_tokens}</span>
              <span>{result.telemetry.latency_ms} ms</span>
            </>
          )}
          {!result?.telemetry && result?.latency_ms !== undefined && (
            <span>{result.latency_ms} ms</span>
          )}
          <span>⌘/Ctrl+Enter Run SQL</span>
        </div>
      </footer>
    </div>
  );
}
