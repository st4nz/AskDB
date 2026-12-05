import { useCallback, useEffect, useRef, useState } from "react";
import { Database, PanelRightOpen } from "lucide-react";
import {
  askAgentStream,
  executeWriteSql,
  explainReadonlySql,
  fetchSchema,
  importCsvTable,
  runReadonlySql,
  sampleColumn,
} from "./api";
import { AgentPanel } from "./components/AgentPanel";
import { DatabaseSidebar } from "./components/DatabaseSidebar";
import { SqlWorkspace } from "./components/SqlWorkspace";
import { parseSchemaText } from "./schemaParser";
import { parseSampleTarget, parseSlashCommand, resolveModelMatch, SLASH_COMMANDS } from "./slashCommands";
import type {
  AgentProgress,
  ChatMessage,
  ChatTurn,
  DbProfile,
  ExplainPlanResult,
  FontSettings,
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
const FONT_KEY = "text2sql_font_settings_v1";
const DEFAULT_FONT_SETTINGS: FontSettings = { uiSize: 16, codeSize: 14 };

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
  const [explainPlan, setExplainPlan] = useState<ExplainPlanResult | null>(null);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [pendingWriteSql, setPendingWriteSql] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentProgress, setAgentProgress] = useState<AgentProgress | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const [yoloMode, setYoloMode] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadJson(HISTORY_KEY, []));

  const [profiles, setProfiles] = useState<ModelProfile[]>(() => loadJson(MODELS_KEY, []));
  const [activeProfileId, setActiveProfileId] = useState<string>(
    () => localStorage.getItem(ACTIVE_MODEL_KEY) || "",
  );
  const [dbProfiles, setDbProfiles] = useState<DbProfile[]>(() => loadJson(DBS_KEY, []));
  const [activeDbId, setActiveDbId] = useState<string>(
    () => localStorage.getItem(ACTIVE_DB_KEY) || "",
  );
  const [fontSettings, setFontSettings] = useState<FontSettings>(() =>
    loadJson(FONT_KEY, DEFAULT_FONT_SETTINGS),
  );

  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);
  const [leftWidth, setLeftWidth] = useState(292);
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

  useEffect(() => {
    const ui = Math.min(20, Math.max(12, Number(fontSettings.uiSize) || 16));
    const code = Math.min(22, Math.max(11, Number(fontSettings.codeSize) || 14));
    document.documentElement.style.fontSize = `${ui}px`;
    document.documentElement.style.setProperty("--text-code", `${code}px`);
    try {
      localStorage.setItem(FONT_KEY, JSON.stringify({ uiSize: ui, codeSize: code }));
    } catch {
      // Ignore storage quota errors
    }
  }, [fontSettings]);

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
      setExplainPlan(null);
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

  const handleExplainSql = useCallback(
    async (sqlText: string) => {
      setSqlLoading(true);
      setSqlError(null);
      setResult(null);
      setPendingWriteSql(null);
      try {
        const plan = await explainReadonlySql(sqlText, activeDbUrl);
        setExplainPlan(plan);
      } catch (err) {
        setSqlError(err instanceof Error ? err.message : String(err));
      } finally {
        setSqlLoading(false);
      }
    },
    [activeDbUrl],
  );

  const handleApproveWrite = useCallback(
    async (sqlText: string) => {
      setSqlLoading(true);
      setSqlError(null);
      setExplainPlan(null);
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

  const handleCancelAgent = useCallback(() => {
    const controller = agentAbortRef.current;
    agentAbortRef.current = null;
    controller?.abort();
    setAgentLoading(false);
    setAgentProgress(null);
  }, []);

  const handleSlashCommand = useCallback(
    async (rawInput: string): Promise<boolean> => {
      const parsed = parseSlashCommand(rawInput);
      if (parsed.kind === "none") return false;

      if (parsed.kind === "unknown") {
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          {
            id: `a-${Date.now() + 1}`,
            role: "assistant",
            text: `Unknown command ${parsed.command}. Type /help to see available commands.`,
          },
        ]);
        return true;
      }

      const { command, arg } = parsed;
      if (command === "/clear") {
        handleCancelAgent();
        setMessages([]);
        return true;
      }
      if (command === "/settings") {
        openSettingsTab();
        return true;
      }
      if (command === "/model") {
        if (!arg) {
          const lines = [
            `• default — Server Default (.env)${activeProfileId === "" ? " [active]" : ""}`,
            ...profiles.map(
              (p, i) =>
                `• ${i + 1}. ${p.label} (${p.model})${activeProfileId === p.id ? " [active]" : ""}`,
            ),
            "",
            "Switch with: /model <name|number> or /model default",
          ].join("\n");
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `a-${Date.now() + 1}`, role: "assistant", text: lines },
          ]);
          return true;
        }
        const match = resolveModelMatch(arg, profiles);
        if (match.kind === "default") {
          handleSelectProfile("");
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `a-${Date.now() + 1}`, role: "assistant", text: "Switched model to Server Default (.env)." },
          ]);
          return true;
        }
        if (match.kind === "profile") {
          handleSelectProfile(match.profile.id);
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            {
              id: `a-${Date.now() + 1}`,
              role: "assistant",
              text: `Switched model to ${match.profile.label} (${match.profile.model}).`,
            },
          ]);
          return true;
        }
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          {
            id: `e-${Date.now() + 1}`,
            role: "error",
            text: `No model matching "${arg}". Type /model to list options or /settings to add one.`,
          },
        ]);
        return true;
      }
      if (command === "/yolo") {
        const lower = arg.toLowerCase();
        if (lower && lower !== "on" && lower !== "off") {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `e-${Date.now() + 1}`, role: "error", text: "Usage: /yolo [on|off]" },
          ]);
          return true;
        }
        const next = lower === "on" ? true : lower === "off" ? false : !yoloMode;
        setYoloMode(next);
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          {
            id: `a-${Date.now() + 1}`,
            role: "assistant",
            text: next
              ? "YOLO mode activated — validated INSERT/UPDATE/DELETE queries will execute automatically without clicking Approve."
              : "YOLO mode deactivated — write SQL requires clicking Approve & Execute.",
          },
        ]);
        return true;
      }
      if (command === "/help") {
        const lines = SLASH_COMMANDS.map((c) => `${c.usage} — ${c.description}`).join("\n");
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          { id: `a-${Date.now() + 1}`, role: "assistant", text: lines },
        ]);
        return true;
      }
      if (command === "/schema") {
        const needle = arg.toLowerCase();
        const matches = needle
          ? tables.filter(
              (t) =>
                t.fullName.toLowerCase() === needle ||
                t.name.toLowerCase() === needle ||
                t.fullName.toLowerCase().includes(needle),
            )
          : tables;
        const summary =
          matches.length === 0
            ? `No tables matching "${arg}".`
            : needle
              ? matches
                  .map(
                    (t) =>
                      `${t.fullName}: ${t.columns
                        .map((c) => `${c.name} (${c.isPk ? "PK, " : ""}${c.dataType})`)
                        .join(", ")}`,
                  )
                  .join("\n")
              : `${tables.length} table(s): ${tables.map((t) => `${t.fullName} (${t.columns.length})`).join(", ")}`;
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          { id: `a-${Date.now() + 1}`, role: "assistant", text: summary },
        ]);
        return true;
      }
      if (command === "/sql") {
        if (!arg) {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `e-${Date.now() + 1}`, role: "error", text: "Usage: /sql <SELECT ...>" },
          ]);
          return true;
        }
        updateActiveSql(arg);
        await handleRunSql(arg);
        setMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: "user", text: rawInput },
          { id: `a-${Date.now() + 1}`, role: "assistant", text: "Executed SQL in editor.", sql: arg },
        ]);
        return true;
      }
      if (command === "/explain") {
        const activeTab = tabs.find((t) => t.id === activeTabId);
        const targetSql = arg || (activeTab?.kind === "sql" ? activeTab.sql.trim() : "");
        if (!targetSql) {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `e-${Date.now() + 1}`, role: "error", text: "Provide SQL or open a non-empty SQL tab." },
          ]);
          return true;
        }
        try {
          const plan = await explainReadonlySql(targetSql, activeDbUrl);
          setResult(null);
          setExplainPlan(plan);
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `a-${Date.now() + 1}`, role: "assistant", text: plan.plan, sql: plan.sql },
          ]);
        } catch (err) {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            {
              id: `e-${Date.now() + 1}`,
              role: "error",
              text: err instanceof Error ? err.message : String(err),
            },
          ]);
        }
        return true;
      }
      if (command === "/sample") {
        const target = parseSampleTarget(arg);
        if (!target) {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `e-${Date.now() + 1}`, role: "error", text: "Usage: /sample table.column" },
          ]);
          return true;
        }
        try {
          const res = await sampleColumn(target.table, target.column, target.schema, 5, activeDbUrl);
          const text = res.samples.length
            ? `${res.table}.${res.column}: ${res.samples.map((v) => JSON.stringify(v)).join(", ")}`
            : `${res.table}.${res.column}: (no non-null values)`;
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            { id: `a-${Date.now() + 1}`, role: "assistant", text },
          ]);
        } catch (err) {
          setMessages((prev) => [
            ...prev,
            { id: `u-${Date.now()}`, role: "user", text: rawInput },
            {
              id: `e-${Date.now() + 1}`,
              role: "error",
              text: err instanceof Error ? err.message : String(err),
            },
          ]);
        }
        return true;
      }
      return false;
    },
    [
      activeDbUrl,
      activeProfileId,
      activeTabId,
      handleCancelAgent,
      handleRunSql,
      handleSelectProfile,
      openSettingsTab,
      profiles,
      tables,
      tabs,
      updateActiveSql,
      yoloMode,
    ],
  );

  const handleAskAgent = useCallback(
    async (question: string) => {
      if (await handleSlashCommand(question)) {
        return;
      }
      agentAbortRef.current?.abort();
      const controller = new AbortController();
      agentAbortRef.current = controller;

      const historyTurns: ChatTurn[] = messages
        .filter((m): m is ChatMessage & { role: "user" | "assistant" } => m.role === "user" || m.role === "assistant")
        .slice(-6)
        .map((m) => ({
          role: m.role,
          content: m.role === "user" ? m.text : [m.text, m.sql ? `SQL: ${m.sql}` : ""].filter(Boolean).join("\n"),
        }));

      const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", text: question };
      setMessages((prev) => [...prev, userMsg]);
      setAgentLoading(true);
      setAgentProgress({
        stage: "thinking",
        detail: "Mapping database schema",
        streamingSql: "",
        streamingAnswer: "",
      });
      setSqlError(null);
      try {
        const res = await askAgentStream(
          question,
          activeProfile,
          activeDbUrl,
          true,
          {
            history: historyTurns,
            signal: controller.signal,
            autoExecuteWrites: yoloMode,
            onStage: (stage, detail, attempt) => {
              setAgentProgress((prev) => ({
                stage,
                detail,
                attempt,
                streamingSql: stage === "crafting" || stage === "refining" ? "" : (prev?.streamingSql ?? ""),
                streamingAnswer: prev?.streamingAnswer ?? "",
              }));
            },
            onSqlDelta: (delta) => {
              setAgentProgress((prev) =>
                prev ? { ...prev, streamingSql: prev.streamingSql + delta } : prev,
              );
            },
            onResult: (partial) => {
              if (!partial.sql) return;
              setExplainPlan(null);
              updateActiveSql(partial.sql);
              if (partial.requires_approval) {
                setPendingWriteSql(partial.sql);
              } else {
                setPendingWriteSql(null);
                setResult(partial);
                pushHistory({
                  id: `h-${Date.now()}`,
                  label: question,
                  sql: partial.sql,
                  rowCount: partial.rowcount ?? partial.rows.length,
                  latencyMs: partial.telemetry?.latency_ms,
                });
              }
            },
            onAnswerDelta: (delta) => {
              setAgentProgress((prev) =>
                prev ? { ...prev, streamingAnswer: prev.streamingAnswer + delta } : prev,
              );
            },
          },
        );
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
            rowCount: res.rowcount ?? res.rows.length,
          },
        ]);
      } catch (err) {
        if ((err instanceof DOMException && err.name === "AbortError") || controller.signal.aborted) {
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: "error",
            text: err instanceof Error ? err.message : String(err),
          },
        ]);
      } finally {
        if (agentAbortRef.current === controller) {
          agentAbortRef.current = null;
          setAgentLoading(false);
          setAgentProgress(null);
        }
      }
    },
    [activeDbUrl, activeProfile, handleSlashCommand, messages, pushHistory, updateActiveSql, yoloMode],
  );

  const startDrag = (mode: "left" | "right" | "horiz") => {
    const onMove = (ev: MouseEvent) => {
      if (mode === "left") {
        setLeftWidth(Math.min(440, Math.max(240, ev.clientX)));
      } else if (mode === "right") {
        setRightWidth(Math.min(520, Math.max(280, window.innerWidth - ev.clientX)));
      } else {
        const workbenchTop = 48;
        const workbenchHeight = window.innerHeight - 48;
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

  const addSqlTab = useCallback(() => {
    setTabs((prev) => {
      const idx = prev.filter((t) => t.kind === "sql").length + 1;
      const id = `tab-${Date.now()}`;
      setActiveTabId(id);
      return [...prev, { id, kind: "sql", title: `query-${idx}.sql`, sql: "" }];
    });
  }, []);

  return (
    <div className="ide-root">
      <header className="ide-titlebar">
        <div className="ide-brand">
          <Database size={18} />
          <h1>AskDB</h1>
        </div>
        {!showRight && (
          <div className="ide-title-actions">
            <button
              type="button"
              className="pane-toggle icon-only"
              aria-label="Show AI Agent"
              data-tooltip="Show AI Agent"
              data-tooltip-pos="bottom-end"
              onClick={() => setShowRight(true)}
            >
              <PanelRightOpen size={15} />
            </button>
          </div>
        )}
      </header>

      <div className="ide-workbench">
        <div style={{ width: showLeft ? leftWidth : 46, display: "flex", flexShrink: 0 }}>
          <DatabaseSidebar
            tables={tables}
            schemaError={schemaError}
            schemaLoading={schemaLoading}
            history={history}
            sidebarOpen={showLeft}
            settingsActive={tabs.some((t) => t.kind === "settings" && t.id === activeTabId)}
            diagramActive={tabs.some((t) => t.kind === "diagram" && t.id === activeTabId)}
            onToggleSidebar={setShowLeft}
            onOpenSettings={openSettingsTab}
            onRefreshSchema={loadSchema}
            onNewSqlTab={addSqlTab}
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
            onDeleteHistoryEntry={(id) => {
              setHistory((prev) => {
                const next = prev.filter((item) => item.id !== id);
                try {
                  localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                } catch {
                  // Ignore storage quota errors
                }
                return next;
              });
            }}
          />
        </div>
        {showLeft && (
          <div className="resizer-v" onMouseDown={() => startDrag("left")} role="separator" />
        )}

        <SqlWorkspace
          tabs={tabs}
          activeTabId={activeTabId}
          tables={tables}
          result={result}
          explainPlan={explainPlan}
          loading={sqlLoading}
          error={sqlError}
          pendingWriteSql={pendingWriteSql}
          editorHeightPct={editorHeightPct}
          profiles={profiles}
          activeProfileId={activeProfileId}
          dbProfiles={dbProfiles}
          activeDbId={activeDbId}
          activeDbUrl={activeDbUrl}
          fontSettings={fontSettings}
          onChangeFontSettings={setFontSettings}
          onResizeStart={() => startDrag("horiz")}
          onSelectTab={setActiveTabId}
          onAddTab={addSqlTab}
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
          onExplainSql={handleExplainSql}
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
                progress={agentProgress}
                profiles={profiles}
                activeProfileId={activeProfileId}
                yoloMode={yoloMode}
                onSendQuestion={handleAskAgent}
                onCancelAgent={handleCancelAgent}
                onApplySql={(sqlText, runNow, isProposal) => {
                  updateActiveSql(sqlText);
                  if (isProposal) {
                    setPendingWriteSql(sqlText);
                  } else if (runNow) {
                    handleRunSql(sqlText);
                  }
                }}
                onApproveWrite={handleApproveWrite}
                onHideAgent={() => setShowRight(false)}
                onClearChat={() => {
                  handleCancelAgent();
                  setMessages([]);
                }}
              />
            </div>
          </>
        )}
      </div>

    </div>
  );
}
