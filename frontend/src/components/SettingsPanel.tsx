import { useState } from "react";
import { Check, Database, Eye, EyeOff, KeyRound, Plus, RotateCcw, Trash2, Type, Zap } from "lucide-react";
import { testDbConnection, testLlmConnection } from "../api";
import type { DbProfile, FontSettings, ModelProfile } from "../types";

interface Props {
  profiles: ModelProfile[];
  activeProfileId: string;
  dbProfiles: DbProfile[];
  activeDbId: string;
  fontSettings: FontSettings;
  onChangeFontSettings: (next: FontSettings) => void;
  onSaveProfile: (profile: ModelProfile) => void;
  onDeleteProfile: (id: string) => void;
  onSelectProfile: (id: string) => void;
  onSaveDbProfile: (profile: DbProfile) => void;
  onDeleteDbProfile: (id: string) => void;
  onSelectDbProfile: (id: string) => void;
}

const FONT_PRESETS: Array<{ label: string; settings: FontSettings }> = [
  { label: "Compact", settings: { uiSize: 14, codeSize: 12 } },
  { label: "Default", settings: { uiSize: 16, codeSize: 14 } },
  { label: "Large", settings: { uiSize: 18, codeSize: 16 } },
  { label: "XL", settings: { uiSize: 20, codeSize: 18 } },
];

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
  fontSettings,
  onChangeFontSettings,
  onSaveProfile,
  onDeleteProfile,
  onSelectProfile,
  onSaveDbProfile,
  onDeleteDbProfile,
  onSelectDbProfile,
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
    const profile: ModelProfile = {
      id: editingId ?? `model-${Date.now()}`,
      label: label.trim() || cleanModel,
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: cleanModel,
    };
    onSaveProfile(profile);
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
      setTestResult({
        ok: false,
        text: err instanceof Error ? err.message : "Connection failed",
      });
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
    <div className="settings-page">
      <div className="settings-inner">
        <div className="settings-header">
          <h2 className="settings-title">Models, Database &amp; Appearance</h2>
          <p className="settings-subtitle">
            Configure OpenAI-compatible model endpoints, Postgres connections, and IDE font sizes. Stored in browser localStorage.
          </p>
        </div>

        <section className="settings-card">
          <div className="settings-card-head">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Type size={14} style={{ color: "var(--accent)" }} />
              <span>Font Size</span>
            </span>
            <div className="chip-row">
              {FONT_PRESETS.map((preset) => {
                const isActive =
                  fontSettings.uiSize === preset.settings.uiSize &&
                  fontSettings.codeSize === preset.settings.codeSize;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`chip ${isActive ? "chip-active" : ""}`}
                    onClick={() => onChangeFontSettings(preset.settings)}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="btn-outline"
                onClick={() => onChangeFontSettings({ uiSize: 16, codeSize: 14 })}
                title="Reset font sizes to default"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <div className="settings-grid">
            <label className="field">
              <span className="font-slider-head">
                <span>Interface Font Size</span>
                <strong>{fontSettings.uiSize}px</strong>
              </span>
              <input
                className="font-range"
                type="range"
                min={12}
                max={20}
                step={1}
                value={fontSettings.uiSize}
                onChange={(e) =>
                  onChangeFontSettings({
                    ...fontSettings,
                    uiSize: Number(e.target.value),
                  })
                }
              />
            </label>

            <label className="field">
              <span className="font-slider-head">
                <span>SQL Editor &amp; Code Font Size</span>
                <strong>{fontSettings.codeSize}px</strong>
              </span>
              <input
                className="font-range"
                type="range"
                min={11}
                max={22}
                step={1}
                value={fontSettings.codeSize}
                onChange={(e) =>
                  onChangeFontSettings({
                    ...fontSettings,
                    codeSize: Number(e.target.value),
                  })
                }
              />
            </label>
          </div>

          <pre className="msg-sql" style={{ marginTop: 12 }}>
            SELECT id, email FROM public.users ORDER BY id DESC LIMIT 10;
          </pre>
        </section>

        <form className="settings-card" onSubmit={handleSave}>
          <div className="settings-card-head">
            <span>{editingId ? "Edit Model Profile" : "Add Model Profile"}</span>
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
            <div className={testResult.ok ? "msg-success" : "msg-error"} style={{ marginTop: 12 }}>
              {testResult.text}
            </div>
          )}

          <div className="settings-actions">
            <button
              type="button"
              className="btn-outline"
              disabled={testing}
              onClick={handleTest}
            >
              <Zap size={13} />
              <span>{testing ? "Testing..." : "Test Connection"}</span>
            </button>

            <div style={{ display: "flex", gap: 8 }}>
              {editingId && (
                <button type="button" className="btn-outline" onClick={resetForm}>
                  Cancel
                </button>
              )}
              <button type="submit" className="btn-run" disabled={!model.trim()}>
                <Plus size={13} />
                <span>{editingId ? "Update Model" : "Save Model"}</span>
              </button>
            </div>
          </div>
        </form>

        <section className="settings-card">
          <div className="settings-card-head">
            <span>Configured Models ({profiles.length + 1})</span>
          </div>

          <div className="profile-list">
            <div className={`profile-row ${activeProfileId === "" ? "active" : ""}`}>
              <div>
                <div className="profile-name">Server Default (.env)</div>
                <div className="text-meta-mono">Uses OPENAI_BASE_URL, OPENAI_API_KEY, and OPENAI_MODEL from .env</div>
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
                  <div style={{ minWidth: 0 }}>
                    <div className="profile-name">
                      <KeyRound size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                      <span>{p.label}</span>
                    </div>
                    <div className="text-meta-mono" style={{ marginTop: 2 }}>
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
                      className="icon-btn"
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

        <form className="settings-card" onSubmit={handleSaveDb}>
          <div className="settings-card-head">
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
            <div className={dbTestResult.ok ? "msg-success" : "msg-error"} style={{ marginTop: 12 }}>
              {dbTestResult.text}
            </div>
          )}

          <div className="settings-actions">
            <button type="button" className="btn-outline" disabled={dbTesting} onClick={handleTestDb}>
              <Zap size={13} />
              <span>{dbTesting ? "Testing..." : "Test DB"}</span>
            </button>
            <button type="submit" className="btn-run" disabled={!dbUrl.trim()}>
              <Plus size={13} />
              <span>Save Database</span>
            </button>
          </div>

          <div className="profile-list" style={{ marginTop: 14 }}>
            <div className={`profile-row ${activeDbId === "" ? "active" : ""}`}>
              <div>
                <div className="profile-name">Server Default (.env)</div>
                <div className="text-meta-mono">Uses DATABASE_URL from .env</div>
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
                  <div style={{ minWidth: 0 }}>
                    <div className="profile-name">
                      <Database size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                      <span>{d.label}</span>
                    </div>
                    <div className="text-meta-mono" style={{ marginTop: 2 }}>
                      {maskDbUrl(d.databaseUrl)}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button type="button" className="btn-outline" onClick={() => onSelectDbProfile(d.id)}>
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
                      className="icon-btn"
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
    </div>
  );
}
