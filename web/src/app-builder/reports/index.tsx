import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tabs } from '../../ui';
import { Frame, type SectionProps } from '../frame/Frame';
import { linksUnder } from '../../sales/nav/links';
import { useAskToLeave, useGo } from '../frame/leave';
import { NewerLook } from '../frame/NewerLook';
import { BASE, pathTo } from '../frame/routes';
import type { ReportItemKind } from './api';
import { EditReport, NewReport } from './builder/ReportBuilder';
import { DashboardPage } from './dashboard/DashboardPage';
import { EditDashboard, NewDashboard } from './dashboard/DashboardBuilder';
import { ItemsHome } from './home/ItemsHome';
import { drillFrom, onlyFrom } from './model/drill';
import { appFrom, fromApp, PlacesProvider, type Places } from './places';
import { RunPage } from './run/RunPage';
import './styles/reports.css';

/**
 * `rest`: nothing or `['dashboards']` for the lists, `['report', name]` and `['dashboard', name]` for the builders,
 * `['report', name, 'run']`, `['dashboard', name, 'view']`, `['new-report', type?]`, `['new-dashboard']`.
 */
export default function Reports({ rest: [what, name, then] }: SectionProps) {
  const go = useGo();
  const ask = useAskToLeave();
  const [query] = useSearchParams();
  const back = appFrom(query);
  const links = useMemo(() => (back === null ? null : linksUnder(back)), [back]);
  const places = useMemo((): Places => (links ? {
    inBuilder: true, home: links.home(), list: (kind) => (kind === 'report' ? links.report() : links.dashboard()),
    view: (kind, n, q) => `${kind === 'report' ? links.report(n) : links.dashboard(n)}${q ? `?${q}` : ''}`, record: links.record,
    // That app is another one with a stylesheet of its own.
    go: (href, options) => (href.startsWith(BASE) ? go(fromApp(href, links.base), options) : ask(() => (options?.replace ? window.location.replace(href) : window.location.assign(href)))),
  } : {
    go, inBuilder: true, home: pathTo(), list: (kind) => (kind === 'report' ? pathTo('reports') : pathTo('reports', 'dashboards')),
    view: (kind, n, q) => `${pathTo('reports', kind, n, kind === 'report' ? 'run' : 'view')}${q ? `?${q}` : ''}`, record: (object, id) => `/sales/r/${encodeURIComponent(object)}/${encodeURIComponent(id)}/view`,
  }), [ask, links, go]);
  const framed = (inside: ReactNode): ReactNode => <Frame section="reports"><NewerLook>{inside}</NewerLook></Frame>;
  let page: ReactNode;
  if (what === 'report' && name) page = then === 'run' ? framed(<div className="rp-fill"><RunPage key={name} name={name} drill={drillFrom(query)} only={onlyFrom(query)} /></div>) : <NewerLook><EditReport key={name} name={name} /></NewerLook>;
  else if (what === 'dashboard' && name) page = then === 'view' ? framed(<div className="rp-fill"><DashboardPage key={name} name={name} /></div>) : <NewerLook><EditDashboard key={name} name={name} /></NewerLook>;
  else if (what === 'new-report') page = <NewerLook><NewReport type={name ?? null} /></NewerLook>;
  else if (what === 'new-dashboard') page = <NewerLook><NewDashboard /></NewerLook>;
  else page = framed(<Lists first={what === 'dashboards' ? 'dashboard' : 'report'} />);
  return <PlacesProvider value={places}>{page}</PlacesProvider>;
}

function Lists({ first }: { readonly first: ReportItemKind }) {
  const [kind, setKind] = useState<ReportItemKind>(first);
  return (
    <div className="rp-lists">
      <Tabs label="Reports and Dashboards" value={kind} onChange={(k) => setKind(k as ReportItemKind)} tabs={[{ id: 'report', label: 'Reports' }, { id: 'dashboard', label: 'Dashboards' }]} />
      <ItemsHome key={kind} kind={kind} />
    </div>
  );
}
