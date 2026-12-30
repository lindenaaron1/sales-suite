import { useEffect, useMemo, useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { number, text } from '../../../../../packages/platform/src/reports/body';
import { useLoad } from '../../../sales/api/context';
import { Button, Checkbox, Combobox, InlineAlert, Input, Modal, RadioGroup, RANGE_COLORS, Spinner, type PaletteName } from '../../../ui';
import { useFields, useReportApi, type DashboardResult } from '../api';
import { Tiles } from '../builder/Tiles';
import { CHART_SORTS, DECIMALS, DISPLAY_UNITS, kindOfType, LEGENDS, readMeasure, summariesOf, TILES, typeOfKind, widgetMeasures } from '../model/chart';
import { filtersOf, newDashboard } from '../model/dashboard';
import { FieldBook } from '../model/fields';
import { choicesFor, columnsAtStart, fieldOfFilter, hasFilterColumns, readFilterColumns, writeFilterColumns } from '../model/filter-fields';
import { chartOf, isJoined, put } from '../model/report';
import { setTableColumns, setTableSort, setTile, setWidgetGroups, setWidgetMeasure, startWidget, tableColumns, tableOptions, tableSort, widgetGroups, widgetTile } from '../model/widget';
import { useFilterSources } from './useFilterSources';
import { WidgetCard } from './WidgetCard';
import { useAskToClose, useDiffers } from '../../frame/leave';

const PREVIEW = 'preview';
const NONE: JsonObject = {};

export interface WidgetWindowProps {
  /** The dashboard, for its filters. */
  readonly dashboard: JsonObject;
  /** Null for a new widget. */
  readonly raw: JsonObject | null;
  readonly palette: PaletteName;
  readonly theme: 'light' | 'dark';
  readonly runningUser: string;
  readonly onApply: (raw: JsonObject) => void;
  readonly onClose: () => void;
}
/** "Add Widget" and "Edit Widget" for a chart, a number, a gauge or a table of a report. */
export function WidgetWindow({ dashboard, raw: first, palette, theme, runningUser, onApply, onClose }: WidgetWindowProps) {
  const api = useReportApi();
  const [raw, setRaw] = useState<JsonObject>(first ?? { componentType: 'Bar' });
  const report = text(raw['report']);
  const reports = useLoad('list report', () => api.list('report'));
  const source = useLoad(report && `report design ${report}`, () => api.design(report!));
  const body = (source.data?.body as JsonObject | undefined) ?? NONE;
  const fields = useFields(text(body['reportType']));
  const book = useMemo(() => new FieldBook(fields.data, body), [fields.data, body]);
  // A report that was just chosen: once its design is here, the widget takes its chart or its groups over.
  const [starting, setStarting] = useState(false);
  const filters = filtersOf(dashboard);
  const { sources, loading: readingFilters } = useFilterSources(dashboard);
  /** The report was chosen here, so the dashboard's filters look for their field in it by themselves until somebody chooses. */
  const [fitted, setFitted] = useState(false);
  useEffect(() => {
    if (!starting || !source.data) return;
    setStarting(false);
    setFitted(true);
    setRaw((r) => startWidget(r, source.data!.name, source.data!.label, source.data!.body as JsonObject));
  }, [starting, source.data]);

  const set = (key: string, value: JsonObject[string] | undefined): void => setRaw(put(raw, key, value));
  const words = (key: string, label: string, max = 255) => <Input label={label} value={text(raw[key]) ?? ''} maxLength={max} onChange={(v) => set(key, v)} />;
  const flag = (key: string, label: string) => <Checkbox label={label} checked={raw[key] === true} onChange={(v) => set(key, v)} />;
  const waitsForFilters = filters.length > 0 && fitted && (readingFilters || fields.loading);
  const ready = report !== null && !starting && source.data !== null;
  const filterColumns = fitted && !hasFilterColumns(raw) ? columnsAtStart(dashboard, sources, book) : readFilterColumns(raw, filters.length);
  const apply = (): void => onApply(filters.length > 0 && (fitted || hasFilterColumns(raw)) ? writeFilterColumns(raw, filterColumns) : raw);
  const joined = isJoined(body);
  const usesReport = raw['useReportChart'] === true;
  const tile = widgetTile(raw);
  const kind = kindOfType(text(raw['componentType']));
  const isTable = tile === 'table';
  const single = tile === 'metric' || tile === 'gauge';
  const stacked = tile.endsWith('Stacked');
  const measures = widgetMeasures(body, book);
  const [y, x] = summariesOf(raw);
  const groups = widgetGroups(raw);
  const groupable = book.options((f) => f.groupable);
  const columns = tableColumns(raw);
  const sort = tableSort(raw);

  const { close } = useAskToClose(useDiffers(raw), onClose);
  return (
    <Modal title={first ? 'Edit Widget' : 'Add Widget'} size="large" flush onClose={close} footer={<><Button onClick={close}>Cancel</Button><Button variant="brand" disabled={!ready || waitsForFilters} onClick={apply}>{first ? 'Update' : 'Add'}</Button></>}>
      <div className="rp-widget-window">
        <div className="rp-widget-form lb-form">
          <Combobox label="Report" required searchable placeholder="Search reports..." error={reports.error} options={(reports.data ?? []).map((r) => ({ value: r.name, label: r.label, description: r.folderLabel ?? 'Private Reports' }))} value={report}
            onChange={(name) => { if (name && name !== report) { setRaw({ ...raw, report: name }); setStarting(true); } }} />
          {report ? <Button variant="base" className="rp-start" onClick={() => { setStarting(false); setRaw(put(raw, 'report', undefined)); }}>Unselect Report</Button> : null}
          {source.error ? <InlineAlert variant="error">{source.error}</InlineAlert> : null}
          {ready ? (
            <>
              {chartOf(body) ? <Checkbox label="Use chart settings from report" checked={usesReport} disabled={joined && usesReport} onChange={(on) => setRaw(on ? { ...raw, useReportChart: true, componentType: typeOfKind(kindOfType(text(chartOf(body)!['chartType'])), 'onDashboard') } : setTile(raw, tile, body, book))} /> : null}
              {joined && !chartOf(body) ? <InlineAlert variant="warning">This is a joined report. Give it a chart to show it on a dashboard.</InlineAlert> : null}
              {usesReport || joined ? null : (
                <>
                  <Tiles tiles={TILES} value={tile} labelOf={(t) => t.widgetLabel} onChange={(t) => setRaw(setTile(raw, t, body, book))} />
                  {isTable ? (
                    <>
                      <Checkbox label="Use table settings from report" checked={columns.length === 0} onChange={(on) => setRaw(setTableColumns(raw, on ? [] : tableOptions(body, book).slice(0, 4).map((o) => o.value)))} />
                      {columns.length > 0 ? <Combobox multiple searchable label="Columns" options={tableOptions(body, book)} value={columns} onChange={(next) => setRaw(setTableColumns(raw, next))} /> : null}
                      <Combobox label="Sort By" noneOption placeholder="As in the report" options={tableOptions(body, book).filter((o) => columns.length === 0 || columns.includes(o.value))} value={sort.column} onChange={(c) => setRaw(setTableSort(raw, c, sort.descending))} />
                      {sort.column ? <RadioGroup label="Sort Order" look="button" options={[{ value: 'desc', label: 'Descending' }, { value: 'asc', label: 'Ascending' }]} value={sort.descending ? 'desc' : 'asc'} onChange={(o) => setRaw(setTableSort(raw, sort.column, o === 'desc'))} /> : null}
                    </>
                  ) : (
                    <>
                      <Combobox label={single ? 'Measure' : tile === 'scatter' ? 'Y-Axis' : 'Value'} options={measures} value={readMeasure(y, body)} onChange={(m) => m && setRaw(setWidgetMeasure(raw, m, 0))} />
                      {tile === 'scatter' ? <Combobox label="X-Axis" options={measures} value={readMeasure(x, body)} onChange={(m) => m && setRaw(setWidgetMeasure(raw, m, 1))} /> : null}
                      {single ? null : <Combobox label={tile === 'donut' || tile === 'funnel' ? 'Sliced By' : 'Group By'} required searchable options={groupable} value={groups[0] ?? null} onChange={(g) => g && setRaw(setWidgetGroups(raw, [g, groups[1] ?? null]))} />}
                      {stacked || tile === 'line' ? <Combobox label={stacked ? 'Stack By' : 'Lines By'} required={stacked} noneOption={!stacked} searchable options={groupable.filter((g) => g.value !== groups[0])} value={groups[1] ?? null} onChange={(g) => setRaw(setWidgetGroups(raw, [groups[0] ?? null, g]))} /> : null}
                      {stacked ? <Checkbox label="Stack to 100%" checked={kind.full} onChange={(full) => set('componentType', typeOfKind({ ...kind, full }, 'onDashboard'))} /> : null}
                      {tile === 'line' ? <Checkbox label="Cumulative" checked={kind.cumulative} onChange={(cumulative) => set('componentType', typeOfKind({ ...kind, cumulative }, 'onDashboard'))} /> : null}
                    </>
                  )}
                </>
              )}
              {isTable && !usesReport ? null : (
                <>
                  <Combobox label="Display Units" options={DISPLAY_UNITS} value={text(raw['displayUnits']) ?? 'Auto'} onChange={(u) => u && set('displayUnits', u)} />
                  <Combobox label="Decimal Places" options={DECIMALS} value={String(number(raw['decimalPrecision']) ?? -1)} onChange={(d) => d && set('decimalPrecision', Number(d))} />
                </>
              )}
              {usesReport || joined || isTable ? null : (
                <>
                  {single ? <Ranges raw={raw} onChange={setRaw} /> : (
                    <>
                      {flag('showValues', 'Show Values')}
                      {tile === 'donut' || tile === 'funnel' ? flag('showPercentage', 'Show Percentages') : null}
                      {tile === 'donut' ? flag('showTotal', 'Show Total') : null}
                      <Combobox label="Sort By" noneOption placeholder="As in the report" options={CHART_SORTS} value={text(raw['sortBy'])} onChange={(s) => set('sortBy', s ?? undefined)} />
                      <Combobox label="Legend Position" options={LEGENDS} value={LEGENDS.find((l) => l.value.toLowerCase() === text(raw['legendPosition'])?.toLowerCase())?.value ?? 'Right'} onChange={(l) => l && set('legendPosition', l)} />
                    </>
                  )}
                </>
              )}
              {single && !usesReport ? null : <Input type="number" label="Max Values Displayed" min={1} max={200} scale={0} value={number(raw['maxValuesDisplayed'])} onChange={(n) => set('maxValuesDisplayed', n ?? undefined)} />}
              {!usesReport && (tile === 'donut' || tile === 'funnel') && number(raw['maxValuesDisplayed']) !== null ? <Checkbox label='Group remaining values as "Other"' checked={raw['expandOthers'] === false} onChange={(on) => set('expandOthers', !on)} /> : null}
              {filters.map((f, i) => {
                const about = fieldOfFilter(dashboard, i, sources) ?? book.find(filterColumns[i]);
                return <Combobox key={i} label={`Filter by ${f.name}`} searchable noneOption placeholder="None" helpText="The field of this report that the dashboard's filter works on. With None the filter leaves this widget as it is." options={about ? choicesFor(book, about) : book.options()} value={book.find(filterColumns[i])?.name ?? null}
                  onChange={(column) => setRaw(writeFilterColumns(raw, filterColumns.map((c, n) => (n === i ? column : c))))} />;
              })}
              {words('customLink', 'Custom Link', 1000)}
              {words('title', 'Title', 80)}{words('subtitle', 'Subtitle')}{words('footer', 'Footer')}
              <RadioGroup label="Widget Theme" options={[{ value: '', label: `${theme === 'dark' ? 'Dark' : 'Light'} (Dashboard default)` }, theme === 'dark' ? { value: 'light', label: 'Light' } : { value: 'dark', label: 'Dark' }]} value={text(raw['theme'])?.toLowerCase() === (theme === 'dark' ? 'light' : 'dark') ? (theme === 'dark' ? 'light' : 'dark') : ''} onChange={(t) => set('theme', t || undefined)} />
              {isTable ? null : flag('accessibleTable', 'Enable table equivalent for screen reader users')}
            </>
          ) : report && !source.error ? <Spinner size="small" /> : null}
        </div>
        <div className="rp-widget-preview">
          <h3 className="rp-side-title">Preview</h3>
          {ready ? <PreviewCard raw={raw} palette={palette} theme={theme} runningUser={runningUser} /> : <p className="rp-weak">Choose a report to see the widget.</p>}
        </div>
      </div>
    </Modal>
  );
}

/** Three equal ranges to start with. A gauge without both ends gets them too: the ends it works out itself follow the number, and the breakpoints could lie outside. */
function firstRanges(raw: JsonObject, isGauge: boolean): JsonObject {
  if (!isGauge) return { indicatorBreakpoint1: 33, indicatorBreakpoint2: 67 };
  const least = number(raw['gaugeMin']) ?? 0;
  const own = number(raw['gaugeMax']);
  const most = own !== null && own > least ? own : least + 100;
  const at = (part: number): number => Number((least + (most - least) * part).toPrecision(2));
  const [low, high] = [at(0.33), at(0.67)];
  const isApart = low > least && high > low && high < most;
  return { gaugeMin: least, gaugeMax: most, indicatorBreakpoint1: isApart ? low : least + (most - least) / 3, indicatorBreakpoint2: isApart ? high : least + (most - least) * 2 / 3 };
}
/** Ranges and colours of a number and a gauge. */
function Ranges({ raw, onChange }: { readonly raw: JsonObject; readonly onChange: (raw: JsonObject) => void }) {
  const [low, middle, high] = [text(raw['indicatorLowColor']), text(raw['indicatorMiddleColor']), text(raw['indicatorHighColor'])];
  const on = low !== null || middle !== null || high !== null || number(raw['indicatorBreakpoint1']) !== null;
  const isGauge = widgetTile(raw) === 'gauge';
  const KEYS = ['indicatorLowColor', 'indicatorMiddleColor', 'indicatorHighColor', 'indicatorBreakpoint1', 'indicatorBreakpoint2'];
  const color = (key: string, now: string | null, usual: string, label: string) => <><input type="color" aria-label={`Color of the ${label} range`} value={/^#[0-9a-f]{6}$/i.test(now ?? '') ? now! : usual} onChange={(e) => onChange({ ...raw, [key]: e.target.value })} /><span>{label[0]!.toUpperCase() + label.slice(1)} range</span></>;
  return (
    <>
      <Checkbox label="Show Range" checked={on} onChange={(show) => onChange(show ? { ...raw, ...firstRanges(raw, isGauge), indicatorLowColor: RANGE_COLORS.low, indicatorMiddleColor: RANGE_COLORS.middle, indicatorHighColor: RANGE_COLORS.high } : KEYS.reduce((r, k) => put(r, k, undefined), raw))} />
      {isGauge ? <div className="rp-pair"><Input type="number" scale={null} label="Minimum" value={number(raw['gaugeMin'])} onChange={(n) => onChange(put(raw, 'gaugeMin', n ?? undefined))} /><Input type="number" scale={null} label="Maximum" value={number(raw['gaugeMax'])} onChange={(n) => onChange(put(raw, 'gaugeMax', n ?? undefined))} /></div> : null}
      {on ? (
        <fieldset className="slds-form-element">
          <legend className="slds-form-element__label">Segment Ranges</legend>
          <div className="rp-pair"><Input type="number" scale={null} label="First breakpoint" value={number(raw['indicatorBreakpoint1'])} onChange={(n) => onChange(put(raw, 'indicatorBreakpoint1', n ?? undefined))} /><Input type="number" scale={null} label="Second breakpoint" value={number(raw['indicatorBreakpoint2'])} onChange={(n) => onChange(put(raw, 'indicatorBreakpoint2', n ?? undefined))} /></div>
          <div className="rp-ranges">{color('indicatorLowColor', low, RANGE_COLORS.low, 'low')}{color('indicatorMiddleColor', middle, RANGE_COLORS.middle, 'middle')}{color('indicatorHighColor', high, RANGE_COLORS.high, 'high')}</div>
        </fieldset>
      ) : null}
    </>
  );
}

const PLAIN = ['title', 'subtitle', 'footer', 'theme', 'customLink', 'accessibleTable'];
/** The widget alone on a dashboard that is never saved. */
function PreviewCard({ raw, palette, theme, runningUser }: { readonly raw: JsonObject; readonly palette: PaletteName; readonly theme: 'light' | 'dark'; readonly runningUser: string }) {
  const api = useReportApi();
  // Words that change nothing in the numbers ask for no new ones.
  const wanted = JSON.stringify(Object.fromEntries(Object.entries(raw).filter(([k]) => !PLAIN.includes(k) && k !== 'dashboardFilterColumns')));
  const [calm, setCalm] = useState(wanted);
  useEffect(() => { const timer = setTimeout(() => setCalm(wanted), 300); return () => clearTimeout(timer); }, [wanted]);
  const answer = useLoad<DashboardResult>(`widget ${calm}`, () => api.preview({
    ...newDashboard('Preview', '', null, runningUser), dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 12, rowSpan: 8, dashboardComponent: { ...(JSON.parse(calm) as JsonObject), title: 'Preview', id: PREVIEW } }],
  }));
  return (
    <>
      {answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : null}
      <WidgetCard raw={raw} answer={answer.data?.components[PREVIEW]} palette={palette} theme={theme} height={440} asOf={null} loading={answer.loading} tools={null} />
    </>
  );
}
