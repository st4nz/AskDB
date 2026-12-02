import { useState } from "react";
import { ArrowLeft, Check, Database, Eye, EyeOff, KeyRound, Plus, Trash2, Zap } from "lucide-react";
import { testDbConnection, testLlmConnection } from "../api";
import type { DbProfile, ModelProfile } from "../types";

interface Props {
  profiles: ModelProfile[];
  activeProfileId: string;
  dbProfiles: DbProfile[];
  activeDbId: string;
  onSaveProfile: (profile: ModelProfile) => void;
  onDeleteProfile: (id: string) => void;
  onSelectProfile: (id: string) => void;
  onSaveDbProfile: (profile: DbProfile) => void;
  onDeleteDbProfile: (id: string) => void;
  onSelectDbProfile: (id: string) => void;
  onBackToBriefings: () => void;
}

const PROVIDER_PRESETS = [
  { name: "OpenAI", baseUrl: "https://api.openai.com/v1", sampleModel: "gpt-4o-mini" },
  { name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", sampleModel: "openrouter/free" },
  { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", sampleModel: "llama-3.3-70b-versatile" },
  { name: "Ollama", baseUrl: "http://localhost:11434/v1", sampleModel: "qwen2.5-coder:7b" },
];

function maskKey(key: string): string {
  if (!key) return "Using server key";
  if (key.length <= 8) return "••••••••";
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

function maskDbUrl(url: string): string {
  return url.replace(/:\/\/([^:@]+):([^@]+)@/, "://$1:••••@");
}

export function SettingsPanel({
  profiles,
  activeProfileId,
  dbProfiles,
  activeDbId,
  onSaveProfile,
  onDeleteProfile,
  onSelectProfile,
  onSaveDbProfile,
  onDeleteDbProfile,
  onSelectDbProfile,
  onBackToBriefings,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [dbLabel, setDbLabel] = useState("");
  const [dbUrl, setDbUrl] = useState("");
  const [dbTesting, setDbTesting] = useState(false);
  const [dbTestResult, setDbTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setLabel("");
    setBaseUrl("https://openrouter.ai/api/v1");
    setApiKey("");
    setModel("");
    setShowKey(false);
    setTestResult(null);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanModel = model.trim();
    if (!cleanModel) return;
    onSaveProfile({
      id: editingId ?? `model-${Date.now()}`,
      label: label.trim() || cleanModel,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: cleanModel,
    });
    resetForm();
  };

  const handleEdit = (profile: ModelProfile) => {
    setEditingId(profile.id);
    setLabel(profile.label);
    setBaseUrl(profile.baseUrl);
    setApiKey(profile.apiKey);
    setModel(profile.model);
    setTestResult(null);
  };

  const handleTest = async () => {
    if (!model.trim()) {
      setTestResult({ ok: false, text: "Enter a model ID first." });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testLlmConnection(baseUrl.trim(), apiKey.trim(), model.trim());
      setTestResult({ ok: true, text: `Connected to ${res.model}` });
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : "Connection failed" });
    } finally {
      setTesting(false);
    }
  };

  const handleTestDb = async () => {
    if (!dbUrl.trim()) {
      setDbTestResult({ ok: false, text: "Enter a Postgres connection URL first." });
      return;
    }
    setDbTesting(true);
    setDbTestResult(null);
    try {
      const res = await testDbConnection(dbUrl.trim());
      setDbTestResult({ ok: true, text: `Connected (${res.tables} tables discovered)` });
    } catch (err) {
      setDbTestResult({
        ok: false,
        text: err instanceof Error ? err.message : "Database connection failed",
      });
    } finally {
      setDbTesting(false);
    }
  };

  const handleSaveDb = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = dbUrl.trim();
    if (!cleanUrl) return;
    const derivedLabel = cleanUrl.split("/").pop()?.split("?")[0] || "Postgres DB";
    onSaveDbProfile({
      id: `db-${Date.now()}`,
      label: dbLabel.trim() || derivedLabel,
      databaseUrl: cleanUrl,
    });
    setDbLabel("");
    setDbUrl("");
    setDbTestResult(null);
  };

  return (
    <div className="desk-container">
      <div className="subview-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="btn-outline" onClick={onBackToBriefings}>
            <ArrowLeft size={14} />
            <span>Back to Briefings</span>
          </button>
          <h2 className="subview-title">Models &amp; Database Settings</h2>
        </div>
      </div>

      <form className="surface-card" onSubmit={handleSave}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 14,
          }}
        >
          <strong>{editingId ? "Edit Model Profile" : "Add Model Profile"}</strong>
          <div className="chip-row">
            {PROVIDER_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="chip"
                onClick={() => {
                  setBaseUrl(preset.baseUrl);
                  if (!model.trim()) setModel(preset.sampleModel);
                  setTestResult(null);
                }}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-grid">
          <label className="field">
            <span>Endpoint (Base URL)</span>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://openrouter.ai/api/v1"
            />
          </label>
          <label className="field">
            <span>Model ID</span>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="openrouter/free or gpt-4o-mini"
              required
            />
          </label>
          <label className="field">
            <span>API Key</span>
            <div className="field-inline">
              <input
                type={showKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                autoComplete="off"
              />
              <button
                type="button"
                className="btn-outline"
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? "Hide API key" : "Show API key"}
              >
                {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            </div>
          </label>
          <label className="field">
            <span>Display Label (optional)</span>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. OpenRouter Free"
            />
          </label>
        </div>

        {testResult && (
          <div className={testResult.ok ? "success-card" : "error-card"} style={{ marginTop: 12 }}>
            {testResult.text}
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: 14,
          }}
        >
          <button type="button" className="btn-outline" disabled={testing} onClick={handleTest}>
            <Zap size={13} />
            <span>{testing ? "Testing..." : "Test Connection"}</span>
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            {editingId && (
              <button type="button" className="btn-outline" onClick={resetForm}>
                Cancel
              </button>
            )}
            <button type="submit" className="btn-primary-sm" disabled={!model.trim()}>
              <Plus size={13} />
              <span>{editingId ? "Update Model" : "Save Model"}</span>
            </button>
          </div>
        </div>
      </form>

      <section className="surface-card">
        <div className="panel-subhead" style={{ marginBottom: 12 }}>
          <span>Saved Models ({profiles.length + 1})</span>
        </div>
        <div className="profile-list">
          <div className={`profile-row ${activeProfileId === "" ? "active" : ""}`}>
            <div>
              <strong>Server Default (.env)</strong>
              <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                Uses OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL from .env
              </div>
            </div>
            <button type="button" className="btn-outline" onClick={() => onSelectProfile("")}>
              {activeProfileId === "" ? (
                <>
                  <Check size={13} />
                  <span>Active</span>
                </>
              ) : (
                <span>Use</span>
              )}
            </button>
          </div>

          {profiles.map((p) => {
            const isActive = activeProfileId === p.id;
            return (
              <div key={p.id} className={`profile-row ${isActive ? "active" : ""}`}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
                    <KeyRound size={13} style={{ color: "var(--accent)" }} />
                    <span>{p.label}</span>
                  </div>
                  <div
                    style={{
                      fontFamily: "var(--mono)",
                      fontSize: "0.76rem",
                      color: "var(--text-muted)",
                      marginTop: 2,
                    }}
                  >
                    {p.model} · {p.baseUrl || "https://api.openai.com/v1"} · {maskKey(p.apiKey)}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button type="button" className="btn-outline" onClick={() => onSelectProfile(p.id)}>
                    {isActive ? (
                      <>
                        <Check size={13} />
                        <span>Active</span>
                      </>
                    ) : (
                      <span>Use</span>
                    )}
                  </button>
                  <button type="button" className="btn-outline" onClick={() => handleEdit(p)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn-danger-isolated"
                    aria-label={`Delete ${p.label}`}
                    onClick={() => onDeleteProfile(p.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <form className="surface-card" onSubmit={handleSaveDb}>
        <div className="panel-subhead" style={{ marginBottom: 12 }}>
          <span>Postgres Database Connections ({dbProfiles.length + 1})</span>
        </div>
        <div className="settings-grid">
          <label className="field">
            <span>Connection URL (DATABASE_URL)</span>
            <input
              type="text"
              value={dbUrl}
              onChange={(e) => setDbUrl(e.target.value)}
              placeholder="postgresql://user:pass@localhost:5432/mydb"
              required
            />
          </label>
          <label className="field">
            <span>Connection Label (optional)</span>
            <input
              type="text"
              value={dbLabel}
              onChange={(e) => setDbLabel(e.target.value)}
              placeholder="e.g. Local Demo or Staging"
            />
          </label>
        </div>

        {dbTestResult && (
          <div className={dbTestResult.ok ? "success-card" : "error-card"} style={{ marginTop: 12 }}>
            {dbTestResult.text}
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginTop: 14,
          }}
        >
          <button type="button" className="btn-outline" disabled={dbTesting} onClick={handleTestDb}>
            <Zap size={13} />
            <span>{dbTesting ? "Testing..." : "Test DB"}</span>
          </button>
          <button type="submit" className="btn-primary-sm" disabled={!dbUrl.trim()}>
            <Plus size={13} />
            <span>Save Database</span>
          </button>
        </div>

        <div className="profile-list" style={{ marginTop: 16 }}>
          <div className={`profile-row ${activeDbId === "" ? "active" : ""}`}>
            <div>
              <strong>Server Default (.env)</strong>
              <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                Uses DATABASE_URL from .env
              </div>
            </div>
            <button type="button" className="btn-outline" onClick={() => onSelectDbProfile("")}>
              {activeDbId === "" ? (
                <>
                  <Check size={13} />
                  <span>Active</span>
                </>
              ) : (
                <span>Use</span>
              )}
            </button>
          </div>

          {dbProfiles.map((d) => {
            const isActive = activeDbId === d.id;
            return (
              <div key={d.id} className={`profile-row ${isActive ? "active" : ""}`}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
                    <Database size={13} style={{ color: "var(--data)" }} />
                    <span>{d.label}</span>
                  </div>
                  <div
                    style={{
                      fontFamily: "var(--mono)",
                      fontSize: "0.76rem",
                      color: "var(--text-muted)",
                      marginTop: 2,
                    }}
                  >
                    {maskDbUrl(d.databaseUrl)}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => onSelectDbProfile(d.id)}
                  >
                    {isActive ? (
                      <>
                        <Check size={13} />
                        <span>Active</span>
                      </>
                    ) : (
                      <span>Use</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn-danger-isolated"
                    aria-label={`Delete ${d.label}`}
                    onClick={() => onDeleteDbProfile(d.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </form>
    </div>
  );
}
