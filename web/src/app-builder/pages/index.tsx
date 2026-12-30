import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Illustration, Spinner, type Column } from '../../ui';
import { messageOf, type OpenDesign } from '../api/client';
import { DesignTable } from '../designs/DesignTable';
import { apiNameFrom, PAGE_TYPES } from '../designs/names';
import { readPage, type Design, type PageAssignmentBody, type PageBody } from '../engine';
import { useApi, useDesigns, useSession } from '../frame/context';
import { Frame, type SectionProps } from '../frame/Frame';
import { useAskToLeave, useGo } from '../frame/leave';
import { pathTo } from '../frame/routes';
import { PageEditor } from './editor/PageEditor';
import type { PageDraft } from './editor/state';
import { NewPageWizard } from './NewPageWizard';
import { isOwnPage, OpenPageWindow } from './OpenPageWindow';

const NEW = 'new';
/** A page in the editor. `design` is null until it was saved once. */
interface Opened { readonly key: number; readonly design: OpenDesign<PageBody> | null; readonly draft: PageDraft; readonly viewing: number | null }

/** `/app-builder/pages`: the list; with a name behind it: the App Builder. `?version=` shows an old version. */
export default function Pages({ rest: [name] }: SectionProps) {
  const go = useGo();
  const navigate = useNavigate();
  const ask = useAskToLeave();
  const api = useApi();
  const { search } = useLocation();
  const query = new URLSearchParams(search);
  const version = Number(query.get('version')) || null;
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** `pages/new?object=Lead`, from the object's list of its pages: the wizard starts with that object. */
  const about = name === NEW ? query.get('object') : null;
  const [window_, setWindow] = useState<'new' | 'open' | null>(about ? 'new' : null);
  const [turn, setTurn] = useState(0);
  const count = useRef(0);
  /** The page the editor holds, so that its first save, which gives it an address, does not load it again. */
  const held = useRef<string | null>(null);
  const wanted = name === undefined || name === NEW ? null : `${name}?${version ?? ''}`;

  useEffect(() => {
    if (name === undefined) {
      // Back in the list: opened again, a page comes from the server and not as it was before its saves.
      held.current = null;
      setOpened(null);
      return;
    }
    if (wanted === null || held.current === wanted) return;
    let current = true;
    setOpened(null);
    setError(null);
    held.current = null;
    api.design<PageBody>({ kind: 'page', name }, version).then((found) => {
      if (!current) return;
      if (!isOwnPage(found)) { setError('This is the utility bar of an app. Change it under Apps.'); return; }
      const design = { ...found, body: readPage(found.body) };
      held.current = wanted;
      setOpened({ key: ++count.current, design, draft: { name: design.name, body: { ...design.body, masterLabel: design.label } }, viewing: version });
    }, (e: unknown) => { if (current) setError(messageOf(e)); });
    return () => { current = false; };
  }, [api, wanted, name, version, turn]);

  const start = (draft: PageDraft): void => ask(() => {
    setWindow(null);
    held.current = NEW;
    setOpened({ key: ++count.current, design: null, draft, viewing: null });
    go(pathTo('pages', NEW));
  });
  const goToPage = (page: string, at?: number): void => go(`${pathTo('pages', page)}${at ? `?version=${at}` : ''}`);
  const open = (page: Design<PageBody>, clone: boolean): void => {
    if (!clone) { setWindow(null); goToPage(page.name); return; }
    const label = `Copy of ${page.label}`.slice(0, 80);
    start({ name: apiNameFrom(label), body: { ...readPage(page.body), masterLabel: label } });
  };
  const saved = (page: Design<PageBody>): void => {
    held.current = `${page.name}?`;
    // Not useGo: the editor still counts as unsaved at this moment.
    if (page.name !== name) void navigate(pathTo('pages', page.name), { replace: true });
  };
  const from = query.get('from');
  const back = (): void => go(from?.startsWith('/') && !from.startsWith('//') ? from : pathTo('pages'));

  // Not by `held`: after the first save it is ahead of the address, and a redraw in between would close the editor.
  const showing = opened && (name === NEW ? opened.design === null : name !== undefined);
  return (
    <>
      {showing ? (
        <PageEditor key={opened.key} design={opened.design} draft={opened.draft} viewing={opened.viewing} onBack={back} onNewPage={() => setWindow('new')} onOpenPage={() => setWindow('open')} onGoToPage={goToPage} onSaved={saved}
          onReload={() => { held.current = null; setTurn((t) => t + 1); }} />
      ) : wanted !== null ? (
        <div className="lb-alone">{error ? <Illustration picture="none" title="The page could not be opened." action={<Button onClick={() => go(pathTo('pages'))}>All Pages</Button>}>{error}</Illustration> : <Spinner label="Opening the page" />}</div>
      ) : <PageList onNew={() => setWindow('new')} />}
      {window_ === 'new' ? <NewPageWizard object={about} onClose={() => { setWindow(null); if (about && !opened) go(pathTo('pages')); }} onDone={start} /> : null}
      {window_ === 'open' ? <OpenPageWindow onClose={() => setWindow(null)} onOpen={open} /> : null}
    </>
  );
}

function PageList({ onNew }: { readonly onNew: () => void }) {
  const { objects } = useSession();
  const assignments = useDesigns<PageAssignmentBody>('pageAssignment');
  const assigned = new Set(assignments.data?.map((a) => a.body.page));
  const objectOf = (p: Design<PageBody>): string => objects.find((o) => o.name === p.body.sobjectType)?.label ?? '';
  // An app page is opened by its tab. Any other page shows only where it is assigned, and its last app may be gone.
  const isActive = (p: Design<PageBody>): boolean => p.activeVersion !== null && (p.body.type === 'AppPage' || !assignments.data || assigned.has(p.name));
  const column = (id: string, label: string, width: number, text: (p: Design<PageBody>) => string): Column<Design<PageBody>> => ({ id, label, width, sortable: true, noMenu: true, text, render: text });
  return (
    <Frame section="pages">
      <DesignTable<PageBody> kind="page" only={isOwnPage} title="Pages" over="App Builder" labelWidth={185} newLabel="New" onNew={onNew}
        intro="Create and edit the pages of your apps. A page shows once it is activated, and every save keeps the version before it."
        columns={[column('description', 'Description', 100, (p) => p.body.description ?? ''), column('type', 'Type', 95, (p) => PAGE_TYPES[p.body.type]), column('object', 'Object', 90, objectOf), column('active', 'Active', 75, (p) => (isActive(p) ? 'Yes' : 'No'))]} />
    </Frame>
  );
}
