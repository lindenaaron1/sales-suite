import { lazy, Suspense, type ComponentType } from 'react';
import type { SalesExtensions } from '../../sales/shell/extensions';
import { Spinner } from '../../ui';

const pages = () => import('./sales-pages');
/** Loaded when the page is opened: the report builder's code stays out of Sales's first load. */
function page(load: () => Promise<{ readonly default: ComponentType<{ readonly path: string }> }>): ComponentType<{ readonly path: string }> {
  const Page = lazy(load);
  return ({ path }) => <Suspense fallback={<Spinner label="Opening" />}><Page path={path} /></Suspense>;
}

/** Sales's Reports and Dashboards: both tabs, a run report and a dashboard, by the first parts of the address. */
export const REPORT_PAGES: NonNullable<SalesExtensions['pages']> = {
  'o/Report': page(() => pages().then((m) => ({ default: m.ReportsTab }))),
  'r/Report': page(() => pages().then((m) => ({ default: m.ReportView }))),
  'o/Dashboard': page(() => pages().then((m) => ({ default: m.DashboardsTab }))),
  'r/Dashboard': page(() => pages().then((m) => ({ default: m.DashboardScreen }))),
};
