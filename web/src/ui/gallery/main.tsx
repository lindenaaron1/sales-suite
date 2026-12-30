import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
// A page's own styles are here on purpose: the gallery shows that they and the ui styles don't touch each other.
import './page.css';
import { SfArea, ToastProvider } from '..';
import { BuilderPage } from './builder';
import { ChartsPage } from './charts';
import { DataPage, KanbanPage, SplitPage } from './data';
import { FieldsPage } from './fields';
import { ListPage, RecordPage } from './pages';
import { PartsPage } from './parts';
import { SurfacesPage } from './surfaces';

// /src/ui/gallery/index.html?view=<name>. Never part of the build.
const VIEWS: Record<string, () => ReactNode> = {
  record: RecordPage, list: ListPage, fields: FieldsPage, parts: PartsPage, surfaces: SurfacesPage, data: DataPage, kanban: KanbanPage, split: SplitPage, charts: ChartsPage, builder: BuilderPage,
};
const query = new URLSearchParams(location.search);
const view = query.get('view') ?? '';
const View = VIEWS[view];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {View ? (
      <SfArea look={view === 'builder' ? 'builder' : 'app'} timeZone="CST6CDT" density={query.get('density') === 'compact' ? 'compact' : 'comfy'}><ToastProvider><View /></ToastProvider></SfArea>
    ) : (
      <div className="gallery-shell"><main style={{ padding: 24 }}><h1 id="shell-heading">ui gallery</h1><p id="shell-text">Development only. Pages:</p><ul>{Object.keys(VIEWS).map((v) => <li key={v}><a href={`?view=${v}`}>{v}</a></li>)}</ul><button type="button" id="shell-button">A button of the shell</button></main></div>
    )}
  </StrictMode>,
);
