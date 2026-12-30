import { lazy, Suspense } from 'react';
import type { ReportResult } from '../../../../packages/platform/src/api.js';
import { flagOf, numberOf, textOf } from '../../../../packages/platform/src/page-engine/index.js';
import type { ReportChart } from '../../../../packages/platform/src/reports/result.js';
import { ChartView } from '../../app-builder/reports/view/ChartView';
import { ButtonIcon, Card, InlineAlert } from '../../ui';
import { useAllowed, useCrm, useLoad } from '../api/context';
import { useLinks } from '../nav/context';
import { usePage } from '../page/context';
import type { ComponentProps, DrawnComponent } from '../page/types';
import '../../app-builder/reports/styles/reports.css';
import { Answer, CardStencil } from '../ui/Stencil';

/** A chart as the Report Builder draws it. The card around it holds the title. */
export const ReportChartView = ({ chart, height }: { readonly chart: ReportChart; readonly height?: number }) => <ChartView chart={{ ...chart, title: null }} height={height} />;

const chartOf = (result: ReportResult, height?: number) => (result.chart ? <ReportChartView chart={result.chart} height={height} /> : <InlineAlert>This report has no chart.</InlineAlert>);

function ReportChartComponent({ component }: ComponentProps) {
  const crm = useCrm();
  const links = useLinks();
  const { record, made } = usePage();
  const name = textOf(component, 'reportName');
  const field = textOf(component, 'reportFilter');
  const filters = field && record && !made ? [{ field, operator: 'equals', value: record.id }] : [];
  const { program } = useAllowed();
  const report = useLoad(name && program.reports ? `${name}:${JSON.stringify(filters)}` : null, () => crm.report(name, filters));
  // On a page for somebody without the right to reports there is no gap and no error either.
  if (!program.reports) return null;
  if (!name) return <Card title={textOf(component, 'label') || 'Report Chart'} icon="standard:report"><InlineAlert>Choose a report.</InlineAlert></Card>;
  return (
    <Card title={textOf(component, 'label') || report.data?.label || report.data?.name || 'Report Chart'} actions={flagOf(component, 'showRefreshButton') && <ButtonIcon icon="utility:refresh" label="Refresh chart" variant="border-filled" onClick={report.reload} />} footer={<a href={links.report(name)}>View Report</a>}>
      <Answer of={report} wait={<CardStencil />}>{(result) => chartOf(result)}</Answer>
    </Card>
  );
}

/** Drawn by the dashboard screens, whose code is loaded when a page holds one. */
const PlacedDashboard = lazy(() => import('../../app-builder/reports/dashboard/PlacedDashboard'));
export const DashboardView = (props: { readonly name: string; readonly height?: number }) => <Suspense fallback={<CardStencil rows={6} />}><PlacedDashboard {...props} /></Suspense>;
function DashboardComponent({ component }: ComponentProps) {
  const { program } = useAllowed();
  const name = textOf(component, 'dashboardName');
  if (!program.reports) return null;
  return name ? <DashboardView name={name} height={numberOf(component, 'height') || 400} /> : <Card title="Dashboard" icon="standard:dashboard"><InlineAlert>Choose a dashboard.</InlineAlert></Card>;
}

export const REPORTS: readonly DrawnComponent[] = [
  { name: 'flexipage:reportChart', draw: ReportChartComponent },
  { name: 'flexipage:dashboard', draw: DashboardComponent },
];
