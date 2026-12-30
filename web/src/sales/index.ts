import './styles/sales.css';

export { PageRenderer } from './page/PageRenderer';
export type { EditedComponent, EditedField, EditedRegion, PageEditHooks, PagePlace, PageRendererProps } from './page/types';
export { CrmProvider, useCrm, useDescribe, useLoad, useSession, type CrmProviderProps } from './api/context';
export { createCrm, CrmError, fileFrom, uploadInParts, type Crm, type FileContent, type Transport } from './api/client';
export type { SalesExtensions, ExportWindowProps } from './shell/extensions';
export type { ActionWindowProps } from './record/actions';
export { usePageTitle } from './shell/title';
export { ReportChartView, DashboardView } from './components/reports';
