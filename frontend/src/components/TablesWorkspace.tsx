import { useEffect, useState } from "react";
import { ArrowLeft, Eye, RefreshCw } from "lucide-react";
import { sampleColumn } from "../api";
import type { SchemaTable } from "../types";
import { TableViewer } from "./TableViewer";

interface Props {
  tables: SchemaTable[];
  loading: boolean;
  error: string | null;
  databaseUrl: string | null;
  selectedTableName: string | null;
  onSelectTable: (fullName: string) => void;
  onRefreshSchema: () => void;
  onOpenInSql: (table: SchemaTable) => void;
  onBackToBriefings: () => void;
}

export function TablesWorkspace({
  tables,
  loading,
  error,
  databaseUrl,
  selectedTableName,
  onSelectTable,
  onRefreshSchema,
  onOpenInSql,
  onBackToBriefings,
}: Props) {
  const [samples, setSamples] = useState<Record<string, string>>({});
  const activeTable =
    tables.find((t) => t.fullName === selectedTableName) ?? tables[0] ?? null;

  useEffect(() => {
    setSamples({});
  }, [activeTable?.fullName, databaseUrl]);

  const handleSample = async (table: SchemaTable, colName: string) => {
    const key = `${table.fullName}.${colName}`;
    setSamples((prev) => ({ ...prev, [key]: "Loading..." }));
    try {
      const res = await sampleColumn(table.fullName, colName, table.schema, 5, databaseUrl);
      setSamples((prev) => ({
        ...prev,
        [key]: res.samples.length ? res.samples.map((v) => JSON.stringify(v)).join(", ") : "(empty)",
      }));
    } catch (err) {
      setSamples((prev) => ({
        ...prev,
        [key]: err instanceof Error ? err.message : "Failed to sample",
      }));
    }
  };

  return (
    <div className="desk-container">
      <div className="subview-bar">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="btn-outline" onClick={onBackToBriefings}>
            <ArrowLeft size={14} />
            <span>Back to Briefings</span>
          </button>
          <h2 className="subview-title">Data Tables ({tables.length})</h2>
        </div>
        <button type="button" className="btn-outline" onClick={onRefreshSchema} disabled={loading}>
          <RefreshCw size={13} />
          <span>Reload Schema</span>
        </button>
      </div>

      {error && <div className="error-card">{error}</div>}

      {!loading && tables.length === 0 ? (
        <div className="surface-card">
          <p style={{ margin: 0, color: "var(--text-secondary)" }}>
            No tables found in this Postgres database. Use Import CSV to add data.
          </p>
        </div>
      ) : (
        <div className="tables-layout">
          <div className="table-picker-list">
            {tables.map((t) => (
              <button
                key={t.fullName}
                type="button"
                className={`table-picker-btn ${activeTable?.fullName === t.fullName ? "active" : ""}`}
                onClick={() => onSelectTable(t.fullName)}
              >
                <span>{t.fullName}</span>
                <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                  {t.columns.length} cols
                </span>
              </button>
            ))}

            {activeTable && (
              <div className="surface-card" style={{ marginTop: 10, padding: "14px" }}>
                <div className="panel-subhead" style={{ marginBottom: 8 }}>
                  <span>Columns &amp; Samples</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {activeTable.columns.map((col) => {
                    const key = `${activeTable.fullName}.${col.name}`;
                    return (
                      <div key={col.name}>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 6,
                            fontSize: "0.8rem",
                          }}
                        >
                          <span style={{ fontFamily: "var(--mono)", fontWeight: 600 }}>
                            {col.name}
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            {col.isPk && <span className="badge-pk">PK</span>}
                            {col.fkTarget && <span className="badge-fk">FK</span>}
                            <button
                              type="button"
                              className="btn-outline"
                              style={{ padding: "2px 6px" }}
                              title={`Sample ${col.name}`}
                              onClick={() => handleSample(activeTable, col.name)}
                            >
                              <Eye size={11} />
                            </button>
                          </span>
                        </div>
                        {samples[key] && (
                          <div
                            style={{
                              marginTop: 4,
                              padding: "4px 7px",
                              borderRadius: 5,
                              background: "var(--bg-subtle)",
                              fontFamily: "var(--mono)",
                              fontSize: "0.74rem",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {samples[key]}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="surface-card" style={{ padding: 0, overflow: "hidden" }}>
            {activeTable && (
              <TableViewer
                table={activeTable}
                databaseUrl={databaseUrl}
                onOpenInSql={onOpenInSql}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
