// The settings of a dashboard's report widget, between its window and the design.
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import type { ListOption } from '../../../ui';
import { kindOfType, measuresOf, readMeasure, summariesOf, typeOfKind, widgetMeasures, writeMeasure } from './chart';
import type { FieldBook } from './fields';
import { chartOf, columnsOf, groupsOf, isJoined, put } from './report';

/** What a widget of this report starts as: the report's own chart, a bar for groups, or a table. */
export function startWidget(raw: JsonObject, report: string, label: string, body: JsonObject): JsonObject {
  const kept = Object.fromEntries(Object.entries(raw).filter(([k]) => ['id', 'name', 'subtitle', 'footer', 'theme'].includes(k)));
  const group = groupsOf(body, 'down')[0]?.field;
  const base: JsonObject = { ...kept, title: label, report, displayUnits: 'Auto', showValues: true };
  if (chartOf(body)) return { ...base, useReportChart: true, componentType: typeOfKind(kindOfType(text(chartOf(body)!['chartType'])), 'onDashboard') };
  return group && !isJoined(body) ? { ...base, componentType: 'Bar', groupingColumn: group, chartSummary: { aggregate: 'RowCount' } } : { ...base, componentType: 'FlexTable' };
}

export const widgetTile = (raw: JsonObject): string => kindOfType(text(raw['componentType'])).tile;
export const widgetGroups = (raw: JsonObject): string[] => { const g = raw['groupingColumn']; return (Array.isArray(g) ? g : [g]).flatMap((x) => (typeof x === 'string' && x ? [x] : [])); };
export const setWidgetGroups = (raw: JsonObject, groups: readonly (string | null)[]): JsonObject => { const own = groups.filter((g): g is string => Boolean(g)); return put(raw, 'groupingColumn', own.length === 0 ? undefined : own.length === 1 ? own[0]! : own); };

/** Another picture for the same numbers: what the new one needs and the widget lacks is filled in from the report. */
export function setTile(raw: JsonObject, tile: string, body: JsonObject, book: FieldBook): JsonObject {
  const next = put({ ...raw, componentType: typeOfKind({ tile, full: false, cumulative: false }, 'onDashboard') }, 'useReportChart', undefined);
  if (tile === 'table') return next;
  const all = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].map((g) => g.field);
  const single = tile === 'metric' || tile === 'gauge';
  const groups = widgetGroups(raw);
  const first = groups[0] ?? all[0] ?? book.all.find((f) => f.groupable && f.picklist)?.name ?? null;
  const second = groups[1] ?? all.find((g) => g !== first) ?? null;
  const stacked = tile.endsWith('Stacked');
  const grouped = setWidgetGroups(next, single ? [] : [first, stacked ? second : null]);
  const [y, x] = summariesOf(raw);
  const main = writeMeasure(readMeasure(y, body));
  if (tile !== 'scatter') return { ...grouped, chartSummary: main };
  const other = x ? writeMeasure(readMeasure(x, body)) : writeMeasure(measuresOf(body, book).find((m) => m.value !== readMeasure(y, body))?.value ?? 'RowCount');
  return { ...grouped, chartSummary: [{ ...main, axisBinding: 'y' }, { ...other, axisBinding: 'x' }] };
}
export function setWidgetMeasure(raw: JsonObject, key: string, at: 0 | 1): JsonObject {
  if (widgetTile(raw) !== 'scatter') return { ...raw, chartSummary: writeMeasure(key) };
  const [y, x] = summariesOf(raw);
  return { ...raw, chartSummary: [{ ...(at === 0 ? writeMeasure(key) : y ?? writeMeasure('RowCount')), axisBinding: 'y' }, { ...(at === 1 ? writeMeasure(key) : x ?? writeMeasure('RowCount')), axisBinding: 'x' }] };
}

const flex = (raw: JsonObject): JsonObject => objects(raw['flexComponentProperties'])[0] ?? {};
/** The columns of a table: `Status`, `RowCount` or `Amount:Sum`. Empty: as in the report. */
export const tableColumns = (raw: JsonObject): string[] => objects(flex(raw)['flexTableColumn']).flatMap((c) => {
  const name = text(c['reportColumn']);
  const aggregate = text(c['aggregateType']);
  return name ? [name === 'RowCount' || !aggregate ? name : `${name}:${aggregate}`] : [];
});
export function setTableColumns(raw: JsonObject, columns: readonly string[]): JsonObject {
  const written = columns.map((key): JsonObject => { const at = key.lastIndexOf(':'); return key === 'RowCount' ? { reportColumn: key, aggregateType: 'RowCount' } : at < 0 ? { reportColumn: key } : { reportColumn: key.slice(0, at), aggregateType: key.slice(at + 1) }; });
  return put(raw, 'flexComponentProperties', { ...flex(raw), flexTableColumn: written });
}
export const tableSort = (raw: JsonObject): { readonly column: string | null; readonly descending: boolean } => {
  const info = objects(flex(raw)['flexTableSortInfo'])[0];
  return { column: text(info?.['sortColumn']), descending: !/asc|^1$/i.test(text(info?.['sortOrder']) ?? '') };
};
export const setTableSort = (raw: JsonObject, column: string | null, descending: boolean): JsonObject => put(raw, 'flexComponentProperties', put(flex(raw), 'flexTableSortInfo', column ? { sortColumn: column, sortOrder: descending ? 'Desc' : 'Asc' } : undefined));

/** What a table can show: groups and numbers of a grouped report, or the columns of a plain one. */
export function tableOptions(body: JsonObject, book: FieldBook): ListOption[] {
  const groups = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].map((g) => ({ value: g.field, label: book.label(g.field), group: 'Groups' }));
  const numbers = groups.length === 0 ? [] : widgetMeasures(body, book).map((m) => ({ value: m.value.endsWith(':Formula') ? m.value.slice(0, -8) : m.value, label: m.label, group: 'Summaries' }));
  return [...groups, ...numbers, ...columnsOf(body).map((c) => ({ value: c.field, label: book.label(c.field), group: 'Columns' }))];
}
/** Ready to be shown: a widget without a report would stop the preview of the whole dashboard. */
export const isFinished = (raw: JsonObject): boolean => /^(text|richtext|image)$/i.test(text(raw['componentType']) ?? '') || text(raw['report']) !== null;
