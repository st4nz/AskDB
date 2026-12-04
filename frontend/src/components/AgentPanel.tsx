import { useEffect, useRef, useState } from "react";
import {
  ArrowUpLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Play,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ChatMessage, ModelProfile } from "../types";

interface Props {
  messages: ChatMessage[];
  loading: boolean;
  profiles: ModelProfile[];
  activeProfileId: string;
  allowWriteProposal: boolean;
  onToggleWriteProposal: (allow: boolean) => void;
  onSelectProfile: (id: string) => void;
  onOpenSettings: () => void;
  onSendQuestion: (question: string) => void;
  onApplySql: (sql: string, runImmediately: boolean, isProposal?: boolean) => void;
  onApproveWrite: (sql: string) => void;
  onClearChat: () => void;
}

const FIGURE_RE = /\$?\d[\d,]*(?:\.\d+)?%?/g;

function blockedBefore(text: string, index: number): boolean {
  const char = text[index - 1];
  if (!char) return false;
  if (/[A-Za-z0-9_]/.test(char)) return true;
  return char === "." && /\d/.test(text[index - 2] ?? "");
}

function blockedAfter(text: string, index: number): boolean {
  const char = text[index];
  if (!char) return false;
  if (/[A-Za-z0-9_]/.test(char)) return true;
  return char === "." && /\d/.test(text[index + 1] ?? "");
}

function AnswerText({ text }: { text: string }) {
  const parts: Array<string | { figure: string }> = [];
  let last = 0;
  let match: RegExpExecArray | null;
  FIGURE_RE.lastIndex = 0;
  while ((match = FIGURE_RE.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (blockedBefore(text, start) || blockedAfter(text, end)) continue;
    if (start > last) parts.push(text.slice(last, start));
    parts.push({ figure: match[0] });
    last = end;
  }
  if (last < text.length) parts.push(text.slice(last));

  return (
    <div className="answer-text">
      {parts.map((part, idx) =>
        typeof part === "string" ? (
          part
        ) : (
          <mark key={`fig-${idx}`} className="answer-figure">
            {part.figure}
          </mark>
        ),
      )}
    </div>
  );
}

const STARTER_PROMPTS = [
  "total amount spent per user email, ordered highest first",
  "how many orders did each user place?",
  "sum of all order amounts",
];

export function AgentPanel({
  messages,
  loading,
  profiles,
  activeProfileId,
  allowWriteProposal,
  onToggleWriteProposal,
  onSelectProfile,
  onOpenSettings,
  onSendQuestion,
  onApplySql,
  onApproveWrite,
  onClearChat,
}: Props) {
  const [draft, setDraft] = useState("");
  const [openSql, setOpenSql] = useState<Record<string, boolean>>({});
  const threadRef = useRef<HTMLDivElement | null>(null);

  const toggleSql = (id: string) => {
    setOpenSql((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const submitDraft = () => {
    const q = draft.trim();
    if (!q || loading) return;
    setDraft("");
    onSendQuestion(q);
  };

  return (
    <aside className="pane-right" aria-label="AI SQL Agent">
      <div className="pane-head">
        <h2 style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Sparkles size={13} style={{ color: "var(--accent)" }} />
          AI AGENT
        </h2>
        {messages.length > 0 && (
          <button
            type="button"
            className="icon-btn"
            onClick={onClearChat}
            title="Clear chat"
            aria-label="Clear chat"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      <div className="agent-thread" ref={threadRef}>
        {messages.length === 0 && (
          <div style={{ padding: "6px 2px" }}>
            <p className="agent-intro">
              Ask a question in plain English. I generate read-only Postgres SQL, validate it, execute it, and push results into the editor.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="chip chip-block"
                  onClick={() => onSendQuestion(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => {
          if (msg.role === "user") {
            return (
              <div key={msg.id} className="msg-user">
                {msg.text}
              </div>
            );
          }
          if (msg.role === "error") {
            return (
              <div key={msg.id} className="msg-error">
                {msg.text}
              </div>
            );
          }
          return (
            <div key={msg.id} className="msg-assistant">
              {msg.requiresApproval && (
                <div className="write-proposal-tag">
                  <ShieldAlert size={13} />
                  <span>Write proposal (not executed)</span>
                </div>
              )}
              <AnswerText text={msg.text} />

              {msg.sql && (
                <div className="msg-sql-bar">
                  <button
                    type="button"
                    className="msg-sql-toggle"
                    aria-expanded={!!openSql[msg.id]}
                    onClick={() => toggleSql(msg.id)}
                  >
                    <Code2 size={12} />
                    <span>{openSql[msg.id] ? "Hide SQL" : "View SQL"}</span>
                    {openSql[msg.id] ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                  <div className="msg-actions">
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => onApplySql(msg.sql!, false, msg.requiresApproval)}
                    >
                      <ArrowUpLeft size={12} />
                      <span>Review in Editor</span>
                    </button>
                    {msg.requiresApproval ? (
                      <button
                        type="button"
                        className="btn-run"
                        onClick={() => onApproveWrite(msg.sql!)}
                      >
                        <Check size={12} />
                        <span>Approve &amp; Execute</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => onApplySql(msg.sql!, true)}
                      >
                        <Play size={12} />
                        <span>Run</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {msg.sql && openSql[msg.id] && <pre className="msg-sql">{msg.sql}</pre>}

              {msg.telemetry && (
                <div className="text-meta-mono" style={{ marginTop: 8 }}>
                  {msg.rowCount ?? 0} rows · {msg.telemetry.attempts} attempt(s) ·{" "}
                  {msg.telemetry.latency_ms} ms · {msg.telemetry.total_tokens} tok
                </div>
              )}

              {msg.followups && msg.followups.length > 0 && (
                <div className="msg-actions">
                  {msg.followups.map((fq) => (
                    <button
                      key={fq}
                      type="button"
                      className="chip"
                      onClick={() => onSendQuestion(fq)}
                    >
                      {fq}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="msg-assistant">
            <div className="skeleton-bar" style={{ width: "60%", marginBottom: 8 }} />
            <div className="skeleton-bar" style={{ width: "92%" }} />
          </div>
        )}
      </div>

      <form
        className="agent-chatbox"
        onSubmit={(e) => {
          e.preventDefault();
          submitDraft();
        }}
      >
        <div className="chatbox-shell">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder="Ask AI Agent about your database..."
            aria-label="Ask AI Agent"
            rows={2}
          />
          <label className="write-toggle">
            <input
              type="checkbox"
              checked={allowWriteProposal}
              onChange={(e) => onToggleWriteProposal(e.target.checked)}
            />
            <span>Propose writes (human approval required)</span>
          </label>
          <div className="chatbox-foot">
            <div className="chatbox-model-picker">
              <select
                className="model-select"
                aria-label="Select AI model"
                value={activeProfileId}
                onChange={(e) => onSelectProfile(e.target.value)}
              >
                <option value="">Server Default (.env)</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="icon-btn"
                title="Configure endpoints and API keys"
                aria-label="Configure models"
                onClick={onOpenSettings}
              >
                <Settings size={13} />
              </button>
            </div>
            <button type="submit" className="btn-run" disabled={loading || !draft.trim()}>
              <Send size={12} />
              <span>{loading ? "Thinking..." : "Send"}</span>
            </button>
          </div>
        </div>
      </form>
    </aside>
  );
}
