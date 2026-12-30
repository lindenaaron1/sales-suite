import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, text } from '../../../../../packages/platform/src/reports/body';
import { Button, Checkbox, colorAt, Combobox, Input, REPORT_PALETTES, type PaletteName } from '../../../ui';
import { CHART_SORTS, kindOfType, LEGENDS, measuresOf, paletteOf, readMeasure, REPORT_TILES, summariesOf, typeOfKind, writeMeasure } from '../model/chart';
import type { FieldBook } from '../model/fields';
import { chartOf, groupsOf, setChart } from '../model/report';
import { Tiles } from './Tiles';

export const Swatches = ({ palette }: { readonly palette: PaletteName }) => <span className="rp-swatches" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ background: colorAt(palette, i) }} />)}</span>;

export interface ChartPanelProps {
  readonly body: JsonObject;
  readonly book: FieldBook;
  readonly onChange: (body: JsonObject, key?: string) => void;
}
/** Chart Properties, behind the gear of a report's chart. */
export function ChartPanel({ body, book, onChange }: ChartPanelProps) {
  const chart = chartOf(body);
  if (!chart) return null;
  const set = (change: JsonObject, key?: string): void => onChange(setChart(body, { ...chart, ...change }), key && `chart ${key}`);
  const kind = kindOfType(text(chart['chartType']));
  const groups = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].map((g) => ({ value: g.field, label: book.label(g.field) }));
  const first = text(chart['groupingColumn']) ?? groups[0]?.value ?? null;
  const second = text(chart['secondaryGroupingColumn']);
  const [y, x] = summariesOf(chart);
  const measures = measuresOf(body, book);
  const palette = paletteOf(text(chart['palette']), 'report');
  const axes = ['bar', 'column', 'barStacked', 'columnStacked', 'line'].includes(kind.tile);
  const lying = kind.tile === 'bar' || kind.tile === 'barStacked';
  const [valueName, groupName] = axes ? (lying ? ['X-Axis', 'Y-Axis'] : ['Y-Axis', 'X-Axis']) : ['Value', kind.tile === 'scatter' ? 'Group By' : 'Sliced By'];
  const choose = (tile: string): void => {
    const stacked = tile.endsWith('Stacked');
    const other = groups.find((g) => g.value !== first)?.value;
    set({
      chartType: typeOfKind({ tile, full: stacked && kind.full, cumulative: tile === 'line' && kind.cumulative }, 'inReport'), ...(stacked && !second && other && { secondaryGroupingColumn: other }), ...((tile === 'donut' || tile === 'funnel') && { secondaryGroupingColumn: null }),
      ...(tile === 'scatter' && { chartSummaries: [{ ...writeMeasure(readMeasure(y, body)), axisBinding: 'y' }, { ...writeMeasure(x ? readMeasure(x, body) : measures.find((m) => m.value !== readMeasure(y, body))?.value ?? 'RowCount'), axisBinding: 'x' }] }),
      ...(tile !== 'scatter' && x && { chartSummaries: [{ ...y, axisBinding: 'y' }] }),
    });
  };
  const measure = (key: string, at: 0 | 1): void => set({ chartSummaries: [at === 0 ? { ...writeMeasure(key), axisBinding: 'y' } : y ?? writeMeasure('RowCount'), ...(at === 1 ? [{ ...writeMeasure(key), axisBinding: 'x' }] : x ? [x] : [])] });
  // Charts with axes ask for the group first.
  const groupBox = <Combobox label={groupName!} options={groups} value={first} onChange={(g) => g && set({ groupingColumn: g, ...(g === second && { secondaryGroupingColumn: null }) })} />;
  return (
    <div className="lb-form rp-chart-form">
      <Tiles tiles={REPORT_TILES} value={kind.tile} labelOf={(t) => t.label} onChange={choose} refusal={(t) => (t.stacked && groups.length < 2 ? `${t.label}: group the report by a second field first.` : null)} />
      <h3 className="rp-side-title">Chart Attributes</h3>
      <Input label="Chart Title" value={text(chart['title']) ?? ''} maxLength={255} onChange={(title) => set({ title }, 'title')} />
      {axes ? groupBox : null}
      <Combobox label={valueName!} options={measures} value={readMeasure(y, body)} onChange={(m) => m && measure(m, 0)} />
      {kind.tile === 'scatter' ? <Combobox label="X-Axis" options={measures} value={readMeasure(x, body)} onChange={(m) => m && measure(m, 1)} /> : null}
      {axes ? null : groupBox}
      {axes && groups.length > 1 ? <Combobox label={kind.tile.endsWith('Stacked') ? 'Stack By' : 'Group By'} noneOption={!kind.tile.endsWith('Stacked')} options={groups.filter((g) => g.value !== first)} value={second} onChange={(g) => set({ secondaryGroupingColumn: g })} /> : null}
      {kind.tile.endsWith('Stacked') ? <Checkbox label="Stack to 100%" checked={kind.full} onChange={(full) => set({ chartType: typeOfKind({ ...kind, full }, 'inReport') })} /> : null}
      {kind.tile === 'line' ? <Checkbox label="Cumulative" checked={kind.cumulative} onChange={(cumulative) => set({ chartType: typeOfKind({ ...kind, cumulative }, 'inReport') })} /> : null}
      <div><Combobox label="Palette" options={REPORT_PALETTES.map((p) => ({ value: p.name, label: p.label }))} value={palette} onChange={(p) => p && set({ palette: p })} /><Swatches palette={palette} /></div>
      {axes ? <Checkbox label="Show Reference Line" checked={chart['referenceLine'] !== undefined && chart['referenceLine'] !== null} onChange={(on) => set({ referenceLine: on ? 0 : null })} /> : null}
      {axes && number(chart['referenceLine']) !== null ? <Input type="number" scale={null} label="Reference Line Value" value={number(chart['referenceLine'])} onChange={(n) => set({ referenceLine: n ?? 0 }, 'line')} /> : null}
      <Checkbox label="Show Values" checked={chart['showValues'] === true} onChange={(showValues) => set({ showValues })} />
      {kind.tile === 'donut' || kind.tile === 'funnel' ? <Checkbox label="Show Percentages" checked={chart['showPercentage'] === true} onChange={(showPercentage) => set({ showPercentage })} /> : null}
      {kind.tile === 'donut' ? <Checkbox label="Show Total" checked={chart['showTotal'] === true} onChange={(showTotal) => set({ showTotal })} /> : null}
      <Combobox label="Sort Report Charts" noneOption placeholder="As in the report" options={CHART_SORTS} value={text(chart['sortBy'])} onChange={(sortBy) => set({ sortBy })} />
      <Combobox label="Legend Position" options={LEGENDS} value={LEGENDS.find((l) => l.value.toLowerCase() === text(chart['legendPosition'])?.toLowerCase())?.value ?? 'Right'} onChange={(legendPosition) => legendPosition && set({ legendPosition })} />
      <Button variant="base" className="rp-start" onClick={() => onChange(setChart(body, null))}>Remove Chart</Button>
    </div>
  );
}
