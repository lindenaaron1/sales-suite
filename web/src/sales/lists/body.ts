import type { DescribeView } from '../../../../packages/platform/src/api.js';
import type { FieldDef, FieldType, FilterItem, FilterOperator, JsonObject, QuerySpec, SortItem } from '../../../../packages/platform/src/contracts.js';
import { inSentence } from '../../ui/format';
import { isInner, labelOf, typeOf } from '../fields/kinds';

/** The body of a list view. */
export interface ListBody {
  readonly label?: string;
  readonly filterScope?: 'Everything' | 'Mine' | 'RecentlyViewed';
  readonly columns?: readonly string[];
  readonly filters?: readonly SavedFilter[];
  readonly booleanFilter?: string | null;
  readonly sortField?: string | null;
  readonly sortOrder?: 'Asc' | 'Desc' | null;
  readonly widths?: Readonly<Record<string, number>>;
}
export interface SavedFilter { readonly field: string; readonly operation: FilterOperator; readonly value?: FilterItem['value'] }
export type Display = 'table' | 'kanban' | 'split';

export const bodyOf = (body: JsonObject): ListBody => body as unknown as ListBody;
export const toJson = (body: ListBody): JsonObject => body as unknown as JsonObject;

export interface Visit { readonly sort: readonly SortItem[]; readonly search: string; readonly filters?: readonly FilterItem[] }

/** The records of a list, asked for with fields of one's own: for its Kanban columns and its charts. */
export function specOf(object: string, body: ListBody, visit: Visit, fields: readonly string[], extra: readonly FilterItem[] = []): QuerySpec {
  // As in the list's table: a lead that was converted is not a lead any more.
  const more = [...visit.filters ?? [], ...extra, ...(object === 'Lead' ? [{ field: 'IsConverted', operator: 'equals', value: false } as const] : [])];
  const saved = (body.filters ?? []).map((f): FilterItem => ({ field: f.field, operator: f.operation, value: f.value ?? null }));
  return {
    object, fields: [...new Set(fields)], filters: [...saved, ...more], search: visit.search, searchColumns: body.columns ?? [], scope: body.filterScope === 'Mine' ? 'mine' : 'everything',
    logic: body.booleanFilter ? [`(${body.booleanFilter})`, ...more.map((_, i) => String(saved.length + i + 1))].join(' AND ') : null,
    sort: visit.sort.length ? visit.sort : body.sortField ? [{ field: body.sortField, direction: body.sortOrder === 'Desc' ? 'desc' : 'asc' }] : [], withTotal: true,
  };
}

/** "Amount, Close Date, and Attempts aren't searchable. ...": what the search box says about the list's other columns. */
export function notSearched(columns: readonly { readonly label: string; readonly searchable: boolean }[]): string | undefined {
  const labels = [...new Set(columns.filter((c) => !c.searchable).map((c) => c.label))].sort((a, b) => a.localeCompare(b));
  if (labels.length === 0) return undefined;
  const names = new Intl.ListFormat('en-US').format(labels);
  return labels.length === 1 ? `${names} isn't searchable. Use filters or sort on this field instead.` : `${names} aren't searchable. Use filters or sort on these fields instead.`;
}

export const OPERATOR_WORDS: Readonly<Partial<Record<FilterOperator, string>>> = {
  equals: 'equals', notEqual: 'not equal to', lessThan: 'less than', greaterThan: 'greater than', lessOrEqual: 'less or equal', greaterOrEqual: 'greater or equal',
  contains: 'contains', notContain: 'does not contain', startsWith: 'starts with', includes: 'includes', excludes: 'excludes', within: 'within',
};
const TEXT: readonly FilterOperator[] = ['equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith'];
/** The operators the filter panel offers for a kind of field. */
export function operatorsOf(type: FieldType): readonly FilterOperator[] {
  if (type === 'multipicklist') return ['equals', 'notEqual', 'includes', 'excludes'];
  if (type === 'boolean') return ['equals', 'notEqual'];
  if (type === 'date' || type === 'datetime' || type === 'time' || type === 'int' || type === 'double' || type === 'currency' || type === 'percent') return TEXT.slice(0, 6);
  return TEXT;
}

const NOT_FILTERED = new Set<FieldType>(['longtextarea', 'richtext', 'encryptedstring', 'address', 'id']);
export const filterable = (describe: DescribeView): readonly FieldDef[] => [...describe.fields].filter((f) => !NOT_FILTERED.has(typeOf(f)) && !isInner(f)).sort((a, b) => a.label.localeCompare(b.label));

/** What the filter's value box is called and holds, in words: "New,Contacted" -> "New, Contacted". */
export function valueWords(filter: SavedFilter, field: FieldDef | undefined): string {
  const { value } = filter;
  const all = (Array.isArray(value) ? value : field?.picklist?.length && typeof value === 'string' ? value.split(',') : [value]).map((v) => String(v ?? '').trim());
  if (field && typeOf(field) === 'boolean') return all.map((v) => (v.toLowerCase() === 'true' ? 'True' : 'False')).join(', ');
  return all.map((v) => field?.picklist?.find((p) => p.value === v)?.label ?? v).join(', ') || '""';
}

/** The logic after filter `removed` (from 1) is taken out, or null when nothing sensible is left of it. */
export function logicWithout(logic: string | null | undefined, removed: number): string | null {
  if (!logic) return null;
  let text = logic.replace(/\d+/g, (n) => (Number(n) === removed ? 'X' : String(Number(n) - (Number(n) > removed ? 1 : 0))));
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/NOT\s+X/gi, 'X').replace(/\(\s*X\s*\)/gi, 'X').replace(/\(\s*(\d+)\s*\)/g, '$1').replace(/X\s+(AND|OR)\s+/gi, '').replace(/\s+(AND|OR)\s+X/gi, '');
  }
  return text.trim() === 'X' || !text.trim() ? null : text.trim();
}
/** The logic when filter `added` (from 1) comes to it: it has to hold beside all that was there. */
export const logicWith = (logic: string | null, added: number): string | null => (logic === null ? null : `(${logic}) AND ${added}`);
/** Why the logic can't be used, in words; null when it is fine. Every filter must be in it. */
export function logicProblem(logic: string, count: number): string | null {
  if (!/^[\d\s()]*(?:(?:AND|OR|NOT)[\d\s()]*)*$/i.test(logic.trim())) return 'Use only numbers, AND, OR, NOT and parentheses.';
  const used = new Set((logic.match(/\d+/g) ?? []).map(Number));
  const wrong = [...used].find((n) => n < 1 || n > count);
  if (wrong !== undefined) return `There is no filter ${wrong}.`;
  const left = Array.from({ length: count }, (_, i) => i + 1).find((n) => !used.has(n));
  if (left !== undefined) return `The filter logic must include filter ${left}.`;
  let open = 0;
  for (const c of logic) { open += c === '(' ? 1 : c === ')' ? -1 : 0; if (open < 0) break; }
  return open === 0 ? null : 'Check the parentheses.';
}

/** The rows of a list that are loaded together. The board of the records opened last shows what is loaded, so there it is all that are kept. */
export const rowsAtOnce = (name: string, display: Display): number | undefined => (display === 'kanban' && /^RecentlyViewed/.test(name) ? 200 : undefined);

export type FilterPart = Pick<ListBody, 'filters' | 'booleanFilter' | 'filterScope'>;
export const filterPart = ({ filters, booleanFilter, filterScope }: ListBody): FilterPart => ({ filters: filters ?? [], booleanFilter: booleanFilter ?? null, filterScope });
export const sameFilters = (a: ListBody, b: ListBody): boolean => JSON.stringify(filterPart(a)) === JSON.stringify(filterPart(b));
/** Why the filters can't be saved yet; null when they can. */
export function filtersProblem({ filters = [], booleanFilter }: ListBody): string | null {
  if (filters.some((f) => !f.field)) return 'Finish the new filter first.';
  return booleanFilter == null ? null : logicProblem(booleanFilter, filters.length);
}

export const scopeWords = (body: ListBody, plural: string): string => (body.filterScope === 'Mine' ? `My ${inSentence(plural)}` : body.filterScope === 'RecentlyViewed' ? 'Recently Viewed' : `All ${inSentence(plural)}`);

/** "50+ items • Sorted by Company • Filtered by All leads - Status • Updated a few seconds ago" */
export function statusLine(input: { readonly shown: number; readonly total: number | null; readonly sort: string | null; readonly body: ListBody; readonly describe: DescribeView | null; readonly plural: string; readonly updated: string; readonly whose?: string | null }): string {
  const { shown, total, sort, body, describe, plural, updated } = input;
  const count = total === null || total > shown ? `${shown}+ items` : total === 1 ? '1 item' : `${total} items`;
  const names = [...new Set((body.filters ?? []).map((f) => labelOf(describe, f.field)))];
  const many = names.length > 3;
  return [count, sort && `Sorted by ${sort}`, body.filterScope !== 'RecentlyViewed' && `Filtered by ${input.whose ?? scopeWords(body, plural)}${names.length && !many ? ` - ${names.join(', ')}` : ''}`, many && `${names.length} more filters applied`, `Updated ${updated}`].filter(Boolean).join(' • ');
}
