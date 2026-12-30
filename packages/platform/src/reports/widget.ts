/** The widgets of a dashboard: each is one report, shown as a chart, a number, a gauge or a table. */
import type { ReportResult } from '../api.js';
import type { JsonObject, RunContext } from '../contracts.js';
import { number, objects, text, type CriterionItem, type DashboardWidget, type ReportBody } from './body.js';
import { chartKind, drawChart } from './chart.js';
import type { ReportCore } from './core.js';
import { readCells, readRowKeys } from './details.js';
import { Problems, ReportError } from './errors.js';
import { runJoined } from './joined.js';
import { chartPlan, type ReportPlan, type ShownValue } from './plan.js';
import type { ReportChartTable } from './result.js';
import { chartNumber, columnInfo, resultOf, shownInfo, shownValue } from './run.js';
import { SummaryFormula } from './summary-formulas.js';
import { readTotals, type GroupNode } from './totals.js';

/** Widgets that show no report. */
const WITHOUT_REPORT = /^(text|richtext|image)$/i;
export const showsReport = (widget: DashboardWidget): boolean => !WITHOUT_REPORT.test(widget.type);

/** Rows of a table widget: what fits, and the most there may be. */
const TABLE_ROWS = { usual: 10, most: 200 } as const;

interface TableColumn {
  readonly name: string;
  readonly aggregate: string | null;
}

/** "Use chart settings from report" takes everything but the widget's own title and size from the report's chart. */
function settingsOf(widget: DashboardWidget, body: ReportBody): DashboardWidget {
  if (widget.raw['useReportChart'] !== true) return widget;
  if (!body.chart) throw new ReportError('INVALID', `"${widget.title}" uses the chart of the report, but the report has none.`);
  const own: JsonObject = Object.fromEntries(Object.entries(widget.raw).filter(([key]) => ['title', 'header', 'footer', 'subtitle', 'displayUnits', 'decimalPrecision', 'theme', 'customLink'].includes(key)));
  return { ...widget, type: body.chart.type, chart: { ...body.chart, raw: { ...body.chart.raw, ...own } } };
}

function tableColumns(raw: JsonObject): TableColumn[] {
  const flex = objects(raw['flexComponentProperties'])[0] ?? {};
  return objects(flex['flexTableColumn'] ?? raw['tableColumn']).flatMap((c) => {
    const name = text(c['reportColumn']) ?? text(c['column']);
    const isCount = name === 'RowCount';
    return name ? [{ name, aggregate: isCount ? 'RowCount' : text(c['aggregateType']) ?? text(c['aggregate']) }] : [];
  });
}

export async function planWidget(core: ReportCore, ctx: RunContext, given: DashboardWidget, extra: readonly CriterionItem[], problems: Problems) {
  if (!given.report) throw new ReportError('INVALID', `Pick a report for "${given.title || 'this widget'}".`);
  const { design, body } = await core.readSaved(ctx, given.report);
  const widget = settingsOf(given, body);
  const look = chartKind(widget.type);
  if (!look) throw new ReportError('INVALID', `"${widget.type}" is not a kind of widget.`);

  if (body.joined) {
    const chart = widget.chart.summaries.length > 0 ? widget.chart : body.chart && { ...body.chart, type: widget.type, raw: { ...widget.raw, chartSummaries: body.chart.raw['chartSummaries'] ?? [] } };
    if (!chart || look.kind === 'table') throw new ReportError('INVALID', `"${design.label}" is a joined report. Give it a chart to show it on a dashboard.`);
    const prepared = await core.prepare(ctx, { ...body, chart }, problems, extra);
    return { widget, look, design, body, prepared, chart: null };
  }
  const prepared = await core.prepare(ctx, { ...body, chart: null }, problems, extra);
  const plan = prepared?.kind === 'single' ? prepared.plan : null;
  const chart = plan && look.kind !== 'table' ? problems.try('dashboardComponent', () => {
    // Without a choice of its own a widget shows the report's groups: two of them where the kind of chart has a legend.
    const second = look.stacked !== 'none' || /grouped/i.test(widget.type);
    const groupings = widget.chart.groupings.length > 0 || look.kind === 'metric' || look.kind === 'gauge' ? widget.chart.groupings : [...plan.down, ...plan.across].slice(0, second ? 2 : 1).map((g) => g.field.name);
    return chartPlan({ ...widget.chart, groupings }, { fields: plan.fields, measures: plan.measures, find: plan.find, shown: plan.shown, reportGroupings: [...plan.down, ...plan.across], anyField: true });
  }) : null;
  return { widget, look, design, body, prepared, chart };
}

export async function runWidget(core: ReportCore, ctx: RunContext, given: DashboardWidget, extra: readonly CriterionItem[]): Promise<ReportResult> {
  const problems = new Problems();
  const { widget, look, design, body, prepared, chart } = await planWidget(core, ctx, given, extra, problems);
  problems.stop();
  const { limits, deps } = core.options;
  if (prepared!.kind === 'joined') return runJoined(prepared!.plan, design.name, { details: false, limits, deps, onDashboard: true }, []);
  const { plan } = prepared!;
  if (look.kind === 'table') return tableWidget(core, ctx, { widget, plan, body, name: design.name }, extra);

  const { groupings, values, item } = chart!;
  const totals = await readTotals(plan, groupings, [], limits.groups);
  const drawn = drawChart({ item, groupings, totals, numbers: values.map((v) => chartNumber(v, totals)), onDashboard: true, report: design.name });
  const shown = { ...plan, columns: [], down: groupings, across: [], shown: values, format: groupings.length > 0 ? 'SUMMARY' as const : 'TABULAR' as const };
  return resultOf({ plan: shown, totals, keys: [], cells: [], more: false, details: false }, design.name, drawn, []);
}

interface TableInput {
  readonly widget: DashboardWidget;
  readonly plan: ReportPlan;
  readonly body: ReportBody;
  readonly name: string;
}

async function tableWidget(core: ReportCore, ctx: RunContext, input: TableInput, extra: readonly CriterionItem[]): Promise<ReportResult> {
  const { widget, plan } = input;
  const wanted = tableColumns(widget.raw);
  const most = Math.min(number(widget.raw['maxValuesDisplayed']) ?? TABLE_ROWS.usual, TABLE_ROWS.most);
  const reportGroups = [...plan.down, ...plan.across];
  const isGroup = (c: TableColumn): boolean => reportGroups.some((g) => g.field.key === plan.fields.find(c.name).key);
  const formula = (name: string) => plan.shown.find((s): s is SummaryFormula => s instanceof SummaryFormula && s.name.toLowerCase() === name.toLowerCase());
  const single = wanted.filter((c) => c.aggregate === null && !formula(c.name) && !isGroup(c));
  if (single.length > 0 || reportGroups.length === 0) return recordTable(core, ctx, input, wanted.filter((c) => c.aggregate === null && !formula(c.name)), most, extra);

  const groupings = wanted.length === 0 ? plan.down : reportGroups.filter((g) => wanted.some((c) => c.aggregate === null && !formula(c.name) && plan.fields.find(c.name).key === g.field.key));
  const values = wanted.length === 0 ? [...plan.shown] : wanted.flatMap((c): ShownValue[] => {
    const own = formula(c.name);
    if (own) return [own];
    return c.aggregate === null ? [] : [plan.measures.add(c.aggregate === 'RowCount' ? null : plan.fields.find(c.name), c.aggregate)];
  }).map((v) => (v instanceof SummaryFormula ? new SummaryFormula({ ...v.item, down: null, across: null }, plan.find, groupings, []) : v));
  const sort = sortOf(widget.raw);
  const isSorted = (name: string): boolean => name.toLowerCase() === sort?.column.toLowerCase();
  const ordered = groupings.map((g) => (isSorted(g.field.name) ? { ...g, descending: sort!.descending, sortBy: null } : g));
  const totals = await readTotals(plan, ordered, [], core.options.limits.groups);
  let leaves = [...totals.all('down')].filter((n) => n.level === groupings.length - 1);
  const sorted = sort && values.findIndex((v) => isSorted(v.name) || isSorted(v.name.split(':')[0]!));
  if (sort && sorted !== null && sorted >= 0) {
    const rank = (n: GroupNode): number => shownValue(values[sorted]!, () => totals, n, null).value ?? -Infinity;
    leaves = leaves.sort((a, b) => (rank(a) - rank(b)) * (sort.descending ? -1 : 1));
  }
  const labels = (node: GroupNode | null): { value: GroupNode['value']; label: string }[] => (node ? [...labels(node.parent), { value: node.written, label: node.label }] : []);
  const table: ReportChartTable = {
    columns: [...groupings.map((g) => columnInfo(g.field)), ...values.map(shownInfo)],
    rows: leaves.slice(0, most).map((node) => ({ recordId: null, cells: [...labels(node), ...values.map((v) => shownValue(v, () => totals, node, null))] })),
    totals: [...groupings.map((_, i) => (i === 0 ? 'Total' : null)), ...values.map((v) => shownValue(v, () => totals, null, null).label)],
  };
  const drawn = drawChart({ item: widget.chart, groupings, totals, numbers: (values.length > 0 ? values : plan.shown).map((v) => chartNumber(v, totals)), onDashboard: true, table, report: input.name });
  const shown = { ...plan, columns: [], down: groupings, across: [], shown: values, format: 'SUMMARY' as const };
  return resultOf({ plan: shown, totals, keys: [], cells: [], more: leaves.length > most, details: false }, input.name, drawn, []);
}

function sortOf(raw: JsonObject): { readonly column: string; readonly descending: boolean } | null {
  const info = objects(objects(raw['flexComponentProperties'])[0]?.['flexTableSortInfo'])[0];
  const column = text(info?.['sortColumn']);
  return column ? { column, descending: !/asc|^1$/i.test(text(info?.['sortOrder']) ?? '') } : null;
}

/** A table of the report's records: its first columns, or the ones chosen for the widget. */
async function recordTable(core: ReportCore, ctx: RunContext, { widget, body, name }: TableInput, wanted: readonly TableColumn[], most: number, extra: readonly CriterionItem[]): Promise<ReportResult> {
  const problems = new Problems();
  const sort = sortOf(widget.raw);
  const columns = wanted.length > 0 ? wanted.map((c) => ({ field: c.name, aggregateTypes: [] })) : body.columns;
  const flat: ReportBody = { ...body, chart: null, down: [], across: [], summaryFormulas: [], columns, sort: sort ?? body.sort, rowLimit: body.down.length + body.across.length > 0 ? null : body.rowLimit };
  const prepared = await core.prepare(ctx, flat, problems, extra);
  problems.stop();
  const plan = (prepared as { readonly plan: ReportPlan }).plan;
  const { limits, deps } = core.options;
  const totals = await readTotals(plan, [], [], limits.groups);
  const { keys, more } = await readRowKeys(plan, totals, most);
  const cells = await readCells(plan, keys, plan.columns, deps);
  const table: ReportChartTable = {
    columns: plan.columns.map(columnInfo), rows: keys.flatMap((k, i) => (cells[i] ? [{ recordId: k.ids[0] ?? null, cells: cells[i]! }] : [])), totals: plan.columns.map(() => null),
  };
  const drawn = drawChart({ item: widget.chart, groupings: [], totals, numbers: plan.shown.map((v) => chartNumber(v, totals)), onDashboard: true, table, report: name });
  return resultOf({ plan, totals, keys: [], cells: [], more, details: false }, name, drawn, []);
}

/** Checks one widget the way a run would, without the database. */
export async function checkWidget(core: ReportCore, ctx: RunContext, given: DashboardWidget, at: string, problems: Problems): Promise<void> {
  const own = new Problems();
  try {
    const { prepared } = await planWidget(core, ctx, given, [], own);
    const plan = prepared?.kind === 'single' ? prepared.plan : null;
    if (plan) for (const { name, aggregate } of tableColumns(given.raw)) own.try('tableColumn', () => (aggregate === 'RowCount' || plan.shown.some((s) => s.name === name) ? null : plan.fields.find(name)));
    if (plan) for (const column of given.filterColumns) if (column) own.try('dashboardFilterColumns', () => plan.fields.find(column));
  } catch (error) {
    if (!(error instanceof ReportError)) throw error;
    own.error('', error.message);
  }
  for (const p of own.list) if (p.severity === 'error') problems.error(at, given.title ? `${given.title}: ${p.message}` : p.message);
}
