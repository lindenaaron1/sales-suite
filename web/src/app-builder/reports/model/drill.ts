import type { FieldValue, JsonObject } from '../../../../../packages/platform/src/contracts';
import { addDays, addMonths, parseIsoDate, toIsoDate, type YMD } from '../../../ui';
import { filtersOf } from './dashboard';
import { readFilterColumns } from './filter-fields';
import { addGroup, criteriaOf, groupsOf, put, putCriterion, sameName, type CriterionEntry } from './report';

const MONTHS: Readonly<Record<string, number>> = { Month: 1, Quarter: 3, FiscalQuarter: 3, Year: 12, FiscalYear: 12 };

const whole = (text: string): string => (text.includes(',') ? `"${text.replaceAll('"', '""')}"` : text);

/** What the chosen filters of a dashboard ask of one widget's report. */
export function chosenCriteria(dashboard: JsonObject, widget: JsonObject, chosen: readonly (number | null)[]): CriterionEntry[] {
  const filters = filtersOf(dashboard);
  const columns = readFilterColumns(widget, filters.length);
  return filters.flatMap(({ values }, i) => {
    const value = values[chosen[i] ?? -1];
    const column = columns[i];
    return value && column ? [{ column, operator: value.operator, value: value.values.length === 1 ? value.values[0]! : value.values.map((v) => (value.operator === 'between' ? v : whole(v))).join(', '), columnToColumn: false }] : [];
  });
}
export const withCriteria = (body: JsonObject, only: readonly CriterionEntry[]): JsonObject => only.reduce((next, entry) => putCriterion(next, criteriaOf(next).length, entry), body);

/** The filters that leave only the records of one group; null for a group that filters can't describe ("every January"). */
export function groupCriteria(column: string, granularity: string | null, value: FieldValue): CriterionEntry[] | null {
  const one = (operator: string, text: string): CriterionEntry => ({ column, operator, value: text, columnToColumn: false });
  if (value === null || value === '') return [one('equals', '')];
  if (typeof value === 'boolean') return [one('equals', value ? 'True' : 'False')];
  // Quotes keep a text with a comma whole; without them each part is looked for.
  if (!granularity) return [one('equals', whole(String(value)))];
  const day = parseIsoDate(String(value));
  if (!day || granularity === 'MonthInYear' || granularity === 'DayInMonth') return null;
  const after: YMD = granularity === 'Day' ? addDays(day, 1) : granularity === 'Week' ? addDays(day, 7) : addMonths(day, MONTHS[granularity] ?? 1);
  return [one('greaterOrEqual', toIsoDate(day)), one('lessThan', toIsoDate(after))];
}

export type OnlyThese = readonly CriterionEntry[];
export interface Drill { readonly field: string; readonly value: FieldValue; readonly label: string }

/** The report for some of its groups only, and grouped by something else when that is asked for. Null when it can't be done. */
export function drillInto(body: JsonObject, path: readonly Drill[], by?: { readonly field: string; readonly isDate: boolean } | null): JsonObject | null {
  let next = body;
  for (const { field, value } of path) {
    const group = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].find((g) => sameName(g.field, field));
    const entries = groupCriteria(group?.field ?? field, group?.granularity ?? null, value);
    if (!entries) return null;
    for (const entry of entries) next = putCriterion(next, criteriaOf(next).length, entry);
  }
  if (!by) return next;
  return addGroup(put(put(put(next, 'groupingsDown', []), 'groupingsAcross', []), 'chart', undefined), 'down', by.field, by.isDate);
}

/** `drill=Status&value=New&label=New` in an address: a bar of a dashboard opens its report for that bar. */
export function drillQuery(drill: Drill | null, only: readonly CriterionEntry[] = []): string {
  return new URLSearchParams({
    ...(drill && { drill: drill.field, ...(drill.value !== null && { value: String(drill.value) }), label: drill.label }),
    ...(only.length > 0 && { only: JSON.stringify(only.map((c) => [c.column, c.operator, c.value])) }),
  }).toString();
}
/** The dashboard's filters in such an address. An address is typed by anyone, so what is not a filter is left out. */
export function onlyFrom(query: URLSearchParams): CriterionEntry[] {
  try {
    const list: unknown = JSON.parse(query.get('only') ?? '[]');
    return (Array.isArray(list) ? list : []).flatMap((c) => (Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === 'string') ? [{ column: c[0], operator: c[1], value: c[2], columnToColumn: false }] : []));
  } catch {
    return [];
  }
}
export function drillFrom(query: URLSearchParams): Drill | null {
  const field = query.get('drill');
  const value = query.get('value');
  return field ? { field, value: value === 'true' ? true : value === 'false' ? false : value, label: query.get('label') ?? value ?? '-' } : null;
}
