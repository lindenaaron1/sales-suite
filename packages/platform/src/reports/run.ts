import type { DesignProblem, ReportGroup, ReportResult } from '../api.js';
import { valueType } from '../records/model.js';
import type { QueryDeps } from '../records/query/run.js';
import { drawChart, type ChartNumber } from './chart.js';
import { readCells, readRowKeys, type ReportCell, type RowKey } from './details.js';
import { formulaResult, type ReportField } from './fields.js';
import { numberKind } from './format.js';
import type { ReportPlan, ShownValue } from './plan.js';
import type { ReportChart, ReportColumnInfo } from './result.js';
import { measureValue, SummaryFormula, type SummaryValue, type TotalsFinder } from './summary-formulas.js';
import { readTotals, type GroupNode, type Totals } from './totals.js';

export interface RunLimits {
  /** Detail rows on the screen; a page shows the first 2,000. */
  readonly rows: number;
  /** Groups of all levels together, or cells of a matrix. */
  readonly groups: number;
}

export interface RunOptions {
  readonly details: boolean;
  readonly limits: RunLimits;
  readonly deps: Pick<QueryDeps, 'reveal'>;
}

/** Everything read from the database for one report. */
export interface Collected {
  readonly plan: ReportPlan;
  readonly totals: Totals;
  readonly keys: readonly RowKey[];
  readonly cells: readonly (readonly ReportCell[] | null)[];
  readonly more: boolean;
  readonly details: boolean;
}

export const totalKey = (down: GroupNode | null, across: GroupNode | null): string => `${down?.key ?? 'T'}!${across?.key ?? 'T'}`;
export const groupTree = (nodes: readonly GroupNode[]): ReportGroup[] => nodes.map((n) => ({ key: n.key, label: n.label, value: n.written, groups: groupTree(n.children) }));
export const columnInfo = (f: ReportField): ReportColumnInfo => ({ name: f.name, label: f.label, type: valueType(f.def) });

export function shownInfo(value: ShownValue): ReportColumnInfo {
  return value instanceof SummaryFormula ? { name: value.name, label: value.label, type: formulaResult(value.item).type } : { name: value.name, label: value.label, type: value.kind };
}

export function shownValue(value: ShownValue, totalsOf: TotalsFinder, down: GroupNode | null, across: GroupNode | null): SummaryValue {
  if (!(value instanceof SummaryFormula)) return measureValue(value, totalsOf(null)!, down, across);
  return value.showsAt(down, across) ? value.evaluate(totalsOf, down, across) : { value: null, label: '' };
}

export async function collect(plan: ReportPlan, { details, limits, deps }: RunOptions): Promise<Collected> {
  const totals = await readTotals(plan, plan.down, plan.across, limits.groups);
  const { keys, more } = details ? await readRowKeys(plan, totals, limits.rows) : { keys: [] as readonly RowKey[], more: false };
  return { plan, totals, keys, more, details, cells: await readCells(plan, keys, plan.columns, deps) };
}

/** The numbers of every place that has records, by `<down key>!<across key>`. */
export function numbersOf(shown: readonly ShownValue[], totals: Totals, totalsOf: TotalsFinder, exists: (down: GroupNode | null, across: GroupNode | null) => boolean): ReportResult['totals'] {
  const out: Record<string, readonly { label: string; value: number | null }[]> = {};
  const across = [null, ...totals.all('across')];
  for (const down of [null, ...totals.all('down')]) {
    for (const other of across) {
      if (exists(down, other)) out[totalKey(down, other)] = shown.map((s) => { const { label, value } = shownValue(s, totalsOf, down, other); return { label, value }; });
    }
  }
  return out;
}

export function resultOf({ plan, totals, keys, cells, more, details }: Collected, name: string, chart: ReportChart | null, problems: readonly DesignProblem[]): ReportResult {
  return {
    name, label: plan.body.label, format: plan.format, columns: plan.columns.map((c) => ({ ...columnInfo(c), ...(c.def.htmlFormatted && { html: true }) })),
    groupsDown: groupTree(totals.down), groupsAcross: groupTree(totals.across), totals: numbersOf(plan.shown, totals, () => totals, (d, a) => totals.cell(d, a) !== null),
    rows: keys.flatMap((key, i) => { const own = cells[i]; return own ? [{ group: totalKey(key.down, key.across), recordId: key.ids[0] ?? null, cells: own }] : []; }),
    rowCount: totals.rowCount, moreRows: more, ranAt: plan.fields.ctx.now.toISOString(), summaries: plan.shown.map(shownInfo),
    groupings: { down: plan.down.map((g) => columnInfo(g.field)), across: plan.across.map((g) => columnInfo(g.field)) }, show: { ...plan.body.show, details }, chart, problems,
  };
}

export function chartNumber(value: ShownValue, totals: Totals): ChartNumber {
  const { label } = value;
  return { label, kind: value instanceof SummaryFormula ? numberKind(formulaResult(value.item).type) : value.kind, at: (node) => shownValue(value, () => totals, node, null) };
}

export async function runReport(plan: ReportPlan, name: string, options: RunOptions, problems: readonly DesignProblem[]): Promise<ReportResult> {
  const collected = await collect(plan, options);
  let chart: ReportChart | null = null;
  if (plan.chart) {
    const { groupings, item, values } = plan.chart;
    // The report's own totals do when they are by the chart's groups; otherwise it is one more question to the database.
    const own = groupings.every((g, i) => plan.down[i] === g);
    const totals = own ? collected.totals : await readTotals(plan, groupings, [], options.limits.groups);
    chart = drawChart({ item, groupings, totals, numbers: values.map((v) => chartNumber(v, totals)), onDashboard: false });
  }
  return resultOf(collected, name, chart, problems);
}
