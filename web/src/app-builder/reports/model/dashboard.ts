// Changes to a dashboard's body and the places of its widgets on the grid.
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, objects, text } from '../../../../../packages/platform/src/reports/body';
import { put } from './report';

export const MOST_WIDGETS = 25;
export const MOST_FILTERS = 5;
export const MOST_VALUES = 50;

export interface Place { readonly column: number; readonly row: number; readonly width: number; readonly height: number }
export interface Widget { readonly id: string; readonly place: Place; readonly raw: JsonObject }
export type WidgetKind = 'report' | 'text' | 'image';

/** The least a widget can be, on 12 columns. */
export const LEAST = { width: 2, height: 2 } as const;
const START: Readonly<Record<WidgetKind, Pick<Place, 'width' | 'height'>>> = { report: { width: 6, height: 8 }, text: { width: 12, height: 2 }, image: { width: 4, height: 4 } };

export const newDashboard = (title: string, description: string, folder: string | null, runningUser: string): JsonObject => ({
  title, description, ...(folder && { folder }), dashboardType: 'SpecifiedUser', runningUser, gridColumns: 12, theme: 'light', palette: 'aurora', dashboardFilters: [], dashboardGridComponents: [],
});

export const gridColumns = (body: JsonObject): number => number(body['gridColumns']) ?? 12;
const itemsOf = (body: JsonObject): JsonObject[] => objects(body['dashboardGridComponents']);
const rawOf = (item: JsonObject): JsonObject => objects(item['dashboardComponent'])[0] ?? {};
/** The key of a widget's result, as the engine names it. */
const idOf = (raw: JsonObject, at: number): string => text(raw['id']) ?? text(raw['name']) ?? String(at);

export const widgetsOf = (body: JsonObject): Widget[] => itemsOf(body).map((item, i) => {
  const raw = rawOf(item);
  return { id: idOf(raw, i), raw, place: { column: number(item['columnIndex']) ?? 0, row: number(item['rowIndex']) ?? 0, width: number(item['colSpan']) ?? 1, height: number(item['rowSpan']) ?? 1 } };
});
const written = ({ column, row, width, height }: Place): JsonObject => ({ columnIndex: column, rowIndex: row, colSpan: width, rowSpan: height });
const withWidgets = (body: JsonObject, widgets: readonly Widget[]): JsonObject => put(body, 'dashboardGridComponents', widgets.map(({ id, place, raw }) => ({ ...written(place), dashboardComponent: { ...raw, id } })));

/** Before the first change every widget gets an id of its own: a result is kept by it, and a place in the list changes. */
export function withIds(body: JsonObject): JsonObject {
  if (itemsOf(body).every((i) => text(rawOf(i)['id']) ?? text(rawOf(i)['name']))) return body;
  const taken = new Set(widgetsOf(body).map((w) => w.id));
  let n = 0;
  const free = (): string => { do n += 1; while (taken.has(`widget_${n}`)); return `widget_${n}`; };
  return put(body, 'dashboardGridComponents', itemsOf(body).map((item) => { const raw = rawOf(item); return text(raw['id']) ?? text(raw['name']) ? item : { ...item, dashboardComponent: { ...raw, id: free() } }; }));
}
export function freeId(body: JsonObject): string {
  const taken = new Set(widgetsOf(body).map((w) => w.id));
  let n = 1;
  while (taken.has(`widget_${n}`)) n += 1;
  return `widget_${n}`;
}

const overlap = (a: Place, b: Place): boolean => a.column < b.column + b.width && b.column < a.column + a.width && a.row < b.row + b.height && b.row < a.row + a.height;
export const fit = (p: Place, columns: number): Place => {
  const width = Math.max(1, Math.min(columns, Math.round(p.width)));
  return { width, height: Math.max(1, Math.round(p.height)), column: Math.max(0, Math.min(columns - width, Math.round(p.column))), row: Math.max(0, Math.round(p.row)) };
};

/** Puts one widget at a place; the ones it covers move down, and so do those they then cover. */
export function settle(widgets: readonly Widget[], id: string, place: Place, columns: number): Widget[] {
  const moving = widgets.find((w) => w.id === id);
  if (!moving) return [...widgets];
  const fixed: Widget[] = [{ ...moving, place: fit(place, columns) }];
  const rest = widgets.filter((w) => w.id !== id).sort((a, b) => a.place.row - b.place.row || a.place.column - b.place.column);
  for (const w of rest) {
    let own = w.place;
    for (let hit = fixed.find((f) => overlap(f.place, own)); hit; hit = fixed.find((f) => overlap(f.place, own))) own = { ...own, row: hit.place.row + hit.place.height };
    fixed.push({ ...w, place: own });
  }
  const at = new Map(fixed.map((f) => [f.id, f]));
  return widgets.map((w) => at.get(w.id)!);
}
export const placeWidget = (body: JsonObject, id: string, place: Place): JsonObject => withWidgets(body, settle(widgetsOf(body), id, place, gridColumns(body)));

/** The first free spot of this size, from the top. */
export function freeSpot(widgets: readonly Widget[], { width, height }: Pick<Place, 'width' | 'height'>, columns: number): Place {
  const wide = Math.min(width, columns);
  const end = Math.max(0, ...widgets.map((w) => w.place.row + w.place.height));
  for (let row = 0; row < end; row += 1) {
    for (let column = 0; column + wide <= columns; column += 1) {
      const place = { column, row, width: wide, height };
      if (!widgets.some((w) => overlap(w.place, place))) return place;
    }
  }
  return { column: 0, row: end, width: wide, height };
}

export const widgetKind = (raw: JsonObject): WidgetKind => (/^(text|richtext)$/i.test(text(raw['componentType']) ?? '') ? 'text' : /^image$/i.test(text(raw['componentType']) ?? '') ? 'image' : 'report');
export function addWidget(body: JsonObject, raw: JsonObject): JsonObject {
  const widgets = widgetsOf(body);
  if (widgets.length >= MOST_WIDGETS) return body;
  return withWidgets(body, [...widgets, { id: freeId(body), raw, place: freeSpot(widgets, START[widgetKind(raw)], gridColumns(body)) }]);
}
export const changeWidget = (body: JsonObject, id: string, raw: JsonObject): JsonObject => withWidgets(body, widgetsOf(body).map((w) => (w.id === id ? { ...w, raw } : w)));
export const removeWidget = (body: JsonObject, id: string): JsonObject => withWidgets(body, widgetsOf(body).filter((w) => w.id !== id));

/** Another grid keeps every widget's share of the width. */
export function setGrid(body: JsonObject, columns: number): JsonObject {
  const old = gridColumns(body);
  if (old === columns) return body;
  let widgets = widgetsOf(body).map((w) => {
    const column = Math.round((w.place.column * columns) / old);
    const end = Math.round(((w.place.column + w.place.width) * columns) / old);
    return { ...w, place: fit({ ...w.place, column, width: Math.max(1, end - column) }, columns) };
  });
  for (const w of [...widgets].sort((a, b) => a.place.row - b.place.row)) widgets = settle(widgets, w.id, widgets.find((x) => x.id === w.id)!.place, columns);
  return withWidgets(put(body, 'gridColumns', columns), widgets);
}

// ---------------------------------------------------------------- filters

export interface FilterValue { readonly operator: string; readonly values: readonly string[]; readonly label: string }
export interface DashboardFilter { readonly name: string; readonly values: readonly FilterValue[] }
export const filtersOf = (body: JsonObject): DashboardFilter[] => objects(body['dashboardFilters']).map((f) => ({
  name: text(f['name']) ?? '',
  values: objects(f['dashboardFilterOptions']).map((o) => {
    const values = (Array.isArray(o['values']) ? o['values'] : [o['values'] ?? '']).map(String);
    return { operator: text(o['operator']) ?? 'equals', values, label: text(o['label']) ?? values.join(', ') };
  }),
}));
const filterColumns = (raw: JsonObject, count: number): (string | null)[] => { const own = objects(raw['dashboardFilterColumns']).map((c) => text(c['column'])); return Array.from({ length: count }, (_, i) => own[i] ?? null); };
/** The field a filter works on in each widget's report, by the widget's id. */
export const columnsOfFilter = (body: JsonObject, at: number): ReadonlyMap<string, string> =>
  new Map(widgetsOf(body).flatMap((w) => { const column = filterColumns(w.raw, at + 1)[at]; return column ? [[w.id, column] as const] : []; }));

function withFilters(body: JsonObject, filters: readonly DashboardFilter[], columns: (widget: Widget) => readonly (string | null)[]): JsonObject {
  const next = put(body, 'dashboardFilters', filters.map((f) => ({ name: f.name, dashboardFilterOptions: f.values.map(({ operator, values, label }) => ({ operator, values: [...values], label })) })));
  return withWidgets(next, widgetsOf(body).map((w) => ({ ...w, raw: put(w.raw, 'dashboardFilterColumns', filters.length === 0 ? undefined : columns(w).map((column) => ({ column }))) })));
}
/** `at` past the end adds the filter. `fields`: the report field for each widget it works on. */
export function putFilter(body: JsonObject, at: number, filter: DashboardFilter, fields: ReadonlyMap<string, string>): JsonObject {
  const filters = filtersOf(body);
  const next = at < filters.length ? filters.map((f, i) => (i === at ? filter : f)) : [...filters, filter];
  const place = Math.min(at, filters.length);
  return withFilters(body, next, (w) => filterColumns(w.raw, next.length).map((c, i) => (i === place ? fields.get(w.id) ?? null : c)));
}
export function removeFilter(body: JsonObject, at: number): JsonObject {
  const filters = filtersOf(body);
  return withFilters(body, filters.filter((_, i) => i !== at), (w) => filterColumns(w.raw, filters.length).filter((_, i) => i !== at));
}
