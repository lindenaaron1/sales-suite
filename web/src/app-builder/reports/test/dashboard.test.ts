import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { kindOfType, paletteOf, typeOfKind } from '../model/chart';
import { addWidget, columnsOfFilter, filtersOf, freeSpot, newDashboard, placeWidget, putFilter, removeFilter, settle, setGrid, widgetsOf, withIds, type Widget } from '../model/dashboard';
import { choicesFor, columnsAtStart, fieldOfFilter, hasFilterColumns, keyOf, readFilterColumns, writeFilterColumns } from '../model/filter-fields';
import { FieldBook, type ReportField, type ReportTypeFields } from '../model/fields';
import { addGroup, newReport, toggleAggregate } from '../model/report';
import { setTableColumns, setTile, startWidget, tableColumns, tableOptions, widgetGroups } from '../model/widget';
import { pulled, stacked } from '../dashboard/place';
import { agoWords, FRESH_MS, isOld } from '../dashboard/ago';
import { foldersOf, itemsOf, matches, type ListItem } from '../home/sections';
import { writer } from '../view/ChartView';
import type { ReportChart } from '../../../../../packages/platform/src/reports/result';
import { HOURS, problemOf, startOf } from '../model/subscription';

const place = (column: number, row: number, width: number, height: number) => ({ column, row, width, height });
const widget = (id: string, ...p: [number, number, number, number]): Widget => ({ id, raw: {}, place: place(...p) });
const TYPE: ReportTypeFields = {
  name: 'Leads', label: 'Leads', baseObject: 'Lead', sections: [{ label: 'Lead', fields: [
    { name: 'Company', label: 'Company', type: 'string', groupable: true, summarizable: false, isDate: false },
    { name: 'Status', label: 'Status', type: 'picklist', groupable: true, summarizable: false, isDate: false, picklist: [{ value: 'New', label: 'New' }] },
    { name: 'Amount__c', label: 'Amount', type: 'currency', groupable: false, summarizable: true, isDate: false },
  ] }],
};
const report = toggleAggregate(addGroup(newReport('Leads', 'Leads', ['Company', 'Amount__c']), 'down', 'Status', false), 'Amount__c', 'Sum');
const book = new FieldBook(TYPE, report);

describe('the same field in several reports', () => {
  const field = (section: string, name: string) => keyOf({ ...book.all[0]!, section, name, made: null } as ReportField);
  it('is one choice, whatever the way to it', () => {
    expect(field('Lead', 'Who.Status')).toBe(field('Lead', 'Status'));
    expect(field('Lead', 'Leads$Status')).toBe(field('Lead', 'Status'));
    expect(field('Lead: Lead Owner', 'Who.Owner.Name')).toBe(field('Lead: Lead Owner', 'Owner.Name'));
  });
  it('is not the field of another record', () => {
    expect(field('Lead', 'Name')).not.toBe(field('Lead: Lead Owner', 'Owner.Name'));
    expect(field('Lead', 'Status')).not.toBe(field('Task', 'Status'));
  });
});

describe('the field each widget filters by', () => {
  const status = [{ name: 'Status', values: [{ operator: 'equals', values: ['New'], label: 'New' }] }];
  const start = addWidget(addWidget(newDashboard('D', '', null, 'u'), { componentType: 'Bar', report: 'Leads', title: 'One' }), { componentType: 'Bar', report: 'Leads', title: 'Two' });
  const [one, two] = widgetsOf(start).map((w) => w.id) as [string, string];
  const sources = [one, two].map((id) => ({ widget: id, title: id, book }));
  it('can differ from widget to widget, or be none', () => {
    const body = putFilter(start, 0, status[0]!, new Map([[two, 'Company']]));
    expect(widgetsOf(body).map((w) => readFilterColumns(w.raw, 1))).toEqual([[null], ['Company']]);
    expect(fieldOfFilter(body, 0, sources)?.name).toBe('Company');
    expect(fieldOfFilter(putFilter(start, 0, status[0]!, new Map()), 0, sources)).toBeNull();
  });
  it('offers only fields that the values fit', () => {
    expect(choicesFor(book, book.find('Status')!).map((o) => o.value)).toEqual(['Company', 'Status']);
    expect(choicesFor(book, book.find('Amount__c')!).map((o) => o.value)).toEqual(['Amount__c']);
  });
  it('is found by itself for a widget that is added later', () => {
    const body = putFilter(start, 0, status[0]!, new Map([[one, 'Status']]));
    expect(columnsAtStart(body, sources, book)).toEqual(['Status']);
    expect(columnsAtStart(body, sources, new FieldBook({ ...TYPE, sections: [{ label: 'Task', fields: TYPE.sections[0]!.fields }] }))).toEqual([null]);
    const raw = writeFilterColumns({ report: 'Leads' }, ['Status', null]);
    expect([hasFilterColumns(raw), readFilterColumns(raw, 2), hasFilterColumns({ report: 'Leads' })]).toEqual([true, ['Status', null], false]);
  });
});

describe('the grid', () => {
  it('pushes covered widgets down, one after the other', () => {
    const next = settle([widget('a', 0, 0, 6, 4), widget('b', 0, 4, 6, 4), widget('c', 6, 0, 6, 4)], 'c', place(0, 0, 6, 4), 12);
    expect(next.map((w) => [w.id, w.place.column, w.place.row])).toEqual([['a', 0, 4], ['b', 0, 8], ['c', 0, 0]]);
  });
  it('finds the first free spot', () => {
    expect(freeSpot([widget('a', 0, 0, 6, 4)], { width: 6, height: 4 }, 12)).toEqual(place(6, 0, 6, 4));
    expect(freeSpot([widget('a', 0, 0, 12, 4)], { width: 6, height: 4 }, 12)).toEqual(place(0, 4, 6, 4));
  });
  it('stands in one column in a narrow place, in reading order', () => {
    const one = stacked([widget('c', 0, 4, 6, 4), widget('b', 6, 0, 6, 3), widget('a', 0, 0, 6, 4)], 12);
    expect(one.map((w) => [w.id, w.place])).toEqual([['a', place(0, 0, 12, 4)], ['b', place(0, 4, 12, 3)], ['c', place(0, 7, 12, 4)]]);
  });
  it('keeps every share of the width on another grid', () => {
    const body = placeWidget(addWidget(newDashboard('T', '', null, 'u'), { componentType: 'Bar' }), 'widget_1', place(6, 0, 6, 4));
    expect(widgetsOf(setGrid(body, 9))[0]?.place).toMatchObject({ column: 5, width: 4 });
  });
  it('pulls an edge no further than the grid and the smallest size', () => {
    expect(pulled(place(6, 2, 4, 4), 'e', 9, 0, 12)).toEqual(place(6, 2, 6, 4));
    expect(pulled(place(6, 2, 4, 4), 'w', 9, 0, 12)).toEqual(place(8, 2, 2, 4));
    expect(pulled(place(6, 2, 4, 4), 'n', 0, -9, 12)).toEqual(place(6, 0, 4, 6));
    expect(pulled(place(6, 2, 4, 4), 'move', 9, -9, 12)).toEqual(place(8, 0, 4, 4));
  });
  it('gives widgets of an older design an id each, and changes nothing else', () => {
    const body: JsonObject = { dashboardGridComponents: [{ columnIndex: 0, dashboardComponent: { title: 'A' } }, { columnIndex: 6, dashboardComponent: { title: 'B', id: 'widget_1' } }] };
    const ids = widgetsOf(withIds(body)).map((w) => w.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[1]).toBe('widget_1');
  });
});

describe('dashboard filters', () => {
  it('stay with the widgets they work on', () => {
    const body = addWidget(addWidget(newDashboard('T', '', null, 'u'), { report: 'A' }), { report: 'B' });
    const one = putFilter(body, 0, { name: 'Status', values: [{ operator: 'equals', values: ['New'], label: 'New' }] }, new Map([['widget_1', 'Status']]));
    const two = putFilter(one, 1, { name: 'Owner', values: [] }, new Map([['widget_1', 'Owner'], ['widget_2', 'OwnerId']]));
    expect(filtersOf(two).map((f) => f.name)).toEqual(['Status', 'Owner']);
    expect([...columnsOfFilter(removeFilter(two, 0), 0)]).toEqual([['widget_1', 'Owner'], ['widget_2', 'OwnerId']]);
  });
});

describe('widgets', () => {
  it('start with the groups of their report', () => {
    expect(startWidget({}, 'Leads', 'Leads', report)).toMatchObject({ componentType: 'Bar', groupingColumn: 'Status', report: 'Leads', title: 'Leads' });
    expect(startWidget({}, 'Plain', 'Plain', newReport('Leads', 'Plain', ['Company']))['componentType']).toBe('FlexTable');
  });
  it('fill in what another picture needs', () => {
    const bar = startWidget({}, 'Leads', 'Leads', report);
    expect(widgetGroups(setTile(bar, 'metric', report, book))).toEqual([]);
    expect(setTile(bar, 'scatter', report, book)['chartSummary']).toHaveLength(2);
    expect(widgetGroups(setTile(setTile(bar, 'metric', report, book), 'donut', report, book))).toEqual(['Status']);
  });
  it('write the columns of a table', () => {
    const raw = setTableColumns({}, ['Status', 'RowCount', 'Amount__c:Sum']);
    expect(tableColumns(raw)).toEqual(['Status', 'RowCount', 'Amount__c:Sum']);
    expect(tableOptions(report, book).map((o) => o.value)).toEqual(expect.arrayContaining(['Status', 'RowCount', 'Amount__c:Sum', 'Company']));
  });
  it('read and write every kind of chart', () => {
    for (const type of ['HorizontalBar', 'VerticalColumnStacked', 'LineCumulative', 'Donut', 'Funnel', 'Scatter']) expect(typeOfKind(kindOfType(type), 'inReport')).toBe(type);
    for (const type of ['BarStacked100', 'Metric', 'Gauge', 'FlexTable']) expect(typeOfKind(kindOfType(type), 'onDashboard')).toBe(type);
    expect(paletteOf('Mineral (Accessible)', 'dashboard')).toBe('mineral');
    expect(paletteOf('unknown', 'dashboard')).toBe('aurora');
  });
});

describe('the lists', () => {
  const item = (name: string, more: Partial<ListItem> = {}): ListItem => ({ name, label: name, description: null, folder: null, folderLabel: null, mine: true, updatedAt: '2026-01-01T00:00:00Z', updatedBy: 'u', ...more });
  const items = [item('A', { viewedAt: '2026-01-01T00:00:00Z', folder: 'F', folderLabel: 'Folder' }), item('B', { viewedAt: '2026-01-02T00:00:00Z'  }), item('C', { createdBy: 'me' })];
  const names = (view: Parameters<typeof itemsOf>[1]): string[] => itemsOf(items, view, 'me', (i) => i.name === 'C').map((i) => i.name);
  it('sort the items into the entries of the menu', () => {
    expect([names('recent'), names('mine'), names('all'), names('starred'), names('folder:F')]).toEqual([['B', 'A'], ['C'], ['A', 'B', 'C'], ['C'], ['A']]);
  });
  it('know the folders and find words', () => {
    const folders = foldersOf(items, [{ name: 'F', label: 'Folder', createdBy: 'other', level: 'manage' }, { name: 'E', label: 'Empty', createdBy: 'me', level: 'manage' }]);
    expect(folders).toEqual([{ name: 'E', label: 'Empty', createdBy: 'me', count: 0 }, { name: 'F', label: 'Folder', createdBy: 'other', count: 1 }]);
    expect(foldersOf(items)).toEqual([{ name: 'F', label: 'Folder', createdBy: null, count: 1 }]);
    expect(items.filter((i) => matches(i, 'fold')).map((i) => i.name)).toEqual(['A']);
  });
  it('start a subscription with every weekday, and want at least one day a week', () => {
    expect([HOURS[0], HOURS[12], HOURS[23]].map((h) => h?.label)).toEqual(['12:00 AM', '12:00 PM', '11:00 PM']);
    const weekly = { ...startOf(null), frequency: 'weekly' } as const;
    expect([weekly.weekdays, problemOf(weekly), problemOf({ ...weekly, weekdays: [] }), problemOf({ ...weekly, frequency: 'daily', weekdays: [] })]).toEqual([[1, 2, 3, 4, 5], null, 'Choose at least one day.', null]);
  });
  it('say how old numbers are', () => {
    const now = Date.parse('2026-01-05T00:00:00Z');
    expect([agoWords('2026-01-02T00:00:00Z', now), agoWords('2026-01-04T23:00:00Z', now), agoWords('2026-01-04T23:59:50Z', now)]).toEqual(['3 days ago', '1 hour ago', 'just now']);
  });
});

describe('the numbers of a chart', () => {
  it('are short on every place of the axis, also where a bar has just that value; beside the bar stands what the server wrote', () => {
    const chart = { valueType: 'currency', series: [{ label: 'Amount', values: [30_000, 12_500], labels: ['$30,000.00', '$12,500.00'] }], total: { value: 42_500, label: '$42,500.00' } } as unknown as ReportChart;
    const { axis, short } = writer(chart);
    expect([10_000, 20_000, 30_000, 40_000].map(axis)).toEqual(['$10K', '$20K', '$30K', '$40K']);
    expect([short(30_000), short(40_000)]).toEqual(['$30,000.00', '$40K']);
  });
});

describe('the kept numbers of a dashboard', () => {
  it('are old after a minute, and are brought up to date when it is opened', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const at = (ms: number) => new Date(now - ms).toISOString();
    expect([isOld(at(0), now), isOld(at(FRESH_MS - 1), now), isOld(at(FRESH_MS + 1), now)]).toEqual([false, false, true]);
  });
});
