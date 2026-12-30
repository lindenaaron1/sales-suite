import type { FieldValue } from '../contracts.js';
import { wordOrder } from '../db/names.js';
import { valueType } from '../records/model.js';
import { ReportError } from './errors.js';
import { groupingSql, groupLabel, isWords, type Grouping } from './groupings.js';
import { aggregateSql, type Measure } from './measures.js';
import type { ReportPlan } from './plan.js';
import { rowOrder, RowSource } from './rows.js';

/** One group of rows, or a place under a group. */
export interface GroupNode {
  /** `0`, `0_1`: its place under its parents. */
  key: string;
  readonly label: string;
  /** What tells it from the others: of text the small letters. */
  readonly value: FieldValue;
  /** The value as it is written. */
  readonly written: FieldValue;
  readonly parent: GroupNode | null;
  readonly level: number;
  readonly children: GroupNode[];
  /** The group itself, whatever its place. */
  readonly id: string;
  readonly sort: FieldValue;
  /** Its place among its brothers. */
  index: number;
}

export interface Cell {
  readonly count: number;
  /** By measure key. */
  readonly values: ReadonlyMap<string, number | null>;
}

const JOIN = '\u0001';
const step = (value: FieldValue): string => (value === null ? '\u0000' : String(value));

/** Every group with its numbers. A missing group (null) stands for "all of them". */
export class Totals {
  readonly down: GroupNode[] = [];
  readonly across: GroupNode[] = [];
  readonly #nodes = { down: new Map<string, GroupNode>(), across: new Map<string, GroupNode>() };
  readonly #cells = new Map<string, Cell>();

  constructor(readonly downBy: readonly Grouping[], readonly acrossBy: readonly Grouping[]) {}

  cell(down: GroupNode | null, across: GroupNode | null): Cell | null {
    return this.#cells.get(`${down?.id ?? ''}!${across?.id ?? ''}`) ?? null;
  }

  value(measure: Measure, down: GroupNode | null, across: GroupNode | null): number | null {
    const cell = this.cell(down, across);
    if (!cell) return null;
    return measure.aggregate === 'RowCount' ? cell.count : cell.values.get(measure.key) ?? null;
  }

  get rowCount(): number {
    return this.cell(null, null)?.count ?? 0;
  }

  /** The group that a row's values lead to. */
  find(axis: 'down' | 'across', values: readonly FieldValue[]): GroupNode | null {
    return this.#nodes[axis].get(values.map(step).join(JOIN)) ?? null;
  }

  /** Every group of an axis, parents first, in the order shown. */
  *all(axis: 'down' | 'across'): Generator<GroupNode> {
    const walk = function* (nodes: readonly GroupNode[]): Generator<GroupNode> {
      for (const node of nodes) {
        yield node;
        yield* walk(node.children);
      }
    };
    yield* walk(this[axis]);
  }

  addGroup(axis: 'down' | 'across', values: readonly FieldValue[], label: string, sort: FieldValue, written: FieldValue = values.at(-1)!): void {
    const id = values.map(step).join(JOIN);
    const parent = values.length > 1 ? this.#nodes[axis].get(values.slice(0, -1).map(step).join(JOIN)) ?? null : null;
    const node: GroupNode = { id, label, sort, parent, level: values.length - 1, children: [], value: values.at(-1)!, written, key: '', index: 0 };
    this.#nodes[axis].set(id, node);
    (parent ? parent.children : this[axis]).push(node);
  }

  addCell(down: readonly FieldValue[], across: readonly FieldValue[], cell: Cell): void {
    this.#cells.set(`${down.map(step).join(JOIN)}!${across.map(step).join(JOIN)}`, cell);
  }

  /** Puts every group in its place and numbers it. `numbers` are those that groups sorted by a summary go by. */
  arrange(numbers: Totals = this): void {
    const settle = (axis: 'down' | 'across', nodes: GroupNode[], by: readonly Grouping[], prefix: string): void => {
      const grouping = by[nodes[0]?.level ?? 0];
      if (!grouping) return;
      const { sortBy, descending } = grouping;
      const rank = (n: GroupNode): FieldValue => (sortBy ? (axis === 'down' ? numbers.value(sortBy, n, null) : numbers.value(sortBy, null, n)) : n.sort);
      nodes.sort((a, b) => compareValues(rank(a), rank(b)) * (descending ? -1 : 1) || compareValues(a.sort, b.sort) || (a.id < b.id ? -1 : 1));
      nodes.forEach((node, i) => {
        node.index = i;
        node.key = `${prefix}${i}`;
        settle(axis, node.children, by, `${node.key}_`);
      });
    };
    settle('down', this.down, this.downBy, '');
    settle('across', this.across, this.acrossBy, '');
  }
}

/** Blanks come first, as in a list. */
/** The same order of words as `wordOrder` gives in the database. */
const WORDS = new Intl.Collator('und');

export function compareValues(a: FieldValue, b: FieldValue): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const [x, y] = [String(a), String(b)];
  return WORDS.compare(x, y) || (x < y ? -1 : 1);
}

export interface TotalsStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/** One statement for every level at once: the groups, their subtotals and the grand total. */
export function totalsStatement(plan: ReportPlan, downBy: readonly Grouping[], acrossBy: readonly Grouping[], maxGroups: number): TotalsStatement {
  const source = new RowSource(plan.fields);
  const groups = [...downBy, ...acrossBy];
  const measures = plan.measures.list;
  const limited = plan.rowLimit !== null;
  for (const g of groups) source.need(g.field);
  for (const m of measures) source.need(m.field!);
  if (limited && plan.sort) source.need(plan.sort.field);
  plan.need(source);

  const spelled = new Set<number>();
  const columns = groups.flatMap((g, i) => {
    const { key, sort, name, spelled: isSpelled } = groupingSql(source, g);
    if (isSpelled) spelled.add(i);
    return [`${key} AS k${i}`, `${sort} AS s${i}`, `${name ?? 'NULL::text'} AS n${i}`];
  });
  const owners = measures.map((m) => (REPEATS.has(m.aggregate) ? source.repeatedBy(m.field!) : null));
  measures.forEach((m, i) => {
    columns.push(`${measured(source, m)} AS m${i}`);
    if (owners[i]) columns.push(`${owners[i]} AS o${i}`);
  });
  const where = plan.where(source);
  const tail = limited ? ` ORDER BY ${rowOrder(source, plan.sort)} LIMIT ${source.params.add(plan.rowLimit)}::int` : '';
  const rows = `SELECT ${columns.join(', ') || '1 AS one'} FROM ${source.from()} WHERE ${where}${tail}`;

  const keys = groups.map((_, i) => `k${i}`);
  const sets = levels(downBy.length).flatMap((d) => levels(acrossBy.length).map((a) => [...keys.slice(0, d), ...keys.slice(downBy.length, downBy.length + a)]));
  const shown = [
    groups.length > 0 ? `GROUPING(${keys.join(', ')}) AS missing` : '0 AS missing', 'count(*) AS count',
    ...groups.flatMap((_, i) => [`k${i}`, `min(s${i}) AS s${i}`, `${spelled.has(i) ? `mode() WITHIN GROUP (ORDER BY n${i} COLLATE "C")` : `min(n${i})`} AS n${i}`]),
    // Of a record that several rows repeat, each group first keeps one value.
    ...measures.map((m, i) => (owners[i] ? `jsonb_object_agg(o${i}, m${i}) FILTER (WHERE o${i} IS NOT NULL) AS m${i}` : `${aggregateSql(m.aggregate, `m${i}`)} AS m${i}`)),
  ];
  const by = groups.length > 0 ? ` GROUP BY GROUPING SETS (${sets.map((s) => `(${s.join(', ')})`).join(', ')}) LIMIT ${maxGroups + 1}` : '';
  const grouped = `SELECT ${shown.join(', ')} FROM r${by}`;
  if (owners.every((o) => o === null)) return { sql: `WITH r AS (${rows}) ${grouped}`, params: source.params.values };
  const last = ['missing', 'count', ...groups.flatMap((_, i) => [`k${i}`, `s${i}`, `n${i}`]), ...measures.map((m, i) => (owners[i] ? `(SELECT ${aggregateSql(m.aggregate, 'value::numeric')} FROM jsonb_each_text(m${i})) AS m${i}` : `m${i}`))];
  return { sql: `WITH r AS (${rows}), g AS (${grouped}) SELECT ${last.join(', ')} FROM g`, params: source.params.values };
}

/** The summaries that a value counted twice makes wrong. */
const REPEATS: ReadonlySet<string> = new Set(['Sum', 'Average', 'Median']);

function measured(source: RowSource, { field, aggregate }: Measure): string {
  const { sql } = source.operand(field!);
  const type = valueType(field!.def);
  // Different texts are those that make different groups.
  if (aggregate === 'Unique' && isWords(type)) return wordOrder(`NULLIF(${sql}, '')`);
  return type === 'boolean' ? `${sql}::int` : sql;
}

const levels = (count: number): number[] => Array.from({ length: count + 1 }, (_, i) => i);

export async function readTotals(plan: ReportPlan, downBy: readonly Grouping[], acrossBy: readonly Grouping[], maxGroups: number): Promise<Totals> {
  const { sql, params } = totalsStatement(plan, downBy, acrossBy, maxGroups);
  const { user } = plan.fields.ctx;
  const { rows } = await plan.db.query<Record<string, FieldValue>>(sql, params);
  if (rows.length > maxGroups) throw new ReportError('TOO_BIG', `This report has more than ${maxGroups.toLocaleString('en-US')} groups. Group by something with fewer values, or add a filter.`);

  const groups = [...downBy, ...acrossBy];
  const totals = new Totals(downBy, acrossBy);
  const read = rows.map((row) => {
    const missing = Number(row['missing']);
    // The first grouping is the highest bit; a set bit means "not grouped by it here".
    const has = groups.map((_, i) => (missing & (1 << (groups.length - 1 - i))) === 0);
    const values = (from: number, count: number): FieldValue[] => Array.from({ length: count }, (_, i) => from + i).filter((i) => has[i]).map((i) => row[`k${i}`] ?? null);
    return { row, down: values(0, downBy.length), across: values(downBy.length, acrossBy.length) };
  });
  // Parents before children.
  read.sort((a, b) => a.down.length + a.across.length - (b.down.length + b.across.length));
  for (const { row, down, across } of read) {
    totals.addCell(down, across, { count: Number(row['count']), values: new Map(plan.measures.list.map((m, i) => [m.key, numberOrNull(row[`m${i}`])])) });
    for (const [axis, own, other, offset] of [['down', down, across, 0], ['across', across, down, downBy.length]] as const) {
      if (own.length === 0 || other.length > 0) continue;
      const at = offset + own.length - 1;
      const name = row[`n${at}`];
      const isText = isWords(valueType(groups[at]!.field.def));
      totals.addGroup(axis, own, groupLabel(groups[at]!, own.at(-1)!, typeof name === 'string' ? name : null, user.timeZone), row[`s${at}`] ?? null, isText ? name ?? null : own.at(-1)!);
    }
  }
  totals.arrange();
  return totals;
}

const numberOrNull = (v: FieldValue | undefined): number | null => (v === null || v === undefined ? null : Number(v));
