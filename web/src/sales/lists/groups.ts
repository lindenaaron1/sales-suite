import type { DescribeView, GroupsView, RecordView, Totals } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldType } from '../../../../packages/platform/src/contracts.js';
import type { KanbanSettings, ListAggregate, ListChart, ListSettings } from '../../../../packages/platform/src/page-engine/index.js';
import { isInner, typeOf } from '../fields/kinds';
import { wordsAt } from '../fields/words';

export type { KanbanSettings, ListChart };
export type Aggregate = ListAggregate;

const picklists = (describe: DescribeView): readonly FieldDef[] => describe.fields.filter((f) => typeOf(f) === 'picklist' && (f.picklist?.length ?? 0) > 0);
/** What the cards can be grouped by: a picklist, or the owner. */
export const groupFields = (describe: DescribeView): readonly FieldDef[] => [...picklists(describe).filter((f) => f.updateable), ...describe.fields.filter((f) => f.name === 'OwnerId')];
const GROUPS = new Set<FieldType>(['picklist', 'reference', 'boolean', 'string', 'date']);
export const chartGroups = (describe: DescribeView): readonly FieldDef[] => describe.fields.filter((f) => GROUPS.has(typeOf(f)) && !isInner(f)).sort((a, b) => a.label.localeCompare(b.label));
export const moneyFields = (describe: DescribeView): readonly FieldDef[] => describe.fields.filter((f) => typeOf(f) === 'currency');
export const numberFields = (describe: DescribeView): readonly FieldDef[] => describe.fields.filter((f) => ['currency', 'double', 'int', 'percent'].includes(typeOf(f)));

/** The board as the object's list view settings have it; without them, by the first field it can be grouped by. */
export function usualKanban(describe: DescribeView, { kanban }: Pick<ListSettings, 'kanban'>): KanbanSettings | null {
  const fields = groupFields(describe);
  const group = fields.find((f) => f.name === kanban?.groupBy) ?? fields[0];
  return group ? { groupBy: group.name, summarizeBy: moneyFields(describe).find((f) => f.name === kanban?.summarizeBy)?.name ?? null } : null;
}
export function usualCharts(describe: DescribeView, settings: Pick<ListSettings, 'kanban' | 'charts'>): readonly ListChart[] {
  const has = (name: string | null): boolean => name === null || describe.fields.some((f) => f.name === name);
  const group = usualKanban(describe, settings)?.groupBy ?? 'OwnerId';
  const count = { name: '', aggregate: 'Count', field: null } as const;
  const own = (settings.charts ?? []).filter((c) => has(c.groupBy) && has(c.field));
  const charts: readonly ListChart[] = own.length > 0 ? own : [{ ...count, type: 'column', groupBy: group }, ...(has('OwnerId') && group !== 'OwnerId' ? [{ ...count, type: 'donut', groupBy: 'OwnerId' } as const] : [])];
  return charts.map((c) => (c.name ? c : { ...c, name: chartName(describe, c) }));
}
export const chartName = (describe: DescribeView, { groupBy }: Pick<ListChart, 'groupBy'>): string =>
  `${describe.labelPlural} By ${groupBy === 'OwnerId' ? 'Owner' : describe.fields.find((f) => f.name === groupBy)?.label ?? groupBy}`;

export interface Group { readonly key: string; readonly label: string; readonly records: readonly RecordView[] }
/** The columns of a board. One per value: a picklist's in its own order, also the empty ones; anything else by name. */
export function groupsOf(records: readonly RecordView[], field: FieldDef): readonly Group[] {
  const found = new Map<string, RecordView[]>();
  const words = new Map<string, string>();
  for (const p of field.picklist ?? []) if (p.active !== false) { found.set(p.value, []); words.set(p.value, p.label); }
  for (const r of records) {
    const key = String(r.values[field.name] ?? '');
    if (!found.has(key)) found.set(key, []);
    found.get(key)!.push(r);
    if (!words.has(key)) words.set(key, wordsAt(r, field.name) || key);
  }
  return inOrder([...found].map(([key, rows]) => ({ key, label: words.get(key) || '--', records: rows })), field);
}

function inOrder<T extends { readonly key: string; readonly label: string }>(groups: readonly T[], field: FieldDef): readonly T[] {
  const place = new Map((field.picklist ?? []).map((p, i) => [p.value, i]));
  return [...groups].sort((a, b) => (place.get(a.key) ?? 999) - (place.get(b.key) ?? 999) || a.label.localeCompare(b.label));
}

export const sumOf = (records: readonly RecordView[], field: string): number => records.reduce((sum, { values }) => sum + (typeof values[field] === 'number' ? values[field] : 0), 0);

export interface CountedGroup extends Group { readonly count: number; readonly sum: number }
/** The columns with how many records they hold and what those add up to: from the cards, or from `whole` where a board can't show every card. */
export function withTotals(groups: readonly Group[], whole: GroupsView | null, field: FieldDef, sumField: string | null): readonly CountedGroup[] {
  const known = new Map((whole?.groups ?? []).map((g) => [g.value, g]));
  const counted = groups.map((g) => ({ ...g, count: known.get(g.key)?.count ?? (whole && !whole.rest.count ? 0 : g.records.length), sum: known.get(g.key)?.sum ?? (sumField ? sumOf(g.records, sumField) : 0) }));
  const shown = new Set(groups.map((g) => g.key));
  const more = [...known.values()].filter((g) => !shown.has(g.value)).map((g) => ({ key: g.value, label: g.label || '--', records: [], count: g.count, sum: g.sum }));
  return more.length ? inOrder([...counted, ...more], field) : counted;
}

const MOST_SLICES = 20;
/** What a chart draws: the largest values of its field in the field's own order, and one slice for all others. */
export function slicesOf({ groups, rest }: GroupsView, field: FieldDef, aggregate: Aggregate): readonly { readonly name: string; readonly value: number }[] {
  const amount = (t: Totals): number => (aggregate === 'Count' ? t.count : aggregate === 'Sum' ? t.sum : t.numbers ? t.sum / t.numbers : 0);
  const large = groups.slice(0, MOST_SLICES);
  const other = [...groups.slice(MOST_SLICES), rest].reduce((a, b) => ({ count: a.count + b.count, sum: a.sum + b.sum, numbers: a.numbers + b.numbers }), { count: 0, sum: 0, numbers: 0 });
  const shown = inOrder(large.map((g) => ({ ...g, key: g.value, label: g.label || 'Not specified' })), field).map((g) => ({ name: g.label, value: amount(g) }));
  return other.count > 0 ? [...shown, { name: 'Other', value: amount(other) }] : shown;
}
