import {
  Code2,
  Database,
  MessageSquareText,
  Network,
  Settings,
  Table2,
  Upload,
} from "lucide-react";
import type { BriefingEntry, WorkspaceSection } from "../types";

interface Props {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  briefings: BriefingEntry[];
  activeBriefingId: string | null;
  onSelectBriefing: (entry: BriefingEntry) => void;
  onClearBriefings: () => void;
  tableCount: number;
  dbLabel: string;
  statusState: "ok" | "busy" | "err";
  statusLabel: string;
}

export function NavigationRail({
  activeSection,
  onSelectSection,
  briefings,
  activeBriefingId,
  onSelectBriefing,
  onClearBriefings,
  tableCount,
  dbLabel,
  statusState,
  statusLabel,
}: Props) {
  return (
    <aside className="nav-rail" aria-label="Primary navigation">
      <div className="rail-head">
        <div className="rail-brand">
          <span className="rail-brand-mark" aria-hidden="true">
            <Database size={15} />
          </span>
          <h1>Text-to-SQL Analyst</h1>
        </div>
        <div className="rail-db-status" title={statusLabel}>
          <span className="rail-dot" data-state={statusState} aria-hidden="true" />
          <span>{dbLabel}</span>
        </div>
      </div>

      <div className="rail-scroll">
        <div>
          <button
            type="button"
            className={`rail-primary-btn ${activeSection === "briefings" ? "active" : ""}`}
            onClick={() => onSelectSection("briefings")}
          >
            <MessageSquareText size={16} />
            <span>Ask &amp; Briefings</span>
          </button>
        </div>

        <div>
          <div className="rail-group-head">
            <span>RECENT BRIEFINGS</span>
            {briefings.length > 0 && (
              <button type="button" className="rail-clear-btn" onClick={onClearBriefings}>
                Clear
              </button>
            )}
          </div>

          <div className="rail-history-list">
            {briefings.length === 0 ? (
              <div style={{ padding: "6px 10px", fontSize: "0.8rem", color: "var(--rail-muted)" }}>
                Asked questions appear here.
              </div>
            ) : (
              briefings.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-history-item ${
                    activeSection === "briefings" && item.id === activeBriefingId ? "active" : ""
                  }`}
                  onClick={() => onSelectBriefing(item)}
                >
                  <span className="rail-history-q">{item.question}</span>
                  <span className="rail-history-meta">
                    {item.requiresApproval
                      ? "Pending write approval"
                      : `${item.rows.length} rows · ${item.telemetry?.latency_ms ?? "—"} ms`}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      <nav className="rail-tools" aria-label="Secondary data tools">
        <div className="rail-group-head" style={{ paddingBottom: 4 }}>
          <span>DATA TOOLS</span>
        </div>
        <button
          type="button"
          className={`rail-tool-btn ${activeSection === "tables" ? "active" : ""}`}
          onClick={() => onSelectSection("tables")}
        >
          <span className="rail-tool-left">
            <Table2 size={15} />
            <span>Data Tables</span>
          </span>
          <span className="rail-badge">{tableCount}</span>
        </button>
        <button
          type="button"
          className={`rail-tool-btn ${activeSection === "diagram" ? "active" : ""}`}
          onClick={() => onSelectSection("diagram")}
        >
          <span className="rail-tool-left">
            <Network size={15} />
            <span>ER Relationship Map</span>
          </span>
        </button>
        <button
          type="button"
          className={`rail-tool-btn ${activeSection === "sql" ? "active" : ""}`}
          onClick={() => onSelectSection("sql")}
        >
          <span className="rail-tool-left">
            <Code2 size={15} />
            <span>SQL Workbench</span>
          </span>
        </button>
        <button
          type="button"
          className={`rail-tool-btn ${activeSection === "csv" ? "active" : ""}`}
          onClick={() => onSelectSection("csv")}
        >
          <span className="rail-tool-left">
            <Upload size={15} />
            <span>Import CSV</span>
          </span>
        </button>
        <button
          type="button"
          className={`rail-tool-btn ${activeSection === "settings" ? "active" : ""}`}
          onClick={() => onSelectSection("settings")}
        >
          <span className="rail-tool-left">
            <Settings size={15} />
            <span>Models &amp; DB Settings</span>
          </span>
        </button>
      </nav>
    </aside>
  );
}
