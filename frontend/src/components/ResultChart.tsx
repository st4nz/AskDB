import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AreaChart as AreaIcon, BarChart3, LineChart as LineIcon, PieChart as PieIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  buildChartData,
  chartSummary,
  formatAxisValue,
  formatLabel,
  formatValue,
  getNumericColumns,
  inferChartType,
  inferDimension,
  inferMetric,
  isCurrencyColumn,
  isDateColumn,
  truncate,
  type Aggregation,
  type ChartDatum,
  type ChartType,
} from "../chartData";

interface Props {
  columns: string[];
  rows: unknown[][];
}

const CHART_TYPES: { id: ChartType; label: string; Icon: LucideIcon }[] = [
  { id: "bar", label: "Bar", Icon: BarChart3 },
  { id: "line", label: "Line", Icon: LineIcon },
  { id: "area", label: "Area", Icon: AreaIcon },
  { id: "pie", label: "Pie", Icon: PieIcon },
];

const PIE_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
];

const AGGREGATIONS: { id: Aggregation; label: string }[] = [
  { id: "sum", label: "Sum" },
  { id: "avg", label: "Average" },
  { id: "count", label: "Count" },
];

interface TooltipItem {
  value?: number;
  payload?: ChartDatum;
}

function ChartTooltip({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: TooltipItem[];
  currency: boolean;
}) {
  const datum = payload?.[0]?.payload;
  if (!active || !datum) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{datum.label}</div>
      <div className="chart-tooltip-value">{formatValue(datum.value, currency)}</div>
      {datum.rows > 1 && <div className="chart-tooltip-meta">{datum.rows} rows</div>}
    </div>
  );
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

export function ResultChart({ columns, rows }: Props) {
  const [typeSel, setTypeSel] = useState<ChartType | null>(null);
  const [dimensionSel, setDimensionSel] = useState<number | null>(null);
  const [metricSel, setMetricSel] = useState<number | null>(null);
  const [aggregation, setAggregation] = useState<Aggregation>("sum");
  const reducedMotion = usePrefersReducedMotion();

  const columnKey = columns.join("\u0001");
  useEffect(() => {
    setTypeSel(null);
    setDimensionSel(null);
    setMetricSel(null);
    setAggregation("sum");
  }, [columnKey]);

  const numericColumns = useMemo(() => getNumericColumns(columns, rows), [columns, rows]);
  const metricIdx =
    metricSel !== null && numericColumns.includes(metricSel)
      ? metricSel
      : inferMetric(columns, rows);
  const dimensionIdx =
    dimensionSel !== null && dimensionSel >= 0 && dimensionSel < columns.length
      ? dimensionSel
      : inferDimension(columns, rows);
  const chartType = typeSel ?? inferChartType(columns, rows, dimensionIdx);
  const dateDimension = dimensionIdx >= 0 && isDateColumn(columns, rows, dimensionIdx);
  const currency = metricIdx >= 0 && isCurrencyColumn(columns[metricIdx]);

  const built = useMemo(
    () =>
      metricIdx < 0
        ? { data: [] as ChartDatum[], grouped: false, truncated: 0, totalGroups: 0, excluded: 0 }
        : buildChartData(columns, rows, {
            dimensionIdx,
            metricIdx,
            aggregation,
            chartType,
          }),
    [columns, rows, dimensionIdx, metricIdx, aggregation, chartType],
  );

  if (metricIdx < 0) {
    return <p className="chart-empty">This result has no numeric columns to plot.</p>;
  }

  const pieData = built.data.filter((datum) => datum.value > 0);
  const pieExcluded = built.data.length - pieData.length;
  const summary = chartSummary(
    chartType,
    dimensionIdx >= 0 ? (columns[dimensionIdx] ?? "row") : "row number",
    columns[metricIdx],
    built.data,
    currency,
  );
  const tooltip = <ChartTooltip currency={currency} />;
  const axisTick = { fill: "var(--text-muted)", fontSize: 11 };
  const axisLine = { stroke: "var(--border)" };
  const xAxis = (
    <XAxis
      dataKey="label"
      tick={axisTick}
      tickLine={false}
      axisLine={axisLine}
      interval="preserveStartEnd"
      minTickGap={12}
      tickFormatter={(value: unknown) => formatLabel(value, dateDimension)}
    />
  );
  const yAxis = (
    <YAxis
      width={54}
      tick={axisTick}
      tickLine={false}
      axisLine={axisLine}
      tickFormatter={(value: unknown) => formatAxisValue(Number(value), currency)}
    />
  );
  const grid = <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />;
  const tooltipCursor = { fill: "var(--accent-tint)" };
  const animation = reducedMotion ? false : true;

  const chart = (() => {
    if (built.data.length === 0) {
      return <p className="chart-empty">No numeric values to chart.</p>;
    }
    if (chartType === "pie") {
      if (pieData.length === 0) {
        return <p className="chart-empty">Pie charts need at least one positive value.</p>;
      }
      return (
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="label"
              innerRadius="42%"
              outerRadius="76%"
              paddingAngle={2}
              stroke="var(--bg)"
              strokeWidth={1}
              isAnimationActive={animation}
            >
              {pieData.map((datum, idx) => (
                <Cell key={datum.label} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip content={tooltip} />
            {pieData.length > 1 && (
              <Legend
                verticalAlign="bottom"
                iconType="circle"
                iconSize={8}
                formatter={(value: unknown) => truncate(String(value), 18)}
                wrapperStyle={{ fontSize: "var(--text-label)", color: "var(--text-secondary)" }}
              />
            )}
          </PieChart>
        </ResponsiveContainer>
      );
    }
    if (chartType === "line") {
      return (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={built.data} accessibilityLayer margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            {grid}
            {xAxis}
            {yAxis}
            <Tooltip content={tooltip} cursor={{ stroke: "var(--border-strong)" }} />
            <Line
              type="monotone"
              dataKey="value"
              stroke="var(--accent)"
              strokeWidth={2}
              dot={built.data.length <= 24 ? { r: 2.5, fill: "var(--accent)", strokeWidth: 0 } : false}
              activeDot={{ r: 4, stroke: "var(--bg)", strokeWidth: 2 }}
              isAnimationActive={animation}
            />
          </LineChart>
        </ResponsiveContainer>
      );
    }
    if (chartType === "area") {
      return (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={built.data} accessibilityLayer margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
            <defs>
              <linearGradient id="chart-area-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.42} />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            {grid}
            {xAxis}
            {yAxis}
            <Tooltip content={tooltip} cursor={{ stroke: "var(--border-strong)" }} />
            <Area
              type="monotone"
              dataKey="value"
              stroke="var(--accent)"
              strokeWidth={2}
              fill="url(#chart-area-fill)"
              dot={built.data.length <= 24 ? { r: 2.5, fill: "var(--accent)", strokeWidth: 0 } : false}
              isAnimationActive={animation}
            />
          </AreaChart>
        </ResponsiveContainer>
      );
    }
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={built.data} accessibilityLayer margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
          {grid}
          {xAxis}
          {yAxis}
          <Tooltip content={tooltip} cursor={tooltipCursor} />
          <Bar
            dataKey="value"
            fill="var(--accent)"
            radius={[4, 4, 0, 0]}
            maxBarSize={48}
            isAnimationActive={animation}
          />
        </BarChart>
      </ResponsiveContainer>
    );
  })();

  const dimensionLabel = dimensionIdx >= 0 ? (columns[dimensionIdx] ?? "row") : "row number";
  const captionParts = [`${columns[metricIdx]} by ${dimensionLabel}`];
  if (built.grouped) {
    const aggregationLabel = AGGREGATIONS.find((item) => item.id === aggregation)?.label ?? aggregation;
    captionParts.push(`${aggregationLabel.toLowerCase()} per ${dimensionLabel}`);
  }
  if (built.truncated > 0) {
    captionParts.push(`top ${built.data.length - 1} of ${built.totalGroups} groups + Other`);
  }
  if (chartType === "pie" && pieExcluded > 0) {
    captionParts.push(`${pieExcluded} non-positive ${pieExcluded === 1 ? "value" : "values"} excluded`);
  }
  if (built.excluded > 0) {
    captionParts.push(`${built.excluded} non-numeric rows skipped`);
  }

  return (
    <div className="chart-view">
      <div className="chart-toolbar">
        <div className="segmented chart-types" role="group" aria-label="Chart type">
          {CHART_TYPES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={chartType === id}
              title={`${label} chart`}
              onClick={() => setTypeSel(id)}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="chart-controls">
          <label className="chart-field">
            <span>Group by</span>
            <select
              className="chart-select"
              value={dimensionIdx}
              onChange={(event) => setDimensionSel(Number(event.target.value))}
            >
              <option value={-1}>Row #</option>
              {columns.map((column, idx) => (
                <option key={column + idx} value={idx}>
                  {column}
                </option>
              ))}
            </select>
          </label>
          <label className="chart-field">
            <span>Value</span>
            <select
              className="chart-select"
              value={metricIdx}
              onChange={(event) => setMetricSel(Number(event.target.value))}
            >
              {numericColumns.map((idx) => (
                <option key={idx} value={idx}>
                  {columns[idx]}
                </option>
              ))}
            </select>
          </label>
          <label className="chart-field">
            <span>Agg</span>
            <select
              className="chart-select"
              value={aggregation}
              onChange={(event) => setAggregation(event.target.value as Aggregation)}
            >
              {AGGREGATIONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="chart-canvas" role="img" aria-label={summary}>
        {chart}
      </div>

      <p className="chart-caption">{captionParts.join(" · ")}</p>
    </div>
  );
}
