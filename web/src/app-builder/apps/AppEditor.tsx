import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BuilderHeader, BuilderToolbar, Button, Illustration, InlineAlert, Spinner, VerticalNavigation, useToast } from '../../ui';
import { useNeeds } from '../designs/needs';
import { LockedNotice, useRequest, VersionsWindow } from '../designs/windows';
import { useApi, useDesigns, useLoad, useReloadSession } from '../frame/context';
import { useChangedElsewhere } from '../frame/changed-elsewhere';
import { useGo, useUnsaved } from '../frame/leave';
import { pathTo } from '../frame/routes';
import type { AppBody } from './body';
import { firstProblem, loadApp, sameDraft, saveApp, startDraft, type AppDraft, type AppSources } from './draft';
import { AppDetails, AppOptions, GlobalActions, NavigationItems, PageAssignments, type PanelProps } from './panels';
import { UtilityItems } from './UtilityItems';

const PANELS: readonly { readonly id: string; readonly label: string; readonly Panel: (props: PanelProps) => React.ReactNode }[] = [
  { id: 'details', label: 'App Details & Branding', Panel: AppDetails },
  { id: 'options', label: 'App Options', Panel: AppOptions },
  { id: 'utility', label: 'Utility Items', Panel: UtilityItems },
  { id: 'navigation', label: 'Navigation Items', Panel: NavigationItems },
  { id: 'actions', label: 'Global Actions', Panel: GlobalActions },
  { id: 'pages', label: 'Page Assignments', Panel: PageAssignments },
];

/** An app's settings, in the frame of the App Builder. */
export function AppEditor({ name }: { readonly name: string }) {
  const api = useApi();
  const go = useGo();
  const [at, setAt] = useState('details');
  const loads = useRef(0);
  const sources = useLoad(`app ${name}`, async () => ({ ...(await loadApp(api, name)), turn: ++loads.current }));
  if (sources.error) return <div className="lb-alone"><Illustration picture="none" title="The app could not be opened." action={<Button onClick={() => go(pathTo('apps'))}>All Apps</Button>}>{sources.error}</Illustration></div>;
  if (!sources.data) return <div className="lb-alone"><Spinner label="Opening the app" /></div>;
  return <Settings key={sources.data.turn} sources={sources.data} onReload={sources.reload} at={at} onAt={setAt} />;
}

interface SettingsProps {
  readonly sources: AppSources;
  readonly onReload: () => void;
  readonly at: string;
  readonly onAt: (panel: string) => void;
}
function Settings({ sources, onReload, at, onAt: setAt }: SettingsProps) {
  const api = useApi();
  const go = useGo();
  const navigate = useNavigate();
  const toast = useToast();
  const reloadSession = useReloadSession();
  const { app } = sources;
  const [saved] = useState(() => startDraft(sources));
  const [draft, setDraft] = useState<AppDraft>(saved);
  const [tried, setTried] = useState(false);
  const [versions, setVersions] = useState(false);
  const { busy, error, run } = useRequest();
  const { guard, question } = useNeeds('Assign Anyway');
  const apps = useDesigns<AppBody>('app').data ?? [];
  const readOnly = app.locked;
  const dirty = !readOnly && !sameDraft(draft, saved);
  useUnsaved(dirty);
  const elsewhere = useChangedElsewhere(app, dirty, onReload);
  const save = (): void => {
    setTried(true);
    const wrong = firstProblem(draft);
    if (wrong) { setAt(wrong.panel); return; }
    void run(async () => {
      const label = draft.label.trim();
      const name = await saveApp(api, sources, saved, { ...draft, label }, guard);
      toast({ variant: 'success', title: `"${label}" was saved.` });
      await reloadSession();
      if (name === app.name) onReload();
      // Not useGo: these settings still count as unsaved at this moment.
      else void navigate(pathTo('apps', name), { replace: true });
    });
  };
  const { Panel } = PANELS.find((p) => p.id === at)!;
  return (
    <div className="lb-builder">
      <BuilderHeader name="App Builder" onBack={() => go(pathTo('apps'))} title={app.label} menus={[{
        id: 'apps', label: 'App Settings',
        items: [{ type: 'header', label: 'APPS' }, ...apps.map((a) => ({ id: a.name, label: a.label, onSelect: () => go(pathTo('apps', a.name)) })), { type: 'divider' }, { id: ' versions', label: 'Versions and Restore', disabled: dirty, onSelect: () => setVersions(true) }],
      }]} />
      <BuilderToolbar end={<><Button onClick={() => go(pathTo('apps'))}>Cancel</Button><Button variant="brand" disabled={!dirty || busy} onClick={save}>Save</Button></>} />
      <div className="lb-builder-body lb-app">
        <div className="lb-app-nav"><VerticalNavigation label="App Settings" current={at} onSelect={setAt} sections={[{ id: 'settings', label: 'App Settings', items: PANELS.map(({ id, label }) => ({ id, label })) }]} /></div>
        <main key={at} id="sf-main" className="lb-app-main" tabIndex={-1}>
          {readOnly ? <LockedNotice design={app} /> : null}
          {elsewhere}
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          <Panel draft={draft} onChange={setDraft} sources={sources} readOnly={readOnly} tried={tried} />
        </main>
      </div>
      {question}
      {versions ? <VersionsWindow design={app} onClose={() => setVersions(false)} onRestored={() => { setVersions(false); onReload(); void reloadSession(); }} /> : null}
    </div>
  );
}
