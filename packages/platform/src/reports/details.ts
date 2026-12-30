import type { FieldValue, RunContext } from '../contracts.js';
import { valueType, type FieldModel } from '../records/model.js';
import { fromDatabase, type QueryDeps } from '../records/query/run.js';
import { wordOrder } from '../db/names.js';
import { sortSql } from '../records/query/select.js';
import type { ReportField } from './fields.js';
import { formatValue } from './format.js';
import { groupingSql, type Grouping } from './groupings.js';
import { aggregateSql, type Measure } from './measures.js';
import type { ReportPlan } from './plan.js';
import { RowSource } from './rows.js';
import type { GroupNode, Totals } from './totals.js';

/** One row by the ids of its records, with the groups it stands in. */
export interface RowKey {
  readonly ids: readonly (string | null)[];
  readonly down: GroupNode | null;
  readonly across: GroupNode | null;
}

export interface ReportCell {
  readonly value: FieldValue;
  readonly label: string;
}

export interface Statement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/** PostgreSQL has no running form of these two; their groups are put in order after the rows are read. */
const NOT_OVER = new Set(['Median', 'Unique']);

/** The rows wanted, in the order shown. What they show is read afterwards, for these rows only. */
export function rowKeysStatement(plan: ReportPlan, limit: number): Statement {
  const source = new RowSource(plan.fields);
  const groups = [...plan.down, ...plan.across];
  const sorted = groups.map((g) => g.sortBy).filter((m): m is Measure => m?.field !== null && m !== null && !NOT_OVER.has(m.aggregate));
  for (const g of groups) source.need(g.field);
  for (const m of sorted) source.need(m.field!);
  if (plan.sort) source.need(plan.sort.field);
  plan.need(source);

  const columns = [
    ...source.ids.map((id, i) => `${id} AS id${i}`),
    ...groups.flatMap((g, i) => { const { key, sort } = groupingSql(source, g); return [`${key} AS k${i}`, `${sort} AS s${i}`]; }),
    ...sorted.map((m, i) => `${source.operand(m.field!).sql}${valueType(m.field!.def) === 'boolean' ? '::int' : ''} AS m${i}`),
  ];
  if (plan.sort) {
    const name = source.nameOf(plan.sort.field);
    columns.push(`${name ? wordOrder(name) : sortSql(source.operand(plan.sort.field))} AS chosen`);
  }
  const where = plan.where(source);
  const toward = (descending: boolean): string => (descending ? 'DESC NULLS LAST' : 'ASC NULLS FIRST');
  const order = groups.flatMap((g, i) => {
    const isDown = i < plan.down.length;
    const within = groups.slice(isDown ? 0 : plan.down.length, i + 1).map((_, k) => `k${(isDown ? 0 : plan.down.length) + k}`);
    return [...(g.sortBy ? overGroup(g, sorted, within, toward) : []), `s${i} ${toward(g.descending && !g.sortBy)}`, `k${i}`];
  });
  if (plan.sort) order.push(`chosen ${toward(plan.sort.descending)}`);
  order.push(...source.ids.map((_, i) => `id${i}`));
  const shown = [...source.ids.map((_, i) => `id${i}`), ...groups.map((_, i) => `k${i}`)];
  const sql = `WITH r AS (SELECT ${columns.join(', ')} FROM ${source.from()} WHERE ${where}) SELECT ${shown.join(', ')} FROM r ORDER BY ${order.join(', ')} LIMIT ${source.params.add(limit)}::int`;
  return { sql, params: source.params.values };
}

function overGroup(g: Grouping, sorted: readonly Measure[], within: readonly string[], toward: (descending: boolean) => string): string[] {
  const measure = g.sortBy!;
  if (NOT_OVER.has(measure.aggregate)) return [];
  const value = measure.field ? aggregateSql(measure.aggregate, `m${sorted.indexOf(measure)}`) : 'count(*)';
  return [`${value} OVER (PARTITION BY ${within.join(', ')}) ${toward(g.descending)}`];
}

/** At most `limit` rows, and whether there are more. */
export async function readRowKeys(plan: ReportPlan, totals: Totals, limit: number): Promise<{ readonly keys: readonly RowKey[]; readonly more: boolean }> {
  const most = Math.min(limit, plan.rowLimit ?? limit);
  const { sql, params } = rowKeysStatement(plan, most + 1);
  const { rows } = await plan.db.query<Record<string, FieldValue>>(sql, params);
  const idCount = plan.schema.tables.length;
  const groupsOf = (row: Record<string, FieldValue>, from: number, count: number): FieldValue[] => Array.from({ length: count }, (_, i) => row[`k${from + i}`] ?? null);
  const keys = rows.slice(0, most).map((row): RowKey => ({
    ids: Array.from({ length: idCount }, (_, i) => (row[`id${i}`] as string | null) ?? null),
    down: plan.down.length > 0 ? totals.find('down', groupsOf(row, 0, plan.down.length)) : null,
    across: plan.across.length > 0 ? totals.find('across', groupsOf(row, plan.down.length, plan.across.length)) : null,
  }));
  const more = rows.length > most && (plan.rowLimit === null || plan.rowLimit > most);
  // Groups may be in an order that the database could not give.
  const place = new Map<GroupNode, number>();
  for (const axis of ['down', 'across'] as const) [...totals.all(axis)].forEach((node, i) => place.set(node, i));
  const at = (node: GroupNode | null): number => (node ? place.get(node)! : -1);
  return { keys: keys.map((key, i) => ({ key, i })).sort((a, b) => at(a.key.down) - at(b.key.down) || at(a.key.across) - at(b.key.across) || a.i - b.i).map(({ key }) => key), more };
}

/** What `columns` show for the given rows; null for a row that was deleted in the meantime. */
export async function readCells(plan: ReportPlan, keys: readonly RowKey[], columns: readonly ReportField[], deps: Pick<QueryDeps, 'reveal'>): Promise<(readonly ReportCell[] | null)[]> {
  const cells: (readonly ReportCell[] | null)[] = keys.map(() => null);
  if (keys.length === 0) return cells;
  if (columns.length === 0) return keys.map(() => []);
  const source = new RowSource(plan.fields);
  for (const column of columns) source.need(column);
  const shown = columns.flatMap((c, i) => {
    const name = source.nameOf(c);
    return [`${source.operand(c).sql} AS c${i}`, ...(name ? [`${name} AS n${i}`] : [])];
  });
  const ids = plan.schema.tables.map((_, i) => `${source.params.add(keys.map((k) => k.ids[i] ?? null))}::text[]`);
  const names = plan.schema.tables.map((_, i) => `id${i}`);
  const sql = `WITH p AS MATERIALIZED (SELECT * FROM unnest(${ids.join(', ')}) WITH ORDINALITY AS u(${names.join(', ')}, n)) SELECT p.n AS place, ${shown.join(', ')} FROM ${source.from('p')}`;
  const { ctx } = plan.fields;
  const { rows } = await plan.db.query<Record<string, unknown>>(sql, source.params.values);
  for (const row of rows) {
    const at = Number(row['place']) - 1;
    cells[at] = columns.map((column, i) => {
      const table = column.from ? plan.schema.tables.indexOf(column.from.table) : 0;
      return keys[at]!.ids[table] === null ? { value: null, label: '' } : cellOf(ctx, column, row[`c${i}`], row[`n${i}`], deps);
    });
  }
  return cells;
}

function cellOf(ctx: RunContext, column: ReportField, raw: unknown, name: unknown, deps: Pick<QueryDeps, 'reveal'>): ReportCell {
  const value = fromDatabase(ctx, column.def as FieldModel, raw, deps);
  if (column.namePath) return { value, label: typeof name === 'string' ? name : '' };
  return { value, label: formatValue(value, column.def, ctx.user.timeZone) };
}
