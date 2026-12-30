// Which field of each widget's report a dashboard filter works on. A filter starts with the same field everywhere, and
// each widget can take another one of the same kind, or none.
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import type { ListOption } from '../../../ui';
import { columnsOfFilter, filtersOf } from './dashboard';
import { isNumber, type FieldBook, type ReportField } from './fields';
import { put } from './report';

/** One widget with a report, and the fields of that report. */
export interface FilterSource { readonly widget: string; readonly title: string; readonly book: FieldBook }

/** One field in several reports: its section and its own name are the same, whatever the way to it from each report's main object. */
export const keyOf = (f: ReportField): string => `${f.section} ${f.made ? f.name : f.name.slice(Math.max(f.name.lastIndexOf('.'), f.name.lastIndexOf('$')) + 1)}`;
export const sameFieldIn = (book: FieldBook, field: ReportField): ReportField | null => book.all.find((f) => keyOf(f) === keyOf(field)) ?? null;

const kindOf = (f: ReportField): string => (f.isDate ? 'date' : isNumber(f) ? 'number' : f.type === 'boolean' || f.type === 'multipicklist' ? f.type : 'text');
/** The fields the filter's values make sense for: a date can't be compared with a word. */
export const choicesFor = (book: FieldBook, field: ReportField): ListOption[] => book.options((f) => kindOf(f) === kindOf(field));

/** The field a filter is about: the first one it works on. Null when it works on no widget. */
export function fieldOfFilter(body: JsonObject, at: number, sources: readonly FilterSource[]): ReportField | null {
  const columns = columnsOfFilter(body, at);
  for (const { widget, book } of sources) {
    const found = book.find(columns.get(widget));
    if (found) return found;
  }
  return null;
}

/** For a widget that is put on a dashboard with filters: each filter takes the same field of its report, where there is one. */
export const columnsAtStart = (body: JsonObject, sources: readonly FilterSource[], book: FieldBook): readonly (string | null)[] =>
  filtersOf(body).map((_, i) => { const field = fieldOfFilter(body, i, sources); return field && (sameFieldIn(book, field)?.name ?? null); });

export const hasFilterColumns = (raw: JsonObject): boolean => raw['dashboardFilterColumns'] !== undefined;
export const readFilterColumns = (raw: JsonObject, count: number): readonly (string | null)[] => {
  const own = objects(raw['dashboardFilterColumns']).map((c) => text(c['column']));
  return Array.from({ length: count }, (_, i) => own[i] ?? null);
};
export const writeFilterColumns = (raw: JsonObject, columns: readonly (string | null)[]): JsonObject => put(raw, 'dashboardFilterColumns', columns.length === 0 ? undefined : columns.map((column) => ({ column })));
