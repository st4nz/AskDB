import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  PanelRightClose,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { filterSlashCommands, type SlashCommandSpec } from "../slashCommands";
import type { AgentProgress, AgentStageKey, ChatMessage, ModelProfile } from "../types";

interface Props {
  messages: ChatMessage[];
  loading: boolean;
  progress: AgentProgress | null;
  profiles: ModelProfile[];
  activeProfileId: string;
  yoloMode: boolean;
  onSendQuestion: (question: string) => void;
  onCancelAgent: () => void;
  onApplySql: (sql: string, runImmediately: boolean, isProposal?: boolean) => void;
  onApproveWrite: (sql: string) => void;
  onClearChat: () => void;
  onHideAgent: () => void;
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

const COMMAND_HINTS: Array<{ cmd: string; label: string }> = [
  { cmd: "/model", label: "switch model" },
  { cmd: "/yolo", label: "toggle auto-writes" },
  { cmd: "/schema", label: "inspect tables" },
  { cmd: "/explain", label: "query plan" },
  { cmd: "/help", label: "all commands" },
];

interface PhaseSpec {
  id: "thinking" | "crafting" | "evaluating" | "distilling";
  label: string;
  phrases: string[];
}

const PROCESS_PHASES: PhaseSpec[] = [
  {
    id: "thinking",
    label: "Thinking",
    phrases: ["Parsing your question", "Mapping schema links", "Weaving table context"],
  },
  {
    id: "crafting",
    label: "Crafting",
    phrases: ["Synthesizing Postgres SQL", "Shaping joins & filters", "Streaming query tokens"],
  },
  {
    id: "evaluating",
    label: "Evaluating",
    phrases: ["Checking AST safety", "Running query on Postgres", "Inspecting result rows"],
  },
  {
    id: "distilling",
    label: "Distilling",
    phrases: ["Distilling key insights", "Crunching takeaways", "Composing summary"],
  },
];

function resolvePhaseIndex(stage: AgentStageKey): number {
  if (stage === "thinking") return 0;
  if (stage === "crafting" || stage === "sampling" || stage === "refining") return 1;
  if (stage === "evaluating") return 2;
  return 3;
}

function getPhaseTabLabel(phase: PhaseSpec, stage: AgentStageKey): string {
  if (phase.id === "crafting") {
    if (stage === "sampling") return "Sampling";
    if (stage === "refining") return "Refining";
  }
  return phase.label;
}

function AgentProcessingCard({ progress }: { progress: AgentProgress | null }) {
  const stage: AgentStageKey = progress?.stage ?? "thinking";
  const activeIdx = resolvePhaseIndex(stage);
  const [phraseTick, setPhraseTick] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 100);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setPhraseTick(0);
    const timer = window.setInterval(() => {
      setPhraseTick((n) => n + 1);
    }, 1700);
    return () => window.clearInterval(timer);
  }, [stage]);

  const activePhase = PROCESS_PHASES[activeIdx];
  const label = getPhaseTabLabel(activePhase, stage);
  const rotatingPhrase = activePhase.phrases[phraseTick % activePhase.phrases.length];
  const statusText = progress?.detail || rotatingPhrase;
  const elapsedLabel = `${(elapsedMs / 1000).toFixed(1)}s`;

  return (
    <div className="msg-assistant agent-progress-card" aria-live="polite">
      <div className="phase-status-row">
        <span className="phase-spinner" aria-hidden="true" />
        <span className="phase-subtitle">
          <strong>{label}</strong> · {statusText}...
        </span>
        <span className="phase-elapsed">{elapsedLabel}</span>
      </div>

      {progress?.streamingAnswer ? (
        <div className="streaming-answer-wrap">
          <AnswerText text={progress.streamingAnswer} />
          <span className="stream-cursor" aria-hidden="true" />
        </div>
      ) : progress?.streamingSql ? (
        <pre className="msg-sql streaming-sql">
          {progress.streamingSql}
          <span className="stream-cursor" aria-hidden="true" />
        </pre>
      ) : null}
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
  progress,
  profiles,
  activeProfileId,
  yoloMode,
  onSendQuestion,
  onCancelAgent,
  onApplySql,
  onApproveWrite,
  onClearChat,
  onHideAgent,
}: Props) {
  const [draft, setDraft] = useState("");
  const [openSql, setOpenSql] = useState<Record<string, boolean>>({});
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeProfile = profiles.find((p) => p.id === activeProfileId);
  const activeModelLabel = activeProfile ? activeProfile.label : "Default (.env)";

  const slashMatches = useMemo(() => {
    const trimmed = draft.trimStart();
    if (/^\/model\s+/i.test(trimmed)) {
      const needle = trimmed.replace(/^\/model\s+/i, "").toLowerCase();
      const opts: SlashCommandSpec[] = [
        { name: "/model default", usage: "/model default", description: "Server Default (.env)", takesArgs: false },
        ...profiles.map((p) => ({
          name: `/model ${p.label}`,
          usage: `/model ${p.label}`,
          description: p.model,
          takesArgs: false,
        })),
      ];
      return opts.filter(
        (o) => !needle || o.usage.toLowerCase().includes(needle) || o.description.toLowerCase().includes(needle),
      );
    }
    return filterSlashCommands(draft);
  }, [draft, profiles]);
  const showSlashMenu = !loading && !slashDismissed && slashMatches.length > 0;

  useEffect(() => {
    setSlashIndex(0);
    setSlashDismissed(false);
  }, [draft]);

  const applySlashChoice = (spec: SlashCommandSpec, runIfNoArgs: boolean) => {
    if (runIfNoArgs && !spec.takesArgs) {
      setDraft("");
      onSendQuestion(spec.name);
      return;
    }
    setDraft(`${spec.name} `);
    setSlashDismissed(true);
    textareaRef.current?.focus();
  };

  const toggleSql = (id: string) => {
    setOpenSql((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages, loading, progress]);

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
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {messages.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              onClick={onClearChat}
              data-tooltip="Clear chat history"
              data-tooltip-pos="bottom-end"
              aria-label="Clear chat"
            >
              <Trash2 size={13} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onHideAgent}
            data-tooltip="Hide AI Agent"
            data-tooltip-pos="bottom-end"
            aria-label="Hide AI Agent"
          >
            <PanelRightClose size={14} />
          </button>
        </div>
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
            <div className="starter-hints">
              <div className="starter-hints-title">SLASH COMMANDS</div>
              <div className="starter-hints-grid">
                {COMMAND_HINTS.map((hint) => (
                  <button
                    key={hint.cmd}
                    type="button"
                    className="hint-pill"
                    onClick={() => {
                      if (hint.cmd === "/model" || hint.cmd === "/schema" || hint.cmd === "/help") {
                        onSendQuestion(hint.cmd);
                      } else {
                        setDraft(`${hint.cmd} `);
                        textareaRef.current?.focus();
                      }
                    }}
                  >
                    <code>{hint.cmd}</code>
                    <span>{hint.label}</span>
                  </button>
                ))}
              </div>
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

        {loading && <AgentProcessingCard progress={progress} />}
      </div>

      <form
        className="agent-chatbox"
        onSubmit={(e) => {
          e.preventDefault();
          submitDraft();
        }}
      >
        {showSlashMenu && (
          <div className="slash-menu" role="listbox" aria-label="Slash commands">
            {slashMatches.map((spec, idx) => (
              <button
                key={spec.name}
                type="button"
                role="option"
                aria-selected={idx === slashIndex}
                className={`slash-item ${idx === slashIndex ? "active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySlashChoice(spec, true);
                }}
              >
                <span className="slash-usage">{spec.usage}</span>
                <span className="slash-desc">{spec.description}</span>
              </button>
            ))}
          </div>
        )}
        <div className="chatbox-shell">
          <textarea
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (showSlashMenu) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % slashMatches.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length);
                  return;
                }
                if (e.key === "Tab") {
                  e.preventDefault();
                  const choice = slashMatches[slashIndex];
                  if (choice) applySlashChoice(choice, false);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSlashDismissed(true);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  const choice = slashMatches[slashIndex];
                  if (choice && draft.trim() !== choice.name) {
                    applySlashChoice(choice, true);
                    return;
                  }
                  submitDraft();
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submitDraft();
              }
            }}
            placeholder="Ask AI Agent or type / for commands..."
            aria-label="Ask AI Agent"
            rows={2}
          />
          <div className="chatbox-foot">
            <span
              className={`mode-badge ${yoloMode ? "yolo" : "safe"}`}
              data-tooltip={
                yoloMode
                  ? `YOLO mode active (${activeModelLabel}) — type /yolo off to disable`
                  : `YOLO mode inactive (${activeModelLabel}) — type /yolo on to enable`
              }
              data-tooltip-pos="top"
            >
              <span className="mode-dot" aria-hidden="true" />
              <span>{yoloMode ? "YOLO: ON" : "YOLO: OFF"}</span>
            </span>
            {loading ? (
              <button type="button" className="btn-outline" onClick={onCancelAgent}>
                <Square size={11} />
                <span>Stop</span>
              </button>
            ) : (
              <button type="submit" className="btn-run" disabled={!draft.trim()}>
                <Send size={12} />
                <span>Send</span>
              </button>
            )}
          </div>
        </div>
      </form>
    </aside>
  );
}
