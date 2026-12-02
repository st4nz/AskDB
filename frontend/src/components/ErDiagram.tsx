import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, RotateCcw, Table2, ZoomIn, ZoomOut } from "lucide-react";
import type { SchemaTable } from "../types";

interface Props {
  tables: SchemaTable[];
  onOpenTable: (table: SchemaTable) => void;
  onBackToBriefings: () => void;
}

interface NodePos {
  x: number;
  y: number;
}

interface ErEdge {
  id: string;
  fromTable: string;
  fromColIdx: number;
  toTable: string;
  toColIdx: number;
}

const CARD_WIDTH = 252;
const HEADER_H = 38;
const ROW_H = 26;

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function initialPositions(tables: SchemaTable[]): Record<string, NodePos> {
  const cols = Math.max(2, Math.min(3, Math.ceil(Math.sqrt(tables.length))));
  const out: Record<string, NodePos> = {};
  tables.forEach((t, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    out[t.fullName] = { x: 40 + col * 330, y: 40 + row * 240 };
  });
  return out;
}

function parseFkTarget(fkTarget: string): { table: string; column: string } | null {
  const parts = fkTarget.split(".");
  if (parts.length < 3) return null;
  return { table: `${parts[0]}.${parts[1]}`, column: parts.slice(2).join(".") };
}

function computeEdgePath(edge: ErEdge, positions: Record<string, NodePos>): string | null {
  const srcPos = positions[edge.fromTable];
  const dstPos = positions[edge.toTable];
  if (!srcPos || !dstPos) return null;

  const srcY = srcPos.y + HEADER_H + edge.fromColIdx * ROW_H + ROW_H / 2;
  const dstY = dstPos.y + HEADER_H + edge.toColIdx * ROW_H + ROW_H / 2;
  const goRight = srcPos.x + CARD_WIDTH / 2 <= dstPos.x + CARD_WIDTH / 2;
  const x1 = goRight ? srcPos.x + CARD_WIDTH : srcPos.x;
  const x2 = goRight ? dstPos.x : dstPos.x + CARD_WIDTH;
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${srcY} C ${goRight ? x1 + dx : x1 - dx} ${srcY}, ${goRight ? x2 - dx : x2 + dx} ${dstY}, ${x2} ${dstY}`;
}

function buildStandaloneSvg(
  tables: SchemaTable[],
  positions: Record<string, NodePos>,
  edges: ErEdge[],
): { svg: string; width: number; height: number } {
  const pad = 40;
  let maxX = 480;
  let maxY = 300;
  tables.forEach((t) => {
    const pos = positions[t.fullName] ?? { x: 40, y: 40 };
    const h = HEADER_H + t.columns.length * ROW_H + 10;
    maxX = Math.max(maxX, pos.x + CARD_WIDTH + pad);
    maxY = Math.max(maxY, pos.y + h + pad);
  });

  const paths = edges
    .map((e) => computeEdgePath(e, positions))
    .filter((d): d is string => d !== null)
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="#a35208" stroke-width="2" marker-end="url(#er-arrow)" opacity="0.9"/>`,
    )
    .join("");

  const nodes = tables
    .map((t) => {
      const pos = positions[t.fullName] ?? { x: 40, y: 40 };
      const cardH = HEADER_H + t.columns.length * ROW_H + 6;
      const rows = t.columns
        .map((c, idx) => {
          const y = pos.y + HEADER_H + idx * ROW_H + 17;
          const badge = c.isPk ? "PK " : c.fkTarget ? "FK " : "";
          const badgeColor = c.isPk ? "#2b5b4e" : "#a35208";
          return `
            <text x="${pos.x + 12}" y="${y}" fill="#162026" font-family="ui-monospace, Menlo, monospace" font-size="12">${escapeXml(c.name)}</text>
            <text x="${pos.x + CARD_WIDTH - 12}" y="${y}" text-anchor="end" fill="#5d6b74" font-family="ui-monospace, Menlo, monospace" font-size="11">
              ${badge ? `<tspan fill="${badgeColor}" font-weight="700">${badge}</tspan>` : ""}${escapeXml(c.dataType)}
            </text>
          `;
        })
        .join("");

      return `
        <g>
          <rect x="${pos.x}" y="${pos.y}" width="${CARD_WIDTH}" height="${cardH}" rx="9" fill="#ffffff" stroke="#c5bcad"/>
          <rect x="${pos.x}" y="${pos.y}" width="${CARD_WIDTH}" height="${HEADER_H}" rx="9" fill="#1b262c"/>
          <rect x="${pos.x}" y="${pos.y + HEADER_H - 9}" width="${CARD_WIDTH}" height="9" fill="#1b262c"/>
          <text x="${pos.x + 12}" y="${pos.y + 24}" fill="#f7f4ee" font-family="ui-monospace, Menlo, monospace" font-size="13" font-weight="600">${escapeXml(t.fullName)}</text>
          ${rows}
        </g>
      `;
    })
    .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}">
    <defs>
      <marker id="er-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#a35208"/>
      </marker>
    </defs>
    <rect width="100%" height="100%" fill="#f7f4ee"/>
    ${paths}
    ${nodes}
  </svg>`;
  return { svg, width: maxX, height: maxY };
}

export function ErDiagram({ tables, onOpenTable, onBackToBriefings }: Props) {
  const [positions, setPositions] = useState<Record<string, NodePos>>(() => initialPositions(tables));
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setPositions((prev) => {
      const defaults = initialPositions(tables);
      const merged: Record<string, NodePos> = {};
      tables.forEach((t) => {
        merged[t.fullName] = prev[t.fullName] ?? defaults[t.fullName];
      });
      return merged;
    });
  }, [tables]);

  const edges = useMemo(() => {
    const tableMap = new Map(tables.map((t) => [t.fullName, t]));
    const list: ErEdge[] = [];
    tables.forEach((src) => {
      src.columns.forEach((col, colIdx) => {
        if (!col.fkTarget) return;
        const parsed = parseFkTarget(col.fkTarget);
        if (!parsed) return;
        const dst = tableMap.get(parsed.table);
        if (!dst) return;
        const toColIdx = Math.max(0, dst.columns.findIndex((c) => c.name === parsed.column));
        list.push({
          id: `${src.fullName}.${col.name}->${parsed.table}.${parsed.column}`,
          fromTable: src.fullName,
          fromColIdx: colIdx,
          toTable: dst.fullName,
          toColIdx,
        });
      });
    });
    return list;
  }, [tables]);

  const startDragNode = (tableName: string, startEvent: React.PointerEvent) => {
    if ((startEvent.target as HTMLElement).closest("button")) return;
    startEvent.preventDefault();
    const origin = positions[tableName] ?? { x: 40, y: 40 };
    const startX = startEvent.clientX;
    const startY = startEvent.clientY;
    const onMove = (ev: PointerEvent) => {
      setPositions((prev) => ({
        ...prev,
        [tableName]: {
          x: Math.max(12, Math.round(origin.x + (ev.clientX - startX) / zoom)),
          y: Math.max(12, Math.round(origin.y + (ev.clientY - startY) / zoom)),
        },
      }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleExportPng = () => {
    if (tables.length === 0) return;
    const { svg, width, height } = buildStandaloneSvg(tables, positions, edges);
    const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement("a");
          a.href = pngUrl;
          a.download = "er-diagram.png";
          a.click();
          URL.revokeObjectURL(pngUrl);
        }, "image/png");
      }
      URL.revokeObjectURL(svgUrl);
    };
    img.onerror = () => URL.revokeObjectURL(svgUrl);
    img.src = svgUrl;
  };

  return (
    <div className="desk-container">
      <div className="subview-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="btn-outline" onClick={onBackToBriefings}>
            <ArrowLeft size={14} />
            <span>Back to Briefings</span>
          </button>
          <h2 className="subview-title">
            ER Relationship Map ({tables.length} tables · {edges.length} links)
          </h2>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn-outline"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
            aria-label="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <span style={{ fontFamily: "var(--mono)", fontSize: "0.78rem", color: "var(--text-muted)" }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn-outline"
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
            aria-label="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={() => {
              setZoom(1);
              setPositions(initialPositions(tables));
            }}
          >
            <RotateCcw size={13} />
            <span>Reset</span>
          </button>
          <button
            type="button"
            className="btn-primary-sm"
            disabled={tables.length === 0}
            onClick={handleExportPng}
          >
            <Download size={13} />
            <span>Export PNG</span>
          </button>
        </div>
      </div>

      <div className="er-canvas">
        {tables.length === 0 ? (
          <p style={{ padding: 20, color: "var(--text-muted)" }}>No tables found in connected schema.</p>
        ) : (
          <div className="er-stage" style={{ transform: `scale(${zoom})`, transformOrigin: "0 0" }}>
            <svg className="er-svg" width="1500" height="1000" aria-hidden="true">
              <defs>
                <marker
                  id="er-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--warn)" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const pathD = computeEdgePath(edge, positions);
                if (!pathD) return null;
                return (
                  <path
                    key={edge.id}
                    d={pathD}
                    fill="none"
                    stroke="var(--warn)"
                    strokeWidth="2"
                    markerEnd="url(#er-arrow)"
                    opacity="0.88"
                  />
                );
              })}
            </svg>

            {tables.map((table) => {
              const pos = positions[table.fullName] ?? { x: 40, y: 40 };
              return (
                <div
                  key={table.fullName}
                  className="er-node"
                  style={{ left: pos.x, top: pos.y, width: CARD_WIDTH }}
                >
                  <div className="er-node-head" onPointerDown={(e) => startDragNode(table.fullName, e)}>
                    <span className="er-node-title">{table.fullName}</span>
                    <button
                      type="button"
                      className="rail-clear-btn"
                      title={`Open ${table.fullName}`}
                      onClick={() => onOpenTable(table)}
                    >
                      <Table2 size={13} />
                    </button>
                  </div>
                  <div>
                    {table.columns.map((col) => (
                      <div key={col.name} className="er-col-row">
                        <span className="er-col-name">{col.name}</span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          {col.isPk && <span className="badge-pk">PK</span>}
                          {col.fkTarget && <span className="badge-fk">FK</span>}
                          <span style={{ fontFamily: "var(--mono)", color: "var(--text-muted)" }}>
                            {col.dataType}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
