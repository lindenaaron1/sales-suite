import { number, objects, text, type ChartItem } from './body.js';
import { formatUnits, type NumberKind } from './format.js';
import type { Grouping } from './groupings.js';
import type { ReportChart, ReportChartKind, ReportChartSeries, ReportChartTable } from './result.js';
import { compareValues, type GroupNode, type Totals } from './totals.js';

/** One number a chart shows, for any group (null: over everything). */
export interface ChartNumber {
  readonly label: string;
  readonly kind: NumberKind;
  at(node: GroupNode | null): { readonly value: number | null; readonly label: string };
}

export interface ChartInput {
  readonly item: ChartItem;
  /** Empty for a metric, a gauge and a table; else the categories, and the series when there are two. */
  readonly groupings: readonly Grouping[];
  readonly totals: Totals;
  readonly numbers: readonly ChartNumber[];
  /** On a dashboard numbers are written in the widget's Display Units; a report's own chart shows them in full. */
  readonly onDashboard: boolean;
  readonly table?: ReportChartTable;
  /** The report behind a widget. */
  readonly report?: string;
}

/** Groups this small go into one "Others" slice, when the chart asks for it. */
const SMALL_SHARE = 0.03;

/** From the names in designs: `HorizontalBarStackedTo100` of a report, `ColumnGrouped` or `Donut` of a dashboard. */
export function chartKind(type: string): { readonly kind: ReportChartKind; readonly stacked: ReportChart['stacked']; readonly cumulative: boolean } | null {
  const name = type.toLowerCase();
  const kinds: readonly (readonly [RegExp, ReportChartKind])[] = [
    [/table/, 'table'], [/metric/, 'metric'], [/gauge/, 'gauge'], [/funnel/, 'funnel'], [/donut/, 'donut'], [/pie/, 'pie'], [/scatter/, 'scatter'], [/column/, 'column'], [/bar/, 'bar'], [/line/, 'line'],
  ];
  const kind = kinds.find(([pattern]) => pattern.test(name))?.[1];
  return kind ? { kind, stacked: name.includes('100') ? 'full' : name.includes('stacked') ? 'stacked' : 'none', cumulative: name.includes('cumulative') } : null;
}

export function drawChart(input: ChartInput): ReportChart {
  const { item: { type, raw }, groupings, totals, numbers, onDashboard } = input;
  const { kind, stacked, cumulative } = chartKind(type) ?? { kind: 'bar' as const, stacked: 'none' as const, cumulative: false };
  const main = numbers[0]!;
  const units = onDashboard ? text(raw['displayUnits']) : null;
  const written = (n: ChartNumber, node: GroupNode | null): { value: number | null; label: string } => {
    const { value, label } = n.at(node);
    return { value, label: value !== null && onDashboard ? formatUnits(value, n.kind, units, number(raw['decimalPrecision'])) : label };
  };

  const groups = kind === 'metric' || kind === 'gauge' || kind === 'table' ? [] : ordered(totals.down, main, text(raw['sortBy']));
  const most = number(raw['maxValuesDisplayed']);
  const shown = most !== null && most > 0 ? groups.slice(0, most) : groups;
  const isSliced = kind === 'donut' || kind === 'pie' || kind === 'funnel';
  // A slice is a whole group, also of a report that has a second one.
  const bySecond = groupings.length > 1 && !isSliced;
  const slices = isSliced && raw['expandOthers'] === false ? combined(shown, groups.slice(shown.length), main) : null;
  const categories = slices ? slices.map(({ node }) => (node ? { label: node.label, value: node.written } : { label: 'Others', value: null, rest: true as const })) : shown.map((n) => ({ label: n.label, value: n.written }));

  let series: ReportChartSeries[];
  if (slices) {
    const label = (value: number): string => formatUnits(value, main.kind, onDashboard ? units : 'Integer', number(raw['decimalPrecision']));
    series = [{ name: '0', label: main.label, values: slices.map((s) => s.value), labels: slices.map((s) => (s.node ? written(main, s.node).label : label(s.value))) }];
  } else if (bySecond) {
    series = secondGroups(shown, groupings[1]!).map((second, i) => {
      const cells = shown.map((n) => { const child = n.children.find((c) => compareValues(c.value, second.value) === 0); return child ? written(main, child) : { value: null, label: '' }; });
      return { name: String(i), label: second.label, values: cells.map((c) => c.value), labels: cells.map((c) => c.label) };
    });
  } else {
    series = groupings.length === 0 && groups.length === 0 ? [] : numbers.map((n, i) => {
      const cells = shown.map((g) => written(n, g));
      return { name: String(i), label: n.label, values: cells.map((c) => c.value), labels: cells.map((c) => c.label) };
    });
  }
  if (cumulative) series = series.map((s) => running(s, main.kind, units, onDashboard));

  const min = number(raw['gaugeMin']);
  const max = number(raw['gaugeMax']);
  const legend = text(raw['legendPosition'])?.toLowerCase();
  return {
    kind, stacked, cumulative, title: text(raw['title']) ?? text(raw['header']), subtitle: text(raw['subtitle']), footer: text(raw['footer']),
    categoryLabel: groupings[0]?.field.label ?? null, seriesLabel: isSliced ? null : groupings[1]?.field.label ?? null, valueLabel: main.label, valueType: main.kind,
    categories, series, total: written(main, null), hiddenCategories: slices ? 0 : groups.length - shown.length,
    ...(kind === 'scatter' && scatter(input, shown)), ...((kind === 'metric' || kind === 'gauge') && { ranges: ranges(raw) }),
    ...(kind === 'gauge' && { range: { min: min ?? 0, max: max ?? Math.max(1, (written(main, null).value ?? 0) * 2) } }), ...(input.table && { table: input.table }),
    show: { values: raw['showValues'] === true, percentages: raw['showPercentage'] === true, total: raw['showTotal'] === true },
    legend: legend === 'bottom' ? 'bottom' : legend === 'none' || legend === 'hide' || legend === 'onchart' ? 'none' : 'right',
    reference: number(raw['referenceLine']), palette: text(raw['palette']), theme: text(raw['theme'])?.toLowerCase() === 'dark' ? 'dark' : text(raw['theme']) ? 'light' : null,
    link: text(raw['customLink']) ?? text(raw['drillDownUrl']), report: input.report ?? null,
  };
}

function ordered(groups: readonly GroupNode[], main: ChartNumber, sortBy: string | null): readonly GroupNode[] {
  const match = /^Row(Label|Value)(Ascending|Descending)$/i.exec(sortBy ?? '');
  if (!match) return groups;
  const turn = match[2]!.toLowerCase() === 'descending' ? -1 : 1;
  const rank = (n: GroupNode) => (match[1]!.toLowerCase() === 'value' ? main.at(n).value : n.sort);
  return [...groups].sort((a, b) => compareValues(rank(a), rank(b)) * turn || a.index - b.index);
}

function secondGroups(groups: readonly GroupNode[], grouping: Grouping): GroupNode[] {
  const found = new Map<string, GroupNode>();
  for (const child of groups.flatMap((g) => g.children)) if (!found.has(String(child.value))) found.set(String(child.value), child);
  return [...found.values()].sort((a, b) => compareValues(a.sort, b.sort) * (grouping.descending ? -1 : 1));
}

/** `left`: the groups beyond the most a chart shows. */
function combined(groups: readonly GroupNode[], left: readonly GroupNode[], main: ChartNumber): { readonly node: GroupNode | null; readonly value: number }[] {
  const all = groups.map((node) => ({ node, value: main.at(node).value ?? 0 }));
  const rest = left.reduce((sum, node) => sum + (main.at(node).value ?? 0), 0);
  const total = all.reduce((sum, s) => sum + s.value, rest);
  const small = all.filter((s) => s.value <= total * SMALL_SHARE);
  if (small.length + left.length < 2) return left.length === 0 ? all : [...all, { node: null, value: rest }];
  return [...all.filter((s) => !small.includes(s)), { node: null, value: small.reduce((sum, s) => sum + s.value, rest) }];
}

function running(series: ReportChartSeries, kind: NumberKind, units: string | null, onDashboard: boolean): ReportChartSeries {
  let sum = 0;
  const values = series.values.map((v) => (sum += v ?? 0));
  return { ...series, values, labels: values.map((v) => formatUnits(v, kind, onDashboard ? units : 'Integer', null)) };
}

function scatter({ item, groupings, numbers }: ChartInput, groups: readonly GroupNode[]): Pick<ReportChart, 'points' | 'xLabel' | 'valueLabel'> {
  const axes = objects(item.raw['chartSummaries'] ?? item.raw['chartSummary']).map((s) => text(s['axisBinding'])?.toLowerCase());
  const onX = Math.max(axes.indexOf('x'), 0);
  const x = numbers[onX]!;
  const y = numbers.find((_, i) => i !== onX) ?? x;
  // With a second grouping there is one dot for each pair, coloured by the first.
  const dots = groupings.length > 1 ? groups.flatMap((g) => g.children.map((c) => ({ node: c, group: g.label }))) : groups.map((node) => ({ node, group: null }));
  return {
    xLabel: x.label, valueLabel: y.label,
    points: dots.flatMap(({ node, group }) => {
      const [across, up] = [x.at(node).value, y.at(node).value];
      return across === null || up === null ? [] : [{ label: node.label, group, x: across, y: up }];
    }),
  };
}

/** A design keeps two breakpoints and the three colours around them. */
function ranges(raw: ChartItem['raw']): NonNullable<ReportChart['ranges']> {
  const points = [number(raw['indicatorBreakpoint1']), number(raw['indicatorBreakpoint2'])];
  const colors = [text(raw['indicatorLowColor']), text(raw['indicatorMiddleColor']), text(raw['indicatorHighColor'])];
  if (points.every((p) => p === null) && colors.every((c) => c === null)) return [];
  return [...points.flatMap((to, i) => (to === null ? [] : [{ to, color: colors[i] ?? null }])), { to: null, color: colors[2] ?? null }];
}
