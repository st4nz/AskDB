import { useEffect, useMemo, useState } from "react";
import { RotateCcw, Table2, ZoomIn, ZoomOut } from "lucide-react";
import type { SchemaTable } from "../types";

interface Props {
  tables: SchemaTable[];
  onOpenTable: (table: SchemaTable) => void;
}

interface NodePos {
  x: number;
  y: number;
}

const CARD_WIDTH = 248;
const HEADER_H = 38;
const ROW_H = 26;

function initialPositions(tables: SchemaTable[]): Record<string, NodePos> {
  const cols = Math.max(2, Math.min(3, Math.ceil(Math.sqrt(tables.length))));
  const out: Record<string, NodePos> = {};
  tables.forEach((t, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    out[t.fullName] = { x: 40 + col * 320, y: 40 + row * 240 };
  });
  return out;
}

function parseFkTarget(fkTarget: string): { table: string; column: string } | null {
  const parts = fkTarget.split(".");
  if (parts.length < 3) return null;
  return {
    table: `${parts[0]}.${parts[1]}`,
    column: parts.slice(2).join("."),
  };
}

export function ErDiagram({ tables, onOpenTable }: Props) {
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
    const list: {
      id: string;
      fromTable: string;
      fromColIdx: number;
      toTable: string;
      toColIdx: number;
      label: string;
    }[] = [];

    tables.forEach((src) => {
      src.columns.forEach((col, colIdx) => {
        if (!col.fkTarget) return;
        const parsed = parseFkTarget(col.fkTarget);
        if (!parsed) return;
        const dst = tableMap.get(parsed.table);
        if (!dst) return;
        const toColIdx = Math.max(
          0,
          dst.columns.findIndex((c) => c.name === parsed.column),
        );
        list.push({
          id: `${src.fullName}.${col.name}->${parsed.table}.${parsed.column}`,
          fromTable: src.fullName,
          fromColIdx: colIdx,
          toTable: dst.fullName,
          toColIdx,
          label: `${col.name} → ${parsed.column}`,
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
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      setPositions((prev) => ({
        ...prev,
        [tableName]: {
          x: Math.max(12, Math.round(origin.x + dx)),
          y: Math.max(12, Math.round(origin.y + dy)),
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

  return (
    <div className="er-wrapper">
      <div className="results-head">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="results-title">
            ER SCHEMA DIAGRAM ({tables.length} tables · {edges.length} relationships)
          </span>
          <span className="text-meta-mono">Drag tables to arrange</span>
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
          <span className="text-meta-mono">{Math.round(zoom * 100)}%</span>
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
            <span>Reset Layout</span>
          </button>
        </div>
      </div>

      <div className="er-canvas-scroll">
        {tables.length === 0 ? (
          <p className="text-muted-note" style={{ padding: 20 }}>
            No tables found in connected schema.
          </p>
        ) : (
          <div
            className="er-stage"
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: "0 0",
            }}
          >
            <svg className="er-svg" width="1600" height="1200" aria-hidden="true">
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
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--fk)" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const srcPos = positions[edge.fromTable];
                const dstPos = positions[edge.toTable];
                if (!srcPos || !dstPos) return null;

                const srcY = srcPos.y + HEADER_H + edge.fromColIdx * ROW_H + ROW_H / 2;
                const dstY = dstPos.y + HEADER_H + edge.toColIdx * ROW_H + ROW_H / 2;

                const goRight = srcPos.x + CARD_WIDTH / 2 <= dstPos.x + CARD_WIDTH / 2;
                const x1 = goRight ? srcPos.x + CARD_WIDTH : srcPos.x;
                const x2 = goRight ? dstPos.x : dstPos.x + CARD_WIDTH;
                const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
                const c1x = goRight ? x1 + dx : x1 - dx;
                const c2x = goRight ? x2 - dx : x2 + dx;

                return (
                  <g key={edge.id}>
                    <path
                      d={`M ${x1} ${srcY} C ${c1x} ${srcY}, ${c2x} ${dstY}, ${x2} ${dstY}`}
                      fill="none"
                      stroke="var(--fk)"
                      strokeWidth="1.8"
                      markerEnd="url(#er-arrow)"
                      opacity="0.85"
                    />
                  </g>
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
                  <div
                    className="er-node-head"
                    onPointerDown={(e) => startDragNode(table.fullName, e)}
                  >
                    <span className="er-node-title">{table.fullName}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      title={`Open ${table.fullName}`}
                      aria-label={`Open ${table.fullName}`}
                      onClick={() => onOpenTable(table)}
                    >
                      <Table2 size={12} />
                    </button>
                  </div>

                  <div className="er-node-cols">
                    {table.columns.map((col) => (
                      <div key={col.name} className="er-col-row">
                        <span className="er-col-name">{col.name}</span>
                        <span className="col-meta">
                          {col.isPk && <span className="badge-pk">PK</span>}
                          {col.fkTarget && <span className="badge-fk">FK</span>}
                          <span>{col.dataType}</span>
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
