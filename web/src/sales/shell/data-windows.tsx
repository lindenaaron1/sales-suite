import { lazy } from 'react';
import { REPORT_PAGES } from '../../app-builder/reports/sales';
import type { ActionWindowProps } from '../record/actions';
import type { SalesExtensions } from './extensions';

const windows = () => import('../../app-builder/data/windows');
const ImportWindow = lazy(() => windows().then((m) => ({ default: m.ImportWindow })));
const ExportWindow = lazy(() => windows().then((m) => ({ default: m.ExportWindow })));
const ImportAction = ({ object, onClose }: ActionWindowProps) => <ImportWindow object={object} onClose={onClose} />;

/** Import, Export and the report pages are those of the App Builder, unless something else is given. */
export const withDataWindows = (given: SalesExtensions): SalesExtensions => ({ exportWindow: ExportWindow, ...given, pages: { ...REPORT_PAGES, ...given.pages }, windows: { Import: ImportAction, ...given.windows } });
