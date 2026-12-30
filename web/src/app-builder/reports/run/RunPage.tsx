import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { ReportResult } from '../../../../../packages/platform/src/api';
import type { Design, JsonObject } from '../../../../../packages/platform/src/contracts';
import type { ReportShow } from '../../../../../packages/platform/src/reports/result';
import { useAllowed, useLoad, useSession } from '../../../sales/api/context';
import { Button, ButtonGroup, ButtonIcon, CheckboxToggle, Icon, Illustration, InlineAlert, MenuButton, Panel, Spinner, type MenuEntry } from '../../../ui';
import { Failed } from '../../../sales/ui/Stencil';
import { DeleteWindow, VersionsWindow } from '../../designs/windows';
import { useMoment } from '../../frame/context';
import { useFields, useReportApi } from '../api';
import { FilterPanel } from '../filters/FilterPanel';
import { useFavorites } from '../home/useFavorites';
import { drillInto, withCriteria, type Drill, type OnlyThese } from '../model/drill';
import { FieldBook } from '../model/fields';
import { isJoined, sortBy, sortOf, timeFrameOf } from '../model/report';
import { scopeWords, timeWords } from '../model/words';
import { editPath, To, usePlaces, useRecordHref } from '../places';
import { ChartView } from '../view/ChartView';
import { countText } from '../view/numbers';
import { ReportTable } from '../view/ReportTable';
import { numberColumns, showOf, type GroupCell } from '../view/table-model';
import { SaveWindow } from '../windows/SaveWindow';
import { SubscribeWindow } from '../windows/SubscribeWindow';
import { DrillWindow } from './DrillWindow';

const ExportWindow = lazy(() => import('../../data/windows').then((m) => ({ default: m.ExportWindow })));

export interface RunPageProps {
  /** Null for a report that was never saved. */
  readonly name: string | null;
  /** From the builder: the report as it is being edited. */
  readonly body?: JsonObject;
  /** From a dashboard: only the records of one group. */
  readonly drill?: Drill | null;
  /** The filters of the dashboard it was opened from. */
  readonly only?: OnlyThese;
  /** Goes back to the builder with its changes; without it Edit opens the builder. */
  readonly onEdit?: () => void;
}
type Asked = 'export' | 'share' | 'subscribe' | 'saveAs' | 'delete' | 'versions';

/** A report that was run: its numbers, its chart, its rows, and everything a person can do with them. */
export function RunPage({ name, body, drill = null, only = [], onEdit }: RunPageProps) {
  const api = useReportApi();
  const saved = useLoad(name === null || body ? null : `report design ${name}`, () => api.design(name!));
  const start = body ?? (saved.data?.body as JsonObject | undefined);
  if (saved.error) return <Illustration picture="none" title="This report could not be opened."><Failed of={saved} /></Illustration>;
  if (!start) return <div className="rp-wait"><Spinner label="Opening the report" /></div>;
  return <Run key={`${name} ${saved.data?.version ?? ''} ${drill?.field ?? ''} ${String(drill?.value ?? '')} ${JSON.stringify(only)}`} name={name} start={start} isDraft={body !== undefined} drill={drill} only={only} onEdit={onEdit} design={saved.data} onReload={saved.reload} />;
}

interface RunProps extends Pick<RunPageProps, 'name' | 'drill' | 'only' | 'onEdit'> {
  readonly start: JsonObject;
  readonly isDraft: boolean;
  readonly design: Design | null;
  readonly onReload: () => void;
}
function Run({ name, start, isDraft, drill = null, only = [], onEdit, design, onReload }: RunProps) {
  const api = useReportApi();
  const places = usePlaces();
  const moment = useMoment();
  const { objects } = useSession();
  const { may } = useAllowed();
  const recordHref = useRecordHref();
  const favorites = useFavorites();
  // What the person changed for this look: filters, sorting, a group that was opened. Null: the report as it is saved.
  const [drilled, setDrilled] = useState<readonly Drill[]>(drill ? [drill] : []);
  const [look, setLook] = useState<JsonObject | null>(() => { const asked = withCriteria(start, only); return (drill ? drillInto(asked, [drill]) : null) ?? (only.length > 0 ? asked : null); });
  const [show, setShow] = useState<Partial<ReportShow>>({});
  const [panel, setPanel] = useState(false);
  const [chart, setChart] = useState(true);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [opening, setOpening] = useState<GroupCell | null>(null);
  const now = look ?? start;
  const fields = useFields(typeof now['reportType'] === 'string' ? now['reportType'] : null);
  const book = useMemo(() => new FieldBook(fields.data, now), [fields.data, now]);
  // Rows that were not asked for have to be fetched; hiding them is done here.
  const [details, setDetails] = useState<boolean | null>(null);
  const answer = useLoad(`run ${name ?? ''} ${JSON.stringify(look)} ${String(details)}`, () => api.run({ ...(look || isDraft || name === null ? { body: now } : { name }), ...(details !== null && { showDetails: details }) }));

  // The old rows stay under the spinner until the new ones are there.
  const last = useRef<ReportResult | null>(null);
  if (answer.data) last.current = answer.data;
  const got = answer.data ?? last.current;
  const result = useMemo((): ReportResult | null => (got ? { ...got, show: { ...showOf(got), ...show } } : null), [got, show]);
  const shown = result ? showOf(result) : null;
  const toggle = (part: keyof ReportShow, on: boolean): void => {
    setShow((s) => ({ ...s, [part]: on }));
    if (part === 'details' && on && answer.data && !showOf(answer.data).details) setDetails(true);
  };
  const change = (next: JsonObject): void => setLook(next);
  const label = String(now['name'] ?? result?.label ?? name ?? 'Report');
  const title = isDraft && name === null ? label || 'New Report' : label;
  const base = fields.data?.baseObject;
  const plural = objects.find((o) => o.name === base)?.labelPlural ?? 'Records';

  const drillMenu = (cell: GroupCell): readonly MenuEntry[] => (drillInto(now, pathOf(cell, result)) ? [{ id: 'drill', label: 'Drill Down', icon: 'utility:zoomin', onSelect: () => setOpening(cell) }] : []);
  const headerMenu = (field: string): readonly MenuEntry[] => (isJoined(now) || !book.find(field) ? [] : [
    { id: 'asc', label: 'Sort Ascending', icon: 'utility:arrowup', checked: sortOf(now, field) === 'asc', onSelect: () => change(sortBy(now, field, 'asc')) },
    { id: 'desc', label: 'Sort Descending', icon: 'utility:arrowdown', checked: sortOf(now, field) === 'desc', onSelect: () => change(sortBy(now, field, 'desc')) },
  ]);
  const more: MenuEntry[] = [
    { id: 'saveAs', label: 'Save As', onSelect: () => setAsked('saveAs') },
    ...(name !== null ? [{ id: 'subscribe', label: 'Subscribe', onSelect: () => setAsked('subscribe') }] : []),
    ...(name !== null && (!base || may(base, 'export')) ? [{ id: 'export', label: 'Export', onSelect: () => setAsked('export') }] : []),
    ...(design ? [{ id: 'versions', label: 'Versions', onSelect: () => setAsked('versions') }, { id: 'delete', label: 'Delete', disabled: design.locked, onSelect: () => setAsked('delete') }] : []),
  ];
  const time = timeFrameOf(now);
  const href = name === null ? null : places.view('report', name);
  const starred = href !== null && favorites.has(href);

  return (
    <div className="rp-run">
      <nav className="rp-crumbs" aria-label="Breadcrumbs"><To href={places.home}>Home</To> &gt; <span>Report</span></nav>
      <header className="rp-run-head">
        <Icon name="standard:report" />
        <div className="rp-run-title"><p>Report: {fields.data?.label ?? ''}</p><h1 title={title}>{title}</h1></div>
        <div className="lb-buttons">
          {href ? <ButtonIcon icon="utility:favorite" label={starred ? 'Remove this report from your favorites' : 'Add this report to your favorites'} variant="border-filled" selected={starred} aria-pressed={starred} onClick={() => favorites.toggle({ href, label: title, kind: 'Report', icon: 'standard:report' })} /> : null}
          {result?.chart ? <ButtonIcon icon="utility:chart" label={chart ? 'Hide Chart' : 'Show Chart'} variant="border-filled" selected={chart} onClick={() => setChart(!chart)} /> : null}
          <ButtonIcon icon="utility:filterList" label="Show Filters" variant="border-filled" selected={panel} onClick={() => setPanel(!panel)} />
          <ButtonIcon icon="utility:refresh" label="Refresh" variant="border-filled" disabled={answer.loading} onClick={answer.reload} />
          <ButtonGroup label="Report actions">
            <Button onClick={() => (onEdit ? onEdit() : places.go(editPath('report', name!)))}>Edit</Button>
            {more.length ? <MenuButton icon="utility:down" label="More Actions" variant="border-filled" items={more} /> : null}
          </ButtonGroup>
        </div>
      </header>
      {look ? (
        <InlineAlert>
          {only.length > 0 ? 'Filtered as on the dashboard. ' : null}
          {drilled.length ? <>Showing only {drilled.map((d) => `${book.label(d.field)}: ${d.label}`).join(', ')}. </> : only.length > 0 ? null : 'You changed this report for yourself. The saved report stays as it was. '}
          <Button variant="base" onClick={() => { setLook(null); setDrilled([]); }}>Show the whole report</Button>
        </InlineAlert>
      ) : null}
      {answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : null}
      {(result?.problems ?? []).map((p) => <InlineAlert key={p.message} variant="warning">{p.message}</InlineAlert>)}
      <div className="rp-run-body">
        <div className="rp-run-main">
          {result ? (
            <>
              {result.moreRows ? <p className="rp-more-rows"><Icon name="utility:warning" size="x-small" />This report has more results than we can show (up to {countText(result.rows.length)} rows). Summary information is calculated from full report results.</p> : null}
              <Totals result={result} />
              {result.chart && chart ? <div className="rp-run-chart"><ChartView chart={result.chart} height={300} onPick={isJoined(now) ? undefined : ({ value, label: words }) => { const g = String((now['chart'] as JsonObject | undefined)?.['groupingColumn'] ?? ''); const next = g && drillInto(now, [{ field: g, value, label: words }]); if (next) { setLook(next); setDrilled([...drilled, { field: g, value, label: words }]); } }} /></div> : null}
              <div className="rp-table-box"><ReportTable result={result} recordHref={recordHref} headerMenu={headerMenu} sorted={(f) => sortOf(now, f)} groupMenu={isJoined(now) ? undefined : drillMenu} />
                {result.rowCount === 0 ? <Illustration picture="none" title="No results found.">Your filters leave no records. Change the filters, or look at all dates.</Illustration> : null}
              </div>
            </>
          ) : answer.error ? null : <div className="rp-wait"><Spinner label="Running the report" /></div>}
          {result && answer.loading ? <Spinner cover label="Running the report" /> : null}
        </div>
        {panel ? (
          <Panel side="right" width={320} title="Filters" onClose={() => setPanel(false)}>
            {isJoined(now) ? <p>A joined report has filters for each of its blocks. Edit the report to change them.</p> : fields.data ? <FilterPanel onlyValues body={now} book={book} onChange={change} /> : <Spinner size="small" />}
          </Panel>
        ) : null}
      </div>
      {shown && result ? (
        <footer className="rp-toggles">
          <Toggle label="Row Counts" on={shown.rowCounts} onChange={(on) => toggle('rowCounts', on)} />
          <Toggle label="Detail Rows" on={shown.details} onChange={(on) => toggle('details', on)} />
          <Toggle label="Subtotals" on={shown.subtotals} disabled={result.groupsDown.length === 0 && (result.groupings?.down.length ?? 0) === 0} onChange={(on) => toggle('subtotals', on)} />
          <Toggle label="Grand Total" on={shown.grandTotal} onChange={(on) => toggle('grandTotal', on)} />
          <span className="rp-as-of">As of {moment(result.ranAt)} {isJoined(now) ? '' : `• ${scopeWords(String(now['scope'] ?? ''), plural)} • ${time ? `${book.label(time.column)}: ` : ''}${timeWords(time)}`}</span>
        </footer>
      ) : null}
      {opening ? <DrillWindow cell={opening} book={book} onClose={() => setOpening(null)} onDrill={(by) => {
        const path = pathOf(opening, result);
        const next = drillInto(now, path, by);
        if (next) { setLook(next); setDrilled([...drilled, ...path]); }
        setOpening(null);
      }} /> : null}
      {asked === 'export' && name !== null ? <Suspense fallback={null}><ExportWindow title={title} object={null} source={{ report: name, ...((look || isDraft || Object.keys(show).length > 0) && { body: withShow(now, show) }) }} onClose={() => setAsked(null)} /></Suspense> : null}
      {asked === 'subscribe' && name !== null ? <SubscribeWindow kind="report" name={name} onClose={() => setAsked(null)} /> : null}
      {asked === 'saveAs' ? <SaveWindow kind="report" title="Save Report As" body={now} start={{ label: `Copy of ${label}`.slice(0, 80), folder: typeof now['folder'] === 'string' ? now['folder'] : null }} onClose={() => setAsked(null)} onSaved={(d) => { setAsked(null); places.go(places.view('report', d.name)); }} /> : null}
      {asked === 'delete' && design ? <DeleteWindow design={{ ...design, kind: 'report' }} onClose={() => setAsked(null)} onDone={() => places.go(places.list('report'))} /> : null}
      {asked === 'versions' && design ? <VersionsWindow design={design} onClose={() => setAsked(null)} onRestored={() => { setAsked(null); onReload(); }} /> : null}
      {name !== null && !places.inBuilder ? <span className="slds-assistive-text"><To href={places.list('report')}>All Reports</To></span> : null}
    </div>
  );
}

const Toggle = ({ label, on, disabled, onChange }: { readonly label: string; readonly on: boolean; readonly disabled?: boolean; readonly onChange: (on: boolean) => void }) => <CheckboxToggle label={label} hideState checked={on} disabled={disabled} onChange={onChange} className="rp-toggle" />;

/** The grand totals above the rows. */
function Totals({ result }: { readonly result: ReportResult }) {
  const totals = result.totals['T!T'] ?? [];
  const at = (name: string): number => (result.summaries ?? []).findIndex((s) => s.name === name);
  return (
    <dl className="rp-totals">
      <div><dt>Total Records</dt><dd>{countText(result.rowCount)}</dd></div>
      {numberColumns(result).filter((c) => c.name !== 'RowCount').map((c) => <div key={c.name}><dt>{c.label}</dt><dd>{totals[at(c.name)]?.label || '-'}</dd></div>)}
    </dl>
  );
}

const SHOW_KEYS = { details: 'showDetails', subtotals: 'showSubTotals', grandTotal: 'showGrandTotal', rowCounts: 'showRowCounts' } as const;
/** The report with the switches under it as they stand. */
const withShow = (body: JsonObject, show: Partial<ReportShow>): JsonObject => ({ ...body, ...Object.fromEntries(Object.entries(show).map(([k, on]) => [SHOW_KEYS[k as keyof ReportShow], on])) });

const pathOf = (cell: GroupCell, result: ReportResult | null): readonly Drill[] => cell.path.map((g, i) => ({ field: result?.groupings?.down[i]?.name ?? '', value: g.value, label: g.label }));
