import { useMemo } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { useLoad, type Loaded } from '../../../sales/api/context';
import { useReportApi } from '../api';
import { widgetKind, widgetsOf } from '../model/dashboard';
import { FieldBook } from '../model/fields';
import type { FilterSource } from '../model/filter-fields';

/** The widgets of a dashboard that show a report, each with the fields of its report. */
export function useFilterSources(body: JsonObject): Pick<Loaded<unknown>, 'loading' | 'error'> & { readonly sources: readonly FilterSource[]; readonly count: number } {
  const api = useReportApi();
  const widgets = widgetsOf(body).filter((w) => widgetKind(w.raw) === 'report' && text(w.raw['report']));
  const names = [...new Set(widgets.map((w) => text(w.raw['report'])!))].sort();
  const books = useLoad(`filter books ${names.join(' ')}`, async () => new Map(await Promise.all(names.map(async (name): Promise<[string, FieldBook]> => {
    const design = (await api.design(name)).body as JsonObject;
    const type = text(design['reportType']);
    return [name, new FieldBook(type ? await api.fields(type) : null, design)];
  }))));
  const sources = useMemo((): FilterSource[] => widgets.flatMap((w) => {
    const report = text(w.raw['report'])!;
    const book = books.data?.get(report);
    return book ? [{ widget: w.id, title: text(w.raw['title']) ?? text(w.raw['header']) ?? report, book }] : [];
  }), [books.data, body]);
  return { sources, count: widgets.length, loading: books.loading, error: books.error };
}
