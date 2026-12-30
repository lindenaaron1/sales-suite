import { useMemo } from 'react';
import type { FieldValue } from '../../../../../packages/platform/src/contracts';
import type { ReportChart, ReportChartTable } from '../../../../../packages/platform/src/reports/result';
import { moneySign } from '../../../lib/money';
import { BarChart, DonutChart, formatShort, FunnelChart, GaugeChart, LineChart, MetricChart, RANGE_COLORS, ScatterChart, type ChartPick, type PaletteName } from '../../../ui';
import { paletteOf } from '../model/chart';
import { totalText } from './numbers';

/** The group behind the part of a chart that was pressed. */
export interface Picked { readonly value: FieldValue; readonly label: string }
export interface ChartViewProps {
  readonly chart: ReportChart;
  readonly height?: number;
  /** Default: the chart's own, else that of reports. */
  readonly palette?: PaletteName;
  readonly theme?: 'light' | 'dark';
  /** "Enable table equivalent for screen reader users". */
  readonly asTable?: boolean;
  /** Leaves out title, subtitle and footer: a widget draws its own. */
  readonly bare?: boolean;
  readonly onPick?: (picked: Picked) => void;
}

/** The shares of every category in its own total, for a chart stacked to 100%. */
export const shares = (series: ReportChart['series']): (number | null)[][] => {
  const sums = (series[0]?.values ?? []).map((_, i) => series.reduce((sum, s) => sum + Math.abs(s.values[i] ?? 0), 0));
  return series.map((s) => s.values.map((v, i) => (v === null || !sums[i] ? null : (v / sums[i]) * 100)));
};

/** The names of the bars, each once: a chart tells by its name which one was pressed, and two accounts may have the same. */
export function distinct(labels: readonly string[]): string[] {
  const given = new Set(labels);
  const used = new Set<string>();
  return labels.map((label) => {
    let name = label;
    for (let n = 2; used.has(name); n++) if (!given.has(`${label} (${n})`)) name = `${label} (${n})`;
    used.add(name);
    return name;
  });
}

/** What the numbers of a chart are written as: short words on an axis, and beside a mark the server's own text where it gave one. */
export function writer(chart: ReportChart): { readonly axis: (n: number) => string; readonly short: (n: number) => string; readonly full: (n: number) => string } {
  const known = new Map<number, string>();
  for (const s of chart.series) s.values.forEach((v, i) => { if (v !== null && s.labels[i]) known.set(v, s.labels[i]!); });
  if (chart.total.value !== null) known.set(chart.total.value, chart.total.label);
  const sign = chart.valueType === 'percent' ? '%' : '';
  const axis = (n: number): string => `${formatShort(n, chart.valueType === 'currency' ? moneySign() : '')}${sign}`;
  return { axis, short: (n) => known.get(n) ?? axis(n), full: (n) => totalText(n, chart.valueType) };
}

/** A chart, a number, a gauge or a table as the report engine answers it. */
export function ChartView({ chart, height = 260, palette = paletteOf(chart.palette, 'report'), theme = chart.theme ?? 'light', asTable, bare, onPick }: ChartViewProps) {
  const { axis, short, full } = useMemo(() => writer(chart), [chart]);
  const { kind, categories, series, show, total } = chart;
  const names = distinct(categories.map((c) => c.label));
  const pick = onPick && ((p: ChartPick) => { const found = categories[names.indexOf(p.category)]; if (found && !found.rest) onPick(found); });
  const words = bare ? {} : { title: chart.title ?? undefined, subtitle: chart.subtitle ?? undefined, footer: chart.footer ?? undefined };
  const shared = { ...words, height, palette, theme, asTable, legend: chart.legend, showValues: show.values, format: short, formatAxis: axis, formatFull: full, onPick: pick };
  const top = chart.range?.max ?? Math.max(1, (total.value ?? 0) * 2);
  const usual = [RANGE_COLORS.low, RANGE_COLORS.middle, RANGE_COLORS.high];
  const ranges = chart.ranges?.length ? chart.ranges.map((r, i) => ({ to: r.to ?? Math.max(top, total.value ?? 0) + 1, color: r.color ?? usual[Math.min(i, 2)]! })) : undefined;

  if (kind === 'metric') return <MetricChart {...words} value={bare ? total.value : total.value ?? 0} ranges={ranges} height={height} theme={theme} format={() => (total.value === null ? short(0) : total.label)} />;
  if (kind === 'gauge') return <GaugeChart {...shared} value={total.value ?? 0} min={chart.range?.min} max={chart.range?.max} ranges={ranges} valueLabel={chart.valueLabel} />;
  if (kind === 'table') return chart.table ? <WidgetTable table={chart.table} /> : null;
  if (kind === 'scatter') return <ScatterChart {...shared} points={(chart.points ?? []).map((p) => ({ label: p.label, x: p.x, y: p.y, group: p.group ?? undefined }))} xLabel={chart.xLabel} yLabel={chart.valueLabel} />;
  if (kind === 'donut' || kind === 'pie' || kind === 'funnel') {
    const slices = names.map((name, i) => ({ name, value: series[0]?.values[i] ?? 0 }));
    const sum = slices.reduce((a, s) => a + Math.max(0, s.value), 0);
    // The ring writes its total in the middle with the same function as its slices.
    const text = (n: number): string => (n === sum && kind !== 'funnel' ? (show.total ? short(n) : '') : [show.values ? short(n) : '', show.percentages && sum > 0 ? `${((n / sum) * 100).toFixed(1).replace(/\.0$/, '')}%` : ''].filter(Boolean).join(' '));
    const Chart = kind === 'funnel' ? FunnelChart : DonutChart;
    return <Chart {...shared} showValues={show.values || show.percentages} format={text} slices={slices} valueLabel={chart.valueLabel} groupLabel={chart.categoryLabel ?? undefined} />;
  }
  const isFull = chart.stacked === 'full';
  const values = isFull ? shares(series) : series.map((s) => s.values);
  const percent = (n: number): string => `${Math.round(n * 10) / 10}%`;
  const axes = {
    ...shared, ...(isFull && { format: percent, formatAxis: percent, formatFull: percent }), categories: names, series: series.map((s, i) => ({ name: s.label, values: values[i]! })), categoryLabel: chart.categoryLabel ?? undefined, valueLabel: chart.valueLabel,
    reference: chart.reference === null ? undefined : { value: chart.reference },
  };
  return kind === 'line' ? <LineChart {...axes} /> : <BarChart {...axes} direction={kind === 'column' ? 'column' : 'bar'} stacked={chart.stacked !== 'none'} />;
}

/** The table of a dashboard. */
export function WidgetTable({ table, href }: { readonly table: ReportChartTable; readonly href?: (recordId: string) => string | null }) {
  const number = (type: string): string | undefined => (['currency', 'percent', 'number', 'double', 'int'].includes(type) ? 'rp-number' : undefined);
  return (
    <div className="rp-widget-table">
      <table>
        <thead><tr>{table.columns.map((c) => <th key={c.name} scope="col" className={number(c.type)}>{c.label}</th>)}</tr></thead>
        <tbody>
          {table.rows.map((r, i) => (
            <tr key={i}>{r.cells.map((c, n) => { const to = n === 0 && r.recordId && href ? href(r.recordId) : null; return <td key={n} className={number(table.columns[n]?.type ?? '')} title={c.label}>{to ? <a href={to}>{c.label}</a> : c.label}</td>; })}</tr>
          ))}
        </tbody>
        {table.totals.some((t) => t !== null) ? <tfoot><tr>{table.totals.map((t, i) => <td key={i} className={number(table.columns[i]?.type ?? '')}>{t}</td>)}</tr></tfoot> : null}
      </table>
    </div>
  );
}
