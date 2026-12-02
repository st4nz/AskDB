import { useState } from "react";
import { ArrowLeft, Upload } from "lucide-react";

interface Props {
  onImportCsv: (tableName: string, csvText: string) => Promise<void>;
  onBackToBriefings: () => void;
}

export function CsvImportView({ onImportCsv, onBackToBriefings }: Props) {
  const [tableName, setTableName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const derived = file.name
      .replace(/\.csv$/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!tableName.trim()) {
      setTableName(derived || "imported_data");
    }
    const text = await file.text();
    setCsvText(text);
    const firstLine = text.split(/\r?\n/)[0] || "";
    setPreviewHeaders(
      firstLine
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean)
        .slice(0, 12),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tableName.trim() || !csvText.trim()) return;
    setImporting(true);
    setError(null);
    try {
      await onImportCsv(tableName.trim(), csvText);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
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
          <h2 className="subview-title">Import CSV Sandbox</h2>
        </div>
      </div>

      <form className="surface-card" style={{ maxWidth: 680 }} onSubmit={handleSubmit}>
        <p style={{ margin: "0 0 16px", color: "var(--text-secondary)" }}>
          Upload any CSV file (up to 5,000 rows). Column types are inferred automatically and an editable primary key is added so you can query or edit rows right away.
        </p>

        <div className="settings-grid">
          <label className="field">
            <span>CSV File</span>
            <input type="file" accept=".csv,text/csv" onChange={handleFile} required />
          </label>
          <label className="field">
            <span>Target Postgres Table Name</span>
            <input
              type="text"
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder="e.g. monthly_sales"
              required
            />
          </label>
        </div>

        {previewHeaders.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="panel-subhead" style={{ marginBottom: 6 }}>
              <span>Detected Columns</span>
            </div>
            <div className="chip-row">
              {previewHeaders.map((h) => (
                <span key={h} className="badge-pk">
                  {h}
                </span>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="error-card" style={{ marginTop: 14 }}>
            {error}
          </div>
        )}

        <div style={{ marginTop: 18 }}>
          <button
            type="submit"
            className="btn-primary-sm"
            disabled={importing || !csvText || !tableName.trim()}
          >
            <Upload size={14} />
            <span>{importing ? "Importing..." : "Import to Postgres"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
