/** A report as rows for a file. The shapes fit the import/export engine's own `ExportTable`, whose writers make the file. */
import type { FieldType, FieldValue, RunContext } from '../contracts.js';
import { resolvePath, valueType } from '../records/model.js';
import type { QueryDeps } from '../records/query/run.js';
import { readCells, readRowKeys, type ReportCell, type RowKey } from './details.js';
import { ReportError } from './errors.js';
import { formulaResult, type ReportField } from './fields.js';
import type { Guard } from './guard.js';
import type { Prepared } from './core.js';
import type { ReportPlan, ShownValue } from './plan.js';
import { shownInfo, shownValue } from './run.js';
import { SummaryFormula } from './summary-formulas.js';
import { readTotals, type GroupNode, type Totals } from './totals.js';

export interface ReportExportColumn {
  readonly label: string;
  readonly type: Exclude<FieldType, 'formula' | 'rollup'>;
  readonly scale?: number;
}

export interface ReportExportRow {
  readonly cells: readonly FieldValue[];
  /** A group or a total. */
  readonly bold?: boolean;
  /** Cells that are something else than their column: the count of different percents is no percent. */
  readonly as?: Readonly<Record<number, ReportExportColumn>>;
}

export interface ReportExportTable {
  readonly name: string;
  readonly columns: readonly ReportExportColumn[];
  readonly rows: AsyncIterable<ReportExportRow>;
}

/** The objects whose values a file of a report holds. */
export interface ReportObjects {
  /** Where the rows come from: every object of the report type, of every block. */
  readonly rows: readonly string[];
  /** What a column, a group or a summary reaches through a lookup, beyond the name of the record the lookup points at. */
  readonly reached: readonly string[];
}

/** A filter shows no value and is not counted. The name of a linked record goes with the row, as on every screen. */
export function reportObjects(prepared: Prepared): ReportObjects {
  const rows = new Set<string>();
  const reached = new Set<string>();
  for (const plan of prepared.kind === 'single' ? [prepared.plan] : prepared.plan.blocks.map((block) => block.plan)) {
    for (const table of plan.schema.tables) rows.add(table.object.def.name);
    const seen = new Set<ReportField>();
    const take = (field: ReportField | null | undefined): void => {
      if (!field || seen.has(field)) return;
      seen.add(field);
      take(field.bucket?.source);
      field.formula?.uses.forEach(take);
      if (!field.from) return;
      const steps = field.from.path.split('.');
      for (let i = 1; i < steps.length; i += 1) {
        const at = resolvePath(plan.schema.model, field.from.table.object, steps.slice(0, i + 1).join('.'));
        const isName = i === steps.length - 1 && at?.field.name === at?.object.def.nameField;
        if (at && !isName) reached.add(at.object.def.name);
      }
    };
    [...plan.columns, ...plan.down.map((g) => g.field), ...plan.across.map((g) => g.field), ...plan.measures.list.map((m) => m.field)].forEach(take);
  }
  return { rows: [...rows], reached: [...reached].filter((name) => !rows.has(name)) };
}

/** `formatted` has the groups and totals as on the screen; `details` is every row with all its columns. */
export type ReportExportLayout = 'formatted' | 'details';

export interface ExportDeps {
  readonly guard: Guard;
  readonly deps: Pick<QueryDeps, 'reveal'>;
  readonly maxRows: number;
  readonly maxGroups: number;
}

/** Rows read at a time. PostgreSQL may read the whole table for each part, so many small parts take much longer. */
const CHUNK = 10_000;

/** Types whose stored value a spreadsheet can count or sort with; everything else is written as the screen shows it. */
const RAW: ReadonlySet<string> = new Set(['currency', 'double', 'int', 'percent', 'date', 'datetime', 'boolean']);

function columnOf({ label, def }: ReportField): ReportExportColumn {
  const type = valueType(def);
  return { label, type: RAW.has(type) ? type as ReportExportColumn['type'] : 'string', ...(def.scale !== undefined && { scale: def.scale }) };
}

function summaryColumn(value: ShownValue): ReportExportColumn {
  const { label, type } = shownInfo(value);
  const isPlain = type === 'number' || type === 'double';
  return { label, type: isPlain ? 'double' : type as ReportExportColumn['type'], scale: value instanceof SummaryFormula ? formulaResult(value.item).scale : value.decimals.most };
}

const valueOf = (column: ReportExportColumn, cell: ReportCell): FieldValue => (column.type === 'string' ? cell.label || null : cell.value);

export async function exportReport(prepared: Prepared, name: string, ctx: RunContext, layout: ReportExportLayout, deps: ExportDeps): Promise<ReportExportTable> {
  if (prepared.kind === 'single') return exportPlan(prepared.plan, name, ctx, layout, deps);
  const tables: ReportExportTable[] = [];
  for (const { plan } of prepared.plan.blocks) tables.push(await exportPlan(plan, plan.body.label, ctx, layout, deps));
  return oneAfterAnother(name, tables);
}

/** A joined report: its blocks under each other, with their columns side by side where they differ. */
function oneAfterAnother(name: string, tables: readonly ReportExportTable[]): ReportExportTable {
  const columns: ReportExportColumn[] = [{ label: 'Block', type: 'string' }];
  const places = tables.map((table) => {
    const taken = new Set<number>([0]);
    return table.columns.map((column) => {
      let at = columns.findIndex((c, i) => !taken.has(i) && c.label === column.label && c.type === column.type);
      if (at < 0) at = columns.push(column) - 1;
      taken.add(at);
      return at;
    });
  });
  async function* rows(): AsyncGenerator<ReportExportRow> {
    for (const [i, table] of tables.entries()) {
      for await (const row of table.rows) {
        const cells: FieldValue[] = columns.map(() => null);
        cells[0] = table.name;
        row.cells.forEach((cell, c) => { cells[places[i]![c]!] = cell; });
        yield { ...row, cells, ...(row.as && { as: Object.fromEntries(Object.entries(row.as).map(([c, column]) => [places[i]![Number(c)]!, column])) }) };
      }
    }
  }
  return { name, columns, rows: rows() };
}

async function exportPlan(plan: ReportPlan, name: string, ctx: RunContext, layout: ReportExportLayout, own: ExportDeps): Promise<ReportExportTable> {
  const withRows = layout === 'details' || (plan.body.show.details && plan.across.length === 0);
  const { totals, keys } = await own.guard.run(ctx, async (inside) => {
    const at = { ...plan, db: inside.db };
    const found = await readTotals(at, plan.down, plan.across, own.maxGroups);
    if (!withRows) return { totals: found, keys: [] as readonly RowKey[] };
    if (found.rowCount > own.maxRows) throw new ReportError('TOO_BIG', `This report has ${found.rowCount.toLocaleString('en-US')} rows, and an export holds at most ${own.maxRows.toLocaleString('en-US')}. Add a filter.`);
    return { totals: found, keys: (await readRowKeys(at, found, own.maxRows)).keys };
  });
  const read = (columns: readonly ReportField[]) => detailRows(plan, columns, keys, ctx, own);
  if (layout === 'details') {
    const columns = [...plan.down, ...plan.across].map((g) => g.field).concat(plan.columns).filter((f, i, all) => all.findIndex((o) => o.key === f.key) === i);
    const shown = columns.map(columnOf);
    return { name, columns: shown, rows: plainRows(shown, read(columns)) };
  }
  return withRows ? withDetails(plan, name, totals, read(plan.columns)) : summaryOnly(plan, name, totals);
}

interface DetailRow {
  readonly key: RowKey;
  readonly cells: readonly ReportCell[];
}

async function* detailRows(plan: ReportPlan, columns: readonly ReportField[], keys: readonly RowKey[], ctx: RunContext, { guard, deps }: ExportDeps): AsyncGenerator<DetailRow> {
  for (let from = 0; from < keys.length; from += CHUNK) {
    const some = keys.slice(from, from + CHUNK);
    // Each part is its own short transaction: a slow download must not hold a connection.
    const cells = await guard.run(ctx, (inside) => readCells({ ...plan, db: inside.db }, some, columns, deps));
    for (const [i, key] of some.entries()) if (cells[i]) yield { key, cells: cells[i]! };
  }
}

async function* plainRows(columns: readonly ReportExportColumn[], rows: AsyncIterable<DetailRow>): AsyncGenerator<ReportExportRow> {
  for await (const { cells } of rows) yield { cells: cells.map((cell, i) => valueOf(columns[i]!, cell)) };
}

const pathOf = (node: GroupNode | null): GroupNode[] => (node ? [...pathOf(node.parent), node] : []);

/** Rows with their groups in front; under each group its totals, one line per kind of summary. */
function withDetails(plan: ReportPlan, name: string, totals: Totals, rows: AsyncIterable<DetailRow>): ReportExportTable {
  const formulas = plan.shown.filter((s): s is SummaryFormula => s instanceof SummaryFormula);
  const own = plan.columns.map(columnOf);
  const groups = plan.down.map((g): ReportExportColumn => ({ label: g.field.label, type: 'string' }));
  const { subtotals, grandTotal, rowCounts } = plan.body.show;
  const columns = [...(groups.length > 0 ? groups : [{ label: '', type: 'string' as const }]), ...own, ...formulas.map(summaryColumn), ...(rowCounts ? [{ label: 'Record Count', type: 'int' as const, scale: 0 }] : [])];
  const lead = Math.max(groups.length, 1);
  const measures = plan.shown.filter((s) => !(s instanceof SummaryFormula) && s.field !== null) as Exclude<ShownValue, SummaryFormula>[];
  const kinds = [...new Set(measures.map((m) => m.aggregate))];

  const totalLines = (node: GroupNode | null): ReportExportRow[] => (kinds.length > 0 ? kinds : [null]).map((kind, line) => {
    const cells: FieldValue[] = columns.map(() => null);
    const as: Record<number, ReportExportColumn> = {};
    const what = node ? `Subtotal for ${node.label}` : 'Total';
    cells[node?.level ?? 0] = kind ? `${what} (${kind})` : what;
    for (const m of measures) {
      if (m.aggregate !== kind) continue;
      const at = lead + plan.columns.findIndex((c) => c.key === m.field!.key);
      cells[at] = totals.value(m, node, null);
      const shown = summaryColumn(m);
      if (shown.type !== columns[at]!.type || shown.scale !== columns[at]!.scale) as[at] = shown;
    }
    if (line === 0) {
      formulas.forEach((f, i) => { cells[lead + own.length + i] = shownValue(f, () => totals, node, null).value; });
      if (rowCounts) cells[columns.length - 1] = totals.cell(node, null)?.count ?? 0;
    }
    return { cells, bold: true, ...(Object.keys(as).length > 0 && { as }) };
  });

  async function* all(): AsyncGenerator<ReportExportRow> {
    let open: GroupNode[] = [];
    for await (const { key, cells } of rows) {
      const path = pathOf(key.down);
      const same = path.findIndex((node, i) => open[i] !== node);
      const from = same < 0 ? path.length : same;
      if (subtotals) for (const node of open.slice(from).reverse()) yield* totalLines(node);
      const labels = groups.length > 0 ? path.map((node, i) => (i >= from ? node.label : null)) : [null];
      open = path;
      yield { cells: [...labels, ...cells.map((cell, i) => valueOf(own[i]!, cell)), ...columns.slice(lead + own.length).map(() => null)] };
    }
    if (subtotals) for (const node of open.slice().reverse()) yield* totalLines(node);
    if (grandTotal) yield* totalLines(null);
  }
  return { name, columns, rows: all() };
}

/** One line per group; in a matrix one set of summaries per column group, with the row's total at the end. */
function summaryOnly(plan: ReportPlan, name: string, totals: Totals): ReportExportTable {
  const { subtotals, grandTotal } = plan.body.show;
  const lastDown = plan.down.length - 1;
  const lastAcross = plan.across.length - 1;
  const shown = plan.shown.filter((s) => plan.body.show.rowCounts || s instanceof SummaryFormula || s.field !== null);
  const sets = [...[...totals.all('across')].filter((n) => n.level === lastAcross || subtotals), null];
  const title = (node: GroupNode | null): string => (plan.across.length === 0 ? '' : node ? `${pathOf(node).map((n) => n.label).join(' / ')}: ` : 'Total: ');
  const columns = [
    ...(plan.down.length > 0 ? plan.down.map((g): ReportExportColumn => ({ label: g.field.label, type: 'string' })) : [{ label: '', type: 'string' as const }]),
    ...sets.flatMap((node) => shown.map((s) => { const column = summaryColumn(s); return { ...column, label: `${title(node)}${column.label}` }; })),
  ];
  const lead = Math.max(plan.down.length, 1);
  const line = (labels: readonly (string | null)[], down: GroupNode | null, bold: boolean): ReportExportRow => ({
    cells: [...Array.from({ length: lead }, (_, i) => labels[i] ?? null), ...sets.flatMap((across) => shown.map((s) => shownValue(s, () => totals, down, across).value))], ...(bold && { bold }),
  });
  async function* all(): AsyncGenerator<ReportExportRow> {
    const walk = function* (nodes: readonly GroupNode[]): Generator<ReportExportRow> {
      for (const node of nodes) {
        if (node.level === lastDown) yield line(pathOf(node).map((n) => n.label), node, false);
        yield* walk(node.children);
        if (node.level < lastDown && subtotals) yield line([...pathOf(node).slice(0, -1).map(() => null), `Subtotal for ${node.label}`], node, true);
      }
    };
    yield* walk(totals.down);
    if (grandTotal) yield line(['Total'], null, true);
  }
  return { name, columns, rows: all() };
}
