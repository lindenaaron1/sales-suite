import { useMemo, useRef, useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { useLoad, useSession } from '../../../sales/api/context';
import { Button, ButtonIcon, cx, Illustration, InlineAlert, MenuButton, Spinner, type MenuEntry } from '../../../ui';
import type { Design } from '../../engine';
import { DeleteWindow, VersionsWindow } from '../../designs/windows';
import { forgetUnsaved } from '../../frame/leave';
import { useChangedElsewhere } from '../../frame/changed-elsewhere';
import { useReportApi, type DashboardResult } from '../api';
import { EditorBar, EditorNotices } from '../editor/EditorBar';
import { useItemEditor } from '../editor/useItemEditor';
import { paletteOf } from '../model/chart';
import { addWidget, changeWidget, filtersOf, MOST_FILTERS, MOST_WIDGETS, newDashboard, placeWidget, putFilter, removeFilter, removeWidget, widgetKind, widgetsOf, withIds, type WidgetKind } from '../model/dashboard';
import { isFinished } from '../model/widget';
import { editPath, usePlaces } from '../places';
import { SaveWindow } from '../windows/SaveWindow';
import { DashboardGrid } from './DashboardGrid';
import { FilterBar } from './FilterBar';
import { FilterWindow } from './FilterWindow';
import { PropertiesWindow } from './PropertiesWindow';
import { WidgetWindow } from './WidgetWindow';
import { WordsWindow } from './WordsWindow';

/** `reports/dashboard/<name>` */
export function EditDashboard({ name }: { readonly name: string }) {
  const api = useReportApi();
  const places = usePlaces();
  const design = useLoad(`edit dashboard ${name}`, () => api.designs.design({ kind: 'dashboard', name }));
  if (design.error) return <div className="lb-alone"><Illustration picture="none" title="The dashboard could not be opened." action={<Button onClick={() => places.go(places.list('dashboard'))}>All Dashboards</Button>}>{design.error}</Illustration></div>;
  if (!design.data) return <div className="lb-alone"><Spinner label="Opening the dashboard" /></div>;
  return <DashboardBuilder key={`${design.data.name} ${design.data.version}`} design={design.data} start={design.data.body as JsonObject} onReload={design.reload} />;
}

/** `reports/new-dashboard`: its name and folder first; it is saved right away. */
export function NewDashboard() {
  const places = usePlaces();
  const { user } = useSession();
  return <div className="lb-alone"><SaveWindow kind="dashboard" title="New Dashboard" body={newDashboard('', '', null, user.id)} start={{ label: '', folder: null }} onClose={() => places.go(places.list('dashboard'))} onSaved={(d) => places.go(editPath('dashboard', d.name))} /></div>;
}

type Asked =
  | { readonly what: 'saveAs' | 'delete' | 'versions' | 'properties' }
  | { readonly what: 'widget'; readonly kind: WidgetKind; readonly id: string | null }
  | { readonly what: 'filter'; readonly at: number | null };

function DashboardBuilder({ design: first, start, onReload }: { readonly design: Design; readonly start: JsonObject; readonly onReload: () => void }) {
  const api = useReportApi();
  const places = usePlaces();
  const { user } = useSession();
  const editor = useItemEditor('dashboard', first, start);
  const { body: kept, change, design, dirty, busy } = editor;
  const elsewhere = useChangedElsewhere(design, dirty, onReload);
  const body = useMemo(() => withIds(kept), [kept]);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [chosen, setChosen] = useState<readonly (number | null)[]>([]);
  const disabled = design?.locked === true;
  const filters = filtersOf(body);

  // Moving a widget or giving the dashboard another name asks for no new numbers.
  const wanted = useMemo((): JsonObject => ({
    title: 'Preview', dashboardType: body['dashboardType'] ?? 'SpecifiedUser', runningUser: body['runningUser'] ?? null, gridColumns: 12, dashboardFilters: body['dashboardFilters'] ?? [],
    dashboardGridComponents: widgetsOf(body).filter((w) => isFinished(w.raw)).map(({ id, raw }) => ({ columnIndex: 0, rowIndex: 0, colSpan: 1, rowSpan: 1, dashboardComponent: { ...raw, id } })),
  }), [body]);
  const picked = filters.map((f, i) => { const c = chosen[i] ?? null; return c !== null && c < f.values.length ? c : null; });
  const answer = useLoad(`dashboard preview ${JSON.stringify(wanted)} ${picked.join(',')}`, () => api.preview(wanted, { filters: picked }));
  const last = useRef<DashboardResult | null>(null);
  if (answer.data) last.current = answer.data;
  const result = answer.data ?? last.current;

  const theme = text(body['theme'])?.toLowerCase() === 'dark' ? 'dark' : 'light';
  const palette = paletteOf(text(body['palette']), 'dashboard');
  const viewAs = text(body['runningUser']) ?? user.id;
  const close = (): void => setAsked(null);
  const edit = (id: string): void => { const w = widgetsOf(body).find((x) => x.id === id); if (w) setAsked({ what: 'widget', kind: widgetKind(w.raw), id }); };
  const leaveTo = (href: string): void => { forgetUnsaved(); places.go(href, { replace: true }); };
  const raw = asked?.what === 'widget' && asked.id !== null ? widgetsOf(body).find((w) => w.id === asked.id)?.raw ?? null : null;
  const applyWidget = (next: JsonObject): void => { if (asked?.what !== 'widget') return; change(asked.id === null ? addWidget(body, next) : changeWidget(body, asked.id, next)); close(); };
  const more: MenuEntry[] = [
    { id: 'saveAs', label: 'Save As', onSelect: () => setAsked({ what: 'saveAs' }) }, { id: 'versions', label: 'Versions', disabled: dirty, onSelect: () => setAsked({ what: 'versions' }) },
    { id: 'delete', label: 'Delete', disabled, onSelect: () => setAsked({ what: 'delete' }) },
  ];
  const full = widgetsOf(body).length >= MOST_WIDGETS;
  return (
    <div className="rp-builder">
      <EditorBar editor={editor} over="Dashboard" before={<>
        <MenuButton label="Add Widget" variant="brand" disabled={disabled || full} items={[
          { id: 'report', label: 'Chart or Table', icon: 'utility:chart', onSelect: () => setAsked({ what: 'widget', kind: 'report', id: null }) },
          { id: 'text', label: 'Text', icon: 'utility:display_text', onSelect: () => setAsked({ what: 'widget', kind: 'text', id: null }) }, { id: 'image', label: 'Image', icon: 'utility:image', onSelect: () => setAsked({ what: 'widget', kind: 'image', id: null }) },
        ]} />
        <Button icon="utility:add" disabled={disabled || filters.length >= MOST_FILTERS} onClick={() => setAsked({ what: 'filter', at: null })}>Add filter</Button>
      </>}>
        <ButtonIcon icon="utility:settings" label="Edit Dashboard Properties" variant="border-filled" disabled={disabled} onClick={() => setAsked({ what: 'properties' })} />
        <span className="slds-button-group" role="group">
          <Button disabled={disabled || busy || !dirty} onClick={() => void editor.save()}>Save</Button>
          <MenuButton icon="utility:down" label="More Dashboard Actions" variant="border-filled" items={more} />
        </span>
        <Button variant="brand" disabled={busy} onClick={() => places.go(places.view('dashboard', first.name))}>Done</Button>
      </EditorBar>
      <EditorNotices editor={editor} onReload={onReload} />
      <FilterBar body={body} chosen={picked} onChange={setChosen} onEdit={disabled ? undefined : (at) => setAsked({ what: 'filter', at })} onRemove={disabled ? undefined : (at) => { change(removeFilter(body, at)); setChosen(picked.filter((_, i) => i !== at)); }} />
      {elsewhere}
      {answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : null}
      <div className={cx('rp-dash-body', theme === 'dark' && 'rp-dash_dark')}>
        {widgetsOf(body).length === 0 ? <Illustration picture="none" title="Add a widget to start." action={<Button disabled={disabled} onClick={() => setAsked({ what: 'widget', kind: 'report', id: null })}>Add Widget</Button>}>A widget shows the chart, the number or the rows of one report.</Illustration>
          : <DashboardGrid body={body} components={result?.components ?? null} loading={answer.loading} editing={disabled ? undefined : { selected, onSelect: setSelected, onPlace: (id, place) => change(placeWidget(body, id, place), `place ${id}`), onEdit: edit, onRemove: (id) => { change(removeWidget(body, id)); setSelected(null); } }} />}
      </div>
      {asked?.what === 'widget' && asked.kind === 'report' ? <WidgetWindow dashboard={body} raw={raw} palette={palette} theme={theme} runningUser={viewAs} onApply={applyWidget} onClose={close} /> : null}
      {asked?.what === 'widget' && asked.kind !== 'report' ? <WordsWindow kind={asked.kind} raw={raw} onApply={applyWidget} onClose={close} /> : null}
      {asked?.what === 'filter' ? <FilterWindow body={body} at={asked.at} onClose={close} onApply={(filter, fields) => { change(putFilter(body, asked.at ?? filters.length, filter, fields)); setChosen([]); close(); }} /> : null}
      {asked?.what === 'properties' && design ? <PropertiesWindow body={body} folder={text(body['folder'])} onClose={close} onApply={(next) => { change(next); close(); }} /> : null}
      {asked?.what === 'saveAs' ? <SaveWindow kind="dashboard" title="Save Dashboard As" body={body} start={{ label: `Copy of ${editor.label}`.slice(0, 80), folder: text(body['folder']) }} onClose={close} onSaved={(d) => { close(); leaveTo(editPath('dashboard', d.name)); }} /> : null}
      {asked?.what === 'versions' && design ? <VersionsWindow design={design} onClose={close} onRestored={() => { close(); onReload(); }} /> : null}
      {asked?.what === 'delete' && design ? <DeleteWindow design={design} onClose={close} onDone={() => leaveTo(places.list('dashboard'))} /> : null}
    </div>
  );
}
