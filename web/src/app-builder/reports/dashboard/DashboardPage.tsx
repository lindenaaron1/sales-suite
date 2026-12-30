import { useEffect, useRef, useState } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { Button, ButtonGroup, cx, Icon, Illustration, InlineAlert, MenuButton, Modal, Spinner, useArea, type MenuEntry } from '../../../ui';
import { Failed } from '../../../sales/ui/Stencil';
import { DeleteWindow } from '../../designs/windows';
import type { DashboardResult } from '../api';
import { paletteOf } from '../model/chart';
import { widgetsOf } from '../model/dashboard';
import { editPath, newPath, To, usePlaces } from '../places';
import { SaveWindow } from '../windows/SaveWindow';
import { SubscribeWindow } from '../windows/SubscribeWindow';
import { agoWords, asOfWords } from './ago';
import { DashboardGrid } from './DashboardGrid';
import { FilterBar } from './FilterBar';
import { useDashboard } from './use-dashboard';
import { chosenCriteria } from '../model/drill';
import { WidgetCard } from './WidgetCard';

const HOUR = 3_600_000;

/** A dashboard as people look at it. */
export function DashboardPage({ name, onTitle }: { readonly name: string; readonly onTitle?: (title: string) => void }) {
  const places = usePlaces();
  const { timeZone } = useArea();
  const [chosen, setChosen] = useState<readonly (number | null)[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [asked, setAsked] = useState<'saveAs' | 'delete' | 'subscribe' | 'share' | null>(null);
  const answer = useDashboard(name, chosen);
  const { busy, refresh } = answer;
  const last = useRef<DashboardResult | null>(null);
  if (answer.data) last.current = answer.data;
  const result = answer.data ?? last.current;
  const title = result && (text((result.dashboard.body as JsonObject)['title']) ?? result.dashboard.label);
  useEffect(() => { if (title) onTitle?.(title); }, [title, onTitle]);

  if (!result) {
    return answer.error ? <Illustration picture="none" title="This dashboard could not be opened."><Failed of={answer} /></Illustration> : <div className="rp-wait"><Spinner label="Opening the dashboard" /></div>;
  }
  const { dashboard } = result;
  const asOf = asOfWords(result.asOf, timeZone);
  const body = dashboard.body as JsonObject;
  const dark = text(body['theme'])?.toLowerCase() === 'dark';
  const description = text(body['description']);
  const open = widgetsOf(body).find((w) => w.id === expanded);
  const more: MenuEntry[] = [
    { id: 'saveAs', label: 'Save As', onSelect: () => setAsked('saveAs') }, { id: 'new', label: 'New Dashboard', onSelect: () => places.go(newPath('dashboard')) }, { id: 'delete', label: 'Delete', disabled: dashboard.locked, onSelect: () => setAsked('delete') },
  ];
  return (
    <div className={cx('rp-dash', dark && 'rp-dash_dark')}>
      <nav className="rp-crumbs" aria-label="Breadcrumbs"><To href={places.home}>Home</To> &gt; <span>Dashboard</span></nav>
      <header className="rp-dash-head">
        <div>
          <div className="rp-dash-title"><Icon name="standard:dashboard" className="sf-round-icon" /><div><p>Dashboard</p><h1>{title}</h1></div></div>
          {description ? <p>{description}</p> : null}
          {Date.now() - Date.parse(result.asOf) > HOUR ? <p className="rp-dash-old"><Icon name="utility:warning" size="x-small" />Last refreshed {agoWords(result.asOf)}. Refresh this dashboard to see the latest data.</p> : null}
          <p className="rp-dash-as-of">As of {asOf}</p>
        </div>
        <div className="lb-buttons">
          <ButtonGroup label="Dashboard actions">
            <Button disabled={busy || answer.loading} onClick={() => void refresh()}>Refresh</Button>
            <Button onClick={() => places.go(editPath('dashboard', name))}>Edit</Button>
            <Button onClick={() => setAsked('subscribe')}>Subscribe</Button>
            <MenuButton icon="utility:down" label="More Dashboard Actions" variant="border-filled" items={more} />
          </ButtonGroup>
        </div>
      </header>
      <FilterBar body={body} chosen={chosen} onChange={setChosen} />
      {answer.error ? <InlineAlert variant="error">{answer.error}</InlineAlert> : null}
      <div className="rp-dash-body">
        {widgetsOf(body).length === 0 ? <Illustration picture="none" title="This dashboard has no widgets yet.">Choose Edit, then Add Widget.</Illustration> : <DashboardGrid body={body} chosen={result.filters} components={result.components} asOf={asOf} loading={busy || answer.loading} onRefresh={() => void refresh()} onExpand={setExpanded} />}
      </div>
      {open ? (
        <Modal title={text(open.raw['title']) ?? 'Widget'} hideTitle size="large" onClose={() => setExpanded(null)}>
          <div className="rp-expanded"><WidgetCard raw={open.raw} only={chosenCriteria(body, open.raw, result.filters ?? [])} answer={result.components[open.id]} palette={paletteOf(text(body['palette']), 'dashboard')} theme={dark ? 'dark' : 'light'} height={Math.round(window.innerHeight * 0.7)} asOf={asOf} loading={busy} onRefresh={() => void refresh()} /></div>
        </Modal>
      ) : null}
      {asked === 'saveAs' ? <SaveWindow kind="dashboard" title="Save Dashboard As" body={body} start={{ label: `Copy of ${title}`.slice(0, 80), folder: text(body['folder']) }} onClose={() => setAsked(null)} onSaved={(d) => { setAsked(null); places.go(places.view('dashboard', d.name)); }} /> : null}
      {asked === 'subscribe' ? <SubscribeWindow kind="dashboard" name={name} onClose={() => setAsked(null)} /> : null}
      {asked === 'delete' ? <DeleteWindow design={dashboard} onClose={() => setAsked(null)} onDone={() => places.go(places.list('dashboard'))} /> : null}
    </div>
  );
}
