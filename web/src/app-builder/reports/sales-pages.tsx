import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useCrm, useLoad, useSession } from '../../sales/api/context';
import { tabLabel } from '../../sales/nav/tabs';
import { usePageTitle } from '../../sales/shell/title';
import { createBuilderApi } from '../api/client';
import { BuilderProvider } from '../frame/context';
import '../styles/builder.css';
import type { ReportItemKind } from './api';
import { useReportApi } from './api';
import { DashboardPage } from './dashboard/DashboardPage';
import { useSalesPlaces } from './sales-places';
import { ItemsHome } from './home/ItemsHome';
import { drillFrom, onlyFrom } from './model/drill';
import { PlacesProvider } from './places';
import { RunPage } from './run/RunPage';
import './styles/reports.css';

interface PageProps { readonly path: string }

/** What the report screens need around them outside the App Builder. */
export function ReportsInSales({ children }: { readonly children: ReactNode }) {
  const crm = useCrm();
  const api = useMemo(() => createBuilderApi(crm.send), [crm]);
  const places = useSalesPlaces();
  return <BuilderProvider api={api} crm={crm}><PlacesProvider value={places}><div className="rp-sales">{children}</div></PlacesProvider></BuilderProvider>;
}

const nameIn = (path: string): string => { const part = path.split('/').filter(Boolean)[2] ?? ''; try { return decodeURIComponent(part); } catch { return part; } };
function useTitle(title: string | null, object: 'Report' | 'Dashboard'): void {
  const setTitle = usePageTitle();
  useEffect(() => { setTitle({ title, object }); }, [setTitle, title, object]);
}

const Tab = ({ kind }: { readonly kind: ReportItemKind }) => {
  const session = useSession();
  useTitle(kind === 'report' ? tabLabel(session, 'standard-report', 'Reports') : tabLabel(session, 'standard-Dashboard', 'Dashboards'), kind === 'report' ? 'Report' : 'Dashboard');
  return <ReportsInSales><ItemsHome kind={kind} /></ReportsInSales>;
};
export const ReportsTab = (_: PageProps) => <Tab kind="report" />;
export const DashboardsTab = (_: PageProps) => <Tab kind="dashboard" />;

export function ReportView({ path }: PageProps) {
  const name = nameIn(path);
  const api = useReportApi();
  const [query] = useSearchParams();
  const design = useLoad(`report title ${name}`, () => api.design(name));
  useTitle(design.data?.label ?? 'Report', 'Report');
  return <ReportsInSales><RunPage key={`${name} ${query.toString()}`} name={name} drill={drillFrom(query)} only={onlyFrom(query)} /></ReportsInSales>;
}

export function DashboardScreen({ path }: PageProps) {
  const setTitle = usePageTitle();
  const onTitle = useCallback((title: string) => setTitle({ title, object: 'Dashboard' }), [setTitle]);
  const name = nameIn(path);
  return <ReportsInSales><DashboardPage key={name} name={name} onTitle={onTitle} /></ReportsInSales>;
}
