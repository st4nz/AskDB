export type ChartType = "bar" | "line" | "area" | "pie";
export type Aggregation = "sum" | "avg" | "count";

export interface ChartDatum {
  label: string;
  value: number;
  rows: number;
}

export interface ChartBuildResult {
  data: ChartDatum[];
  grouped: boolean;
  truncated: number;
  totalGroups: number;
  excluded: number;
}

const MAX_GROUPS = 12;
const DATE_NAME_HINT = /(date|time|day|week|month|quarter|year|created|updated|_at$)/i;
const CURRENCY_NAME_HINT = /(amount|total|revenue|spend|price|cost|sales|payment|fee|balance)/i;

export function isNumericValue(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function getNumericColumns(columns: string[], rows: unknown[][]): number[] {
  return columns
    .map((_, idx) => idx)
    .filter((idx) => rows.some((row) => isNumericValue(row[idx])));
}

function isDateValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (text.length < 8 || /^-?\d+(\.\d+)?$/.test(text)) return false;
  return !Number.isNaN(Date.parse(text));
}

export function isDateColumn(columns: string[], rows: unknown[][], idx: number): boolean {
  const values = rows
    .map((row) => row[idx])
    .filter((value) => value !== null && value !== undefined);
  if (values.length === 0) return false;
  const parsed = values.filter(isDateValue).length / values.length;
  return DATE_NAME_HINT.test(columns[idx]) || parsed >= 0.8;
}

export function inferDimension(columns: string[], rows: unknown[][]): number {
  const numeric = getNumericColumns(columns, rows);
  const dateIdx = columns.findIndex((_, idx) => isDateColumn(columns, rows, idx));
  if (dateIdx >= 0) return dateIdx;
  const textIdx = columns.findIndex((_, idx) => !numeric.includes(idx));
  return textIdx;
}

export function inferMetric(columns: string[], rows: unknown[][]): number {
  const numeric = getNumericColumns(columns, rows);
  if (numeric.length === 0) return -1;
  const currency = numeric.find((idx) => isCurrencyColumn(columns[idx]));
  if (currency !== undefined) return currency;
  return numeric[numeric.length - 1];
}

export function inferChartType(
  columns: string[],
  rows: unknown[][],
  dimensionIdx: number,
): ChartType {
  return dimensionIdx >= 0 && isDateColumn(columns, rows, dimensionIdx) ? "line" : "bar";
}

export function isCurrencyColumn(column: string): boolean {
  return CURRENCY_NAME_HINT.test(column);
}

function normalizeLabel(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

interface Accumulator {
  label: string;
  rawLabel: string;
  sum: number;
  count: number;
  rows: number;
}

function finalize(groups: Accumulator[], aggregation: Aggregation): ChartDatum[] {
  return groups.map((group) => ({
    label: group.label,
    value: aggregation === "avg" ? group.sum / Math.max(group.count, 1) : group.sum,
    rows: group.rows,
  }));
}

export function buildChartData(
  columns: string[],
  rows: unknown[][],
  options: {
    dimensionIdx: number;
    metricIdx: number;
    aggregation: Aggregation;
    chartType: ChartType;
  },
): ChartBuildResult {
  const { dimensionIdx, metricIdx, aggregation, chartType } = options;
  const groups = new Map<string, Accumulator>();
  let excluded = 0;

  rows.forEach((row, rowIdx) => {
    const metric = row[metricIdx];
    if (aggregation !== "count" && !isNumericValue(metric)) {
      excluded += 1;
      return;
    }
    const rawLabel = dimensionIdx >= 0 ? row[dimensionIdx] : `Row ${rowIdx + 1}`;
    const rawText = normalizeLabel(rawLabel);
    const key = `${rawText}\u0000${typeof rawLabel}`;
    const existing = groups.get(key);
    if (existing) {
      existing.rows += 1;
      existing.count += 1;
      existing.sum += aggregation === "count" ? 1 : (metric as number);
    } else {
      groups.set(key, {
        label: rawText,
        rawLabel: rawText,
        sum: aggregation === "count" ? 1 : (metric as number),
        count: 1,
        rows: 1,
      });
    }
  });

  const entries = [...groups.entries()].map(([key, group]) => ({ key, group }));
  const values = new Map(
    entries.map(({ key, group }) => [key, finalize([group], aggregation)[0]]),
  );
  const totalGroups = entries.length;
  const grouped = entries.some(({ group }) => group.rows > 1);

  if (chartType === "line" || chartType === "area") {
    const data = entries.map(({ key }) => values.get(key) as ChartDatum);
    if (dimensionIdx >= 0 && isDateColumn(columns, rows, dimensionIdx)) {
      data.sort((a, b) => Date.parse(a.label) - Date.parse(b.label));
    }
    return { data, grouped, truncated: 0, totalGroups, excluded };
  }

  entries.sort((a, b) => {
    const av = values.get(a.key) as ChartDatum;
    const bv = values.get(b.key) as ChartDatum;
    return bv.value - av.value;
  });
  if (entries.length <= MAX_GROUPS) {
    return {
      data: entries.map(({ key }) => values.get(key) as ChartDatum),
      grouped,
      truncated: 0,
      totalGroups,
      excluded,
    };
  }

  const kept = entries.slice(0, MAX_GROUPS - 1);
  const rest = entries.slice(MAX_GROUPS - 1);
  const other = rest.reduce<Accumulator>(
    (acc, { group }) => ({
      label: "Other",
      rawLabel: "Other",
      sum: acc.sum + group.sum,
      count: acc.count + group.count,
      rows: acc.rows + group.rows,
    }),
    { label: "Other", rawLabel: "Other", sum: 0, count: 0, rows: 0 },
  );

  return {
    data: [
      ...kept.map(({ key }) => values.get(key) as ChartDatum),
      finalize([other], aggregation)[0],
    ],
    grouped,
    truncated: rest.length,
    totalGroups,
    excluded,
  };
}

export function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatValue(value: number, currency = false): string {
  const rounded = Number.isInteger(value) ? value : Number(value.toFixed(2));
  const text = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
  }).format(rounded);
  return currency ? `$${text}` : text;
}

export function formatAxisValue(value: number, currency = false): string {
  const compact = formatCompact(value);
  return currency ? `$${compact}` : compact;
}

export function formatLabel(value: unknown, isDate: boolean): string {
  const text = normalizeLabel(value);
  if (!isDate) return truncate(text, 18);
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return truncate(text, 18);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: text.length > 12 ? "2-digit" : undefined,
  }).format(new Date(parsed));
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function chartSummary(
  chartType: ChartType,
  dimension: string,
  metric: string,
  data: ChartDatum[],
  currency: boolean,
): string {
  if (data.length === 0) return "Empty chart";
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const top = sorted[0];
  return `${chartType} chart of ${metric} by ${dimension}. ${data.length} ${
    data.length === 1 ? "group" : "groups"
  }, highest ${top.label} at ${formatValue(top.value, currency)}.`;
}
