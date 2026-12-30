import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, text } from '../../../../../packages/platform/src/reports/body';
import { DASHBOARD_PALETTES, PALETTES, REPORT_PALETTES, type IconName, type ListOption, type PaletteName } from '../../../ui';
import type { FieldBook } from './fields';
import { columnsOf, groupsOf, madeOf, labelOfMade, nameOfMade, setChart } from './report';
import { measureWords } from './words';

export interface Tile {
  readonly id: string;
  readonly label: string;
  /** `chartType` of a report's chart; null where a report has no such chart. */
  readonly inReport: string | null;
  /** `componentType` of a dashboard's widget. */
  readonly onDashboard: string;
  /** Needs two groups. */
  readonly stacked?: boolean;
  /** The words on the dashboard's tiles. */
  readonly widgetLabel: string;
  readonly icon?: IconName;
}
export const TILES: readonly Tile[] = [
  { id: 'bar', label: 'Bar', widgetLabel: 'Horizontal Bar Chart', inReport: 'HorizontalBar', onDashboard: 'Bar' },
  { id: 'column', label: 'Column', widgetLabel: 'Vertical Bar Chart', inReport: 'VerticalColumn', onDashboard: 'Column' },
  { id: 'barStacked', label: 'Stacked Bar', widgetLabel: 'Stacked Horizontal Bar Chart', inReport: 'HorizontalBarStacked', onDashboard: 'BarStacked', stacked: true },
  { id: 'columnStacked', label: 'Stacked Column', widgetLabel: 'Stacked Vertical Bar Chart', inReport: 'VerticalColumnStacked', onDashboard: 'ColumnStacked', stacked: true },
  { id: 'line', label: 'Line', widgetLabel: 'Line Chart', inReport: 'Line', onDashboard: 'Line' },
  { id: 'donut', label: 'Donut', widgetLabel: 'Donut Chart', inReport: 'Donut', onDashboard: 'Donut' },
  { id: 'metric', label: 'Metric', widgetLabel: 'Metric Chart', inReport: null, onDashboard: 'Metric' },
  { id: 'gauge', label: 'Gauge', widgetLabel: 'Gauge Chart', inReport: null, onDashboard: 'Gauge' },
  { id: 'funnel', label: 'Funnel', widgetLabel: 'Funnel Chart', inReport: 'Funnel', onDashboard: 'Funnel' },
  { id: 'scatter', label: 'Scatter Plot', widgetLabel: 'Scatter Chart', inReport: 'Scatter', onDashboard: 'Scatter' },
  { id: 'table', label: 'Table', widgetLabel: 'Table', inReport: null, onDashboard: 'FlexTable' },
];
export const REPORT_TILES = TILES.filter((t) => t.inReport !== null);

export interface Kind { readonly tile: string; readonly full: boolean; readonly cumulative: boolean }
/** Reads the names as `chartKind` of the engine does, which can't be used here: it brings the engine's SQL along. */
export function kindOfType(type: string | null): Kind {
  const name = (type ?? '').toLowerCase();
  const kind = ['table', 'metric', 'gauge', 'funnel', 'donut', 'pie', 'scatter', 'column', 'bar', 'line'].find((k) => name.includes(k)) ?? 'bar';
  const full = name.includes('100');
  const stacked = (full || name.includes('stacked')) && (kind === 'bar' || kind === 'column');
  return { tile: stacked ? `${kind}Stacked` : kind === 'pie' ? 'donut' : kind, full, cumulative: name.includes('cumulative') };
}
/** `BarStacked100`, `LineCumulative`. */
export function typeOfKind({ tile, full, cumulative }: Kind, where: 'inReport' | 'onDashboard'): string {
  const known = TILES.find((t) => t.id === tile) ?? TILES[0]!;
  return `${known[where] ?? known.onDashboard}${full && known.stacked ? (where === 'inReport' ? 'To100' : '100') : ''}${cumulative && tile === 'line' ? 'Cumulative' : ''}`;
}

/** The first chart of a report: its first group and what it already sums up. */
export function newChart(body: JsonObject): JsonObject | null {
  const [first, second] = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')];
  if (!first) return null;
  const summed = columnsOf(body).find((c) => c.aggregates.length > 0);
  return {
    chartType: 'HorizontalBar', groupingColumn: first.field, ...(second && { secondaryGroupingColumn: second.field }),
    chartSummaries: [summed ? { aggregate: summed.aggregates[0]!, column: summed.field, axisBinding: 'y' } : { aggregate: 'RowCount', axisBinding: 'y' }], palette: 'reportDefault', legendPosition: 'Right', showValues: true,
  };
}
export const withNewChart = (body: JsonObject): JsonObject => { const chart = newChart(body); return chart ? setChart(body, chart) : body; };

export interface Measure { readonly column: string | null; readonly aggregate: string }
/** One text for a measure, for the lists: `Amount:Sum`, `RowCount`, or a formula's name. */
export const measureKey = ({ column, aggregate }: Measure): string => (aggregate === 'RowCount' || !column ? 'RowCount' : `${column}:${aggregate}`);
const FORMULA = 'Formula';

/** What a chart of this report can show: the record count, everything the columns sum up, and the summary formulas. */
export function measuresOf(body: JsonObject, book: FieldBook): ListOption[] {
  const summed = columnsOf(body).flatMap((c) => c.aggregates.map((aggregate) => ({ value: measureKey({ column: c.field, aggregate }), label: measureWords(book, c.field, aggregate) })));
  return [{ value: 'RowCount', label: 'Record Count' }, ...summed, ...madeOf(body, 'aggregates').map((f) => ({ value: `${nameOfMade(f)}:${FORMULA}`, label: labelOfMade(f) }))];
}
/** On a dashboard any number of the report's type can be measured, also one that is not a column. */
export function widgetMeasures(body: JsonObject, book: FieldBook): ListOption[] {
  const own = measuresOf(body, book);
  const more = book.all.filter((f) => f.summarizable && columnsOf(body).some((c) => c.field.toLowerCase() === f.name.toLowerCase()))
    .flatMap((f) => ['Sum', 'Average', 'Maximum', 'Minimum'].map((aggregate) => ({ value: measureKey({ column: f.name, aggregate }), label: measureWords(book, f.name, aggregate) })));
  return [...own, ...more.filter((m) => !own.some((o) => o.value.toLowerCase() === m.value.toLowerCase()))];
}
export function readMeasure(raw: JsonObject | undefined, body: JsonObject): string {
  const column = text(raw?.['column']);
  if (!column) return 'RowCount';
  if (madeOf(body, 'aggregates').some((f) => nameOfMade(f).toLowerCase() === column.toLowerCase())) return `${column}:${FORMULA}`;
  return measureKey({ column, aggregate: text(raw?.['aggregate']) ?? 'Sum' });
}
export function writeMeasure(key: string): JsonObject {
  const at = key.lastIndexOf(':');
  if (at < 0) return { aggregate: 'RowCount' };
  const [column, aggregate] = [key.slice(0, at), key.slice(at + 1)];
  return aggregate === FORMULA ? { column, aggregate: 'Sum' } : { column, aggregate };
}
export const summariesOf = (chart: JsonObject): JsonObject[] => objects(chart['chartSummaries'] ?? chart['chartSummary']);

const isPalette = (name: string): name is PaletteName => Object.hasOwn(PALETTES, name);
/** The palette by the name in a design. A name that is not one of these falls back to the usual one. */
export function paletteOf(name: string | null, where: 'report' | 'dashboard'): PaletteName {
  if (name && isPalette(name)) return name;
  const known = [...REPORT_PALETTES, ...DASHBOARD_PALETTES].find((p) => p.label.toLowerCase() === name?.toLowerCase());
  return known?.name ?? (where === 'report' ? 'reportDefault' : 'aurora');
}

export const DISPLAY_UNITS: readonly ListOption[] = [
  { value: 'Auto', label: 'Shortened Number' }, { value: 'Integer', label: 'Full Number' }, { value: 'Hundreds', label: 'Hundreds' }, { value: 'Thousands', label: 'Thousands' }, { value: 'Millions', label: 'Millions' },
  { value: 'Billions', label: 'Billions' }, { value: 'Trillions', label: 'Trillions' },
];
export const DECIMALS: readonly ListOption[] = [{ value: '-1', label: 'Automatic' }, ...[0, 1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))];
export const CHART_SORTS: readonly ListOption[] = [
  { value: 'RowLabelAscending', label: 'Label (A to Z)' }, { value: 'RowLabelDescending', label: 'Label (Z to A)' }, { value: 'RowValueAscending', label: 'Value (Ascending)' }, { value: 'RowValueDescending', label: 'Value (Descending)' },
];
export const LEGENDS: readonly ListOption[] = [{ value: 'Right', label: 'Right' }, { value: 'Bottom', label: 'Bottom' }, { value: 'None', label: 'None' }];
