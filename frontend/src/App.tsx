import { useCallback, useEffect, useState } from "react";
import { askAgent, executeWriteSql, fetchSchema, importCsvTable, runReadonlySql } from "./api";
import { BriefingWorkspace } from "./components/BriefingWorkspace";
import { CsvImportView } from "./components/CsvImportView";
import { ErDiagram } from "./components/ErDiagram";
import { NavigationRail } from "./components/NavigationRail";
import { SettingsPanel } from "./components/SettingsPanel";
import { SqlWorkspace } from "./components/SqlWorkspace";
import { TablesWorkspace } from "./components/TablesWorkspace";
import { parseSchemaText } from "./schemaParser";
import type {
  BriefingEntry,
  DbProfile,
  ModelProfile,
  QueryResult,
  SchemaTable,
  SqlTab,
  WorkspaceSection,
} from "./types";

const BRIEFINGS_KEY = "text2sql_briefings_v1";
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
  const [section, setSection] = useState<WorkspaceSection>("briefings");
  const [tables, setTables] = useState<SchemaTable[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [selectedTableName, setSelectedTableName] = useState<string | null>(null);

  const [briefings, setBriefings] = useState<BriefingEntry[]>(() => loadJson(BRIEFINGS_KEY, []));
  const [activeBriefingId, setActiveBriefingId] = useState<string | null>(null);
  const [askLoading, setAskLoading] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [allowWriteProposal, setAllowWriteProposal] = useState(false);

  const [sqlTabs, setSqlTabs] = useState<SqlTab[]>([
    { id: "sql-1", title: "query-1.sql", sql: "SELECT * FROM public.users LIMIT 25" },
  ]);
  const [activeSqlTabId, setActiveSqlTabId] = useState("sql-1");
  const [sqlResult, setSqlResult] = useState<QueryResult | null>(null);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [pendingWriteSql, setPendingWriteSql] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<ModelProfile[]>(() => loadJson(MODELS_KEY, []));
  const [activeProfileId, setActiveProfileId] = useState<string>(
    () => localStorage.getItem(ACTIVE_MODEL_KEY) || "",
  );
  const [dbProfiles, setDbProfiles] = useState<DbProfile[]>(() => loadJson(DBS_KEY, []));
  const [activeDbId, setActiveDbId] = useState<string>(
    () => localStorage.getItem(ACTIVE_DB_KEY) || "",
  );

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? null;
  const activeDb = dbProfiles.find((d) => d.id === activeDbId) ?? null;
  const activeDbUrl = activeDb?.databaseUrl ?? null;
  const activeBriefing = briefings.find((b) => b.id === activeBriefingId) ?? null;

  const loadSchema = useCallback(async () => {
    setSchemaLoading(true);
    setSchemaError(null);
    try {
      const raw = await fetchSchema(activeDbUrl);
      const parsed = parseSchemaText(raw);
      setTables(parsed);
      setSelectedTableName((prev) =>
        prev && parsed.some((t) => t.fullName === prev) ? prev : (parsed[0]?.fullName ?? null),
      );
    } catch (err) {
      setSchemaError(err instanceof Error ? err.message : String(err));
    } finally {
      setSchemaLoading(false);
    }
  }, [activeDbUrl]);

  useEffect(() => {
    loadSchema();
  }, [loadSchema]);

  const saveBriefings = (next: BriefingEntry[]) => {
    const capped = next.slice(0, 20);
    setBriefings(capped);
    try {
      localStorage.setItem(BRIEFINGS_KEY, JSON.stringify(capped));
    } catch {
      // Ignore quota errors
    }
  };

  const handleAsk = async (question: string) => {
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await askAgent(question, activeProfile, activeDbUrl, allowWriteProposal);
      const entry: BriefingEntry = {
        id: `b-${Date.now()}`,
        question,
        answer: res.answer || `Found ${res.rows.length} row(s).`,
        sql: res.sql,
        columns: res.columns,
        rows: res.rows,
        followups: res.followups ?? [],
        telemetry: res.telemetry,
        requiresApproval: res.requires_approval,
        rowcount: res.rowcount,
      };
      saveBriefings([entry, ...briefings.filter((b) => b.question !== question)]);
      setActiveBriefingId(entry.id);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : String(err));
    } finally {
      setAskLoading(false);
    }
  };

  const handleApproveBriefingWrite = async (sqlText: string) => {
    setAskLoading(true);
    setAskError(null);
    try {
      const res = await executeWriteSql(sqlText, activeDbUrl);
      if (activeBriefing) {
        const updated: BriefingEntry = {
          ...activeBriefing,
          requiresApproval: false,
          rowcount: res.rowcount,
          columns: res.columns,
          rows: res.rows,
          answer: `Applied safely — ${res.rowcount ?? 0} row(s) updated.`,
        };
        saveBriefings(briefings.map((b) => (b.id === updated.id ? updated : b)));
      }
    } catch (err) {
      setAskError(err instanceof Error ? err.message : String(err));
    } finally {
      setAskLoading(false);
    }
  };

  const handleRunSql = async (sqlText: string) => {
    setSqlLoading(true);
    setSqlError(null);
    setPendingWriteSql(null);
    try {
      const res = await runReadonlySql(sqlText, 200, activeDbUrl);
      setSqlResult(res);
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
  };

  const handleApproveSqlWrite = async (sqlText: string) => {
    setSqlLoading(true);
    setSqlError(null);
    try {
      const res = await executeWriteSql(sqlText, activeDbUrl);
      setPendingWriteSql(null);
      setSqlResult(res);
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : String(err));
    } finally {
      setSqlLoading(false);
    }
  };

  const openSqlWithText = (sqlText: string) => {
    setSqlTabs((prev) =>
      prev.map((t) => (t.id === activeSqlTabId ? { ...t, sql: sqlText } : t)),
    );
    setSection("sql");
  };

  const handleImportCsv = async (tableName: string, csvText: string) => {
    const imported = await importCsvTable(tableName, csvText, "public", activeDbUrl);
    await loadSchema();
    setSelectedTableName(imported.table);
    setSection("tables");
  };

  const handleSaveProfile = (profile: ModelProfile) => {
    const exists = profiles.some((p) => p.id === profile.id);
    const next = exists ? profiles.map((p) => (p.id === profile.id ? profile : p)) : [...profiles, profile];
    setProfiles(next);
    localStorage.setItem(MODELS_KEY, JSON.stringify(next));
    setActiveProfileId(profile.id);
    localStorage.setItem(ACTIVE_MODEL_KEY, profile.id);
  };

  const handleDeleteProfile = (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    localStorage.setItem(MODELS_KEY, JSON.stringify(next));
    if (activeProfileId === id) {
      setActiveProfileId("");
      localStorage.setItem(ACTIVE_MODEL_KEY, "");
    }
  };

  const handleSelectProfile = (id: string) => {
    setActiveProfileId(id);
    localStorage.setItem(ACTIVE_MODEL_KEY, id);
  };

  const handleSaveDbProfile = (profile: DbProfile) => {
    const next = [...dbProfiles, profile];
    setDbProfiles(next);
    localStorage.setItem(DBS_KEY, JSON.stringify(next));
    setActiveDbId(profile.id);
    localStorage.setItem(ACTIVE_DB_KEY, profile.id);
  };

  const handleDeleteDbProfile = (id: string) => {
    const next = dbProfiles.filter((d) => d.id !== id);
    setDbProfiles(next);
    localStorage.setItem(DBS_KEY, JSON.stringify(next));
    if (activeDbId === id) {
      setActiveDbId("");
      localStorage.setItem(ACTIVE_DB_KEY, "");
    }
  };

  const handleSelectDbProfile = (id: string) => {
    setActiveDbId(id);
    localStorage.setItem(ACTIVE_DB_KEY, id);
  };

  const statusState = askLoading || sqlLoading ? "busy" : schemaError ? "err" : "ok";
  const statusLabel = askLoading
    ? "Analyzing question..."
    : sqlLoading
      ? "Running SQL..."
      : schemaError
        ? "Database error"
        : "Connected";

  return (
    <div className="desk-shell">
      <NavigationRail
        activeSection={section}
        onSelectSection={setSection}
        briefings={briefings}
        activeBriefingId={activeBriefingId}
        onSelectBriefing={(entry) => {
          setActiveBriefingId(entry.id);
          setAskError(null);
          setSection("briefings");
        }}
        onClearBriefings={() => {
          localStorage.removeItem(BRIEFINGS_KEY);
          setBriefings([]);
          setActiveBriefingId(null);
        }}
        tableCount={tables.length}
        dbLabel={activeDb ? activeDb.label : "Postgres (.env)"}
        statusState={statusState}
        statusLabel={statusLabel}
      />

      <main className="desk-main">
        {section === "briefings" && (
          <BriefingWorkspace
            briefing={activeBriefing}
            loading={askLoading}
            error={askError}
            tables={tables}
            profiles={profiles}
            activeProfileId={activeProfileId}
            allowWriteProposal={allowWriteProposal}
            onSelectProfile={handleSelectProfile}
            onToggleWriteProposal={setAllowWriteProposal}
            onAsk={handleAsk}
            onApproveWrite={handleApproveBriefingWrite}
            onDismissWrite={() => {
              if (!activeBriefing) return;
              const remaining = briefings.filter((b) => b.id !== activeBriefing.id);
              saveBriefings(remaining);
              setActiveBriefingId(remaining[0]?.id ?? null);
            }}
            onOpenSqlInWorkbench={openSqlWithText}
            onOpenTables={() => setSection("tables")}
            onOpenSettings={() => setSection("settings")}
          />
        )}

        {section === "tables" && (
          <TablesWorkspace
            tables={tables}
            loading={schemaLoading}
            error={schemaError}
            databaseUrl={activeDbUrl}
            selectedTableName={selectedTableName}
            onSelectTable={setSelectedTableName}
            onRefreshSchema={loadSchema}
            onOpenInSql={(table) => openSqlWithText(`SELECT * FROM ${table.fullName} LIMIT 50`)}
            onBackToBriefings={() => setSection("briefings")}
          />
        )}

        {section === "diagram" && (
          <ErDiagram
            tables={tables}
            onOpenTable={(table) => {
              setSelectedTableName(table.fullName);
              setSection("tables");
            }}
            onBackToBriefings={() => setSection("briefings")}
          />
        )}

        {section === "sql" && (
          <SqlWorkspace
            tabs={sqlTabs}
            activeTabId={activeSqlTabId}
            result={sqlResult}
            loading={sqlLoading}
            error={sqlError}
            pendingWriteSql={pendingWriteSql}
            onSelectTab={setActiveSqlTabId}
            onAddTab={() => {
              const id = `sql-${Date.now()}`;
              setSqlTabs((prev) => [...prev, { id, title: `query-${prev.length + 1}.sql`, sql: "" }]);
              setActiveSqlTabId(id);
            }}
            onCloseTab={(id) => {
              setSqlTabs((prev) => {
                const next = prev.filter((t) => t.id !== id);
                if (id === activeSqlTabId && next.length > 0) setActiveSqlTabId(next[0].id);
                return next;
              });
            }}
            onChangeSql={(sqlText) =>
              setSqlTabs((prev) =>
                prev.map((t) => (t.id === activeSqlTabId ? { ...t, sql: sqlText } : t)),
              )
            }
            onRunSql={handleRunSql}
            onApproveWrite={handleApproveSqlWrite}
            onCancelWrite={() => setPendingWriteSql(null)}
            onBackToBriefings={() => setSection("briefings")}
          />
        )}

        {section === "csv" && (
          <CsvImportView
            onImportCsv={handleImportCsv}
            onBackToBriefings={() => setSection("briefings")}
          />
        )}

        {section === "settings" && (
          <SettingsPanel
            profiles={profiles}
            activeProfileId={activeProfileId}
            dbProfiles={dbProfiles}
            activeDbId={activeDbId}
            onSaveProfile={handleSaveProfile}
            onDeleteProfile={handleDeleteProfile}
            onSelectProfile={handleSelectProfile}
            onSaveDbProfile={handleSaveDbProfile}
            onDeleteDbProfile={handleDeleteDbProfile}
            onSelectDbProfile={handleSelectDbProfile}
            onBackToBriefings={() => setSection("briefings")}
          />
        )}
      </main>
    </div>
  );
}
