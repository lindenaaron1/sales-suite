import { useEffect, useMemo } from 'react';
import type { ResolvedPage } from '../../../../packages/platform/src/api.js';
import { allItems, HOME_TARGET, insertItem, newComponent, newPage } from '../../../../packages/platform/src/page-engine/index.js';
import { pathTo } from '../../app-builder/frame/routes';
import { Illustration } from '../../ui';
import { useAllowed, useCrm, useLoad, useNewDesigns, useSession } from '../api/context';
import { ListPage } from '../lists/ListPage';
import { bodyOfTab, tabLabel } from '../nav/tabs';
import { PageRenderer } from '../page/PageRenderer';
import { RecordPage, type PagePreview } from '../record/RecordPage';
import { RelatedListPage } from '../record/RelatedListPage';
import { Failed, PageStencil } from '../ui/Stencil';
import { pageFor, useExtensions } from './extensions';
import { RecycleBinPage } from './RecycleBinPage';
import { SearchPage } from './SearchPage';
import { usePageTitle } from './title';

export type Place =
  | { readonly kind: 'home' }
  | { readonly kind: 'bin' }
  | { readonly kind: 'tab'; readonly name: string }
  | { readonly kind: 'list'; readonly object: string; readonly name: string | null }
  | { readonly kind: 'new'; readonly object: string }
  | { readonly kind: 'record'; readonly object: string; readonly id: string; readonly edit: boolean }
  | { readonly kind: 'related'; readonly object: string; readonly id: string; readonly name: string; readonly from: string | null }
  | { readonly kind: 'search'; readonly q: string; readonly object: string | null }
  | { readonly kind: 'unknown' };

/** What an address below the app's own means: `r/Lead/00Q.../view`, `o/Lead/list`, `n/Projects`, `page/home`, `search`. */
export function placeOf(path: string, query: URLSearchParams): Place {
  const [kind = '', a = '', b = '', c = '', d = ''] = path.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  if (kind === 'page' && a === 'home') return { kind: 'home' };
  if (kind === 'page' && a === 'recyclebin') return { kind: 'bin' };
  if (kind === 'n' && a) return { kind: 'tab', name: a };
  if (kind === 'o' && a && (b === 'list' || b === 'home' || b === '')) return { kind: 'list', object: a, name: query.get('filterName') };
  if (kind === 'o' && a && b === 'new') return { kind: 'new', object: a };
  if (kind === 'r' && a && b && c === 'related' && d) return { kind: 'related', object: a, id: b, name: d, from: query.get('from') };
  if (kind === 'r' && a && b && ['', 'view', 'edit'].includes(c)) return { kind: 'record', object: a, id: b, edit: c === 'edit' };
  if (kind === 'search') return { kind: 'search', q: query.get('q') ?? '', object: query.get('object') };
  return { kind: 'unknown' };
}

/** `?preview=<page>&version=3`: a page that is not active yet, opened from the App Builder. */
export function previewOf(query: URLSearchParams): PagePreview | null {
  const page = query.get('preview');
  const version = Number(query.get('version'));
  return page ? { page, ...(Number.isInteger(version) && version > 0 && { version }) } : null;
}

export function Screen({ path, query }: { readonly path: string; readonly query: URLSearchParams }) {
  const { pages } = useExtensions();
  const Other = pageFor(pages, path);
  const place = placeOf(path, query);
  const preview = previewOf(query);
  const { objects } = useSession();
  const { program } = useAllowed();
  if (!program.reports && ABOUT_REPORTS.test(path)) return <NoReports />;
  if (Other) return <Other path={path} />;
  if ('object' in place && place.object && place.kind !== 'search' && !objects.some((o) => o.name === place.object)) {
    return <Missing />;
  }
  switch (place.kind) {
    case 'home': return <HomePage preview={preview} />;
    case 'bin': return <RecycleBinPage />;
    case 'tab': return <TabPage key={place.name} name={place.name} preview={preview} />;
    case 'list': case 'new': return <ObjectHome key={place.object} object={place.object} name={place.kind === 'list' ? place.name : null} />;
    case 'record': return <RecordPage key={`${place.object}/${place.id}`} object={place.object} id={place.id} preview={preview} />;
    case 'related': return <RelatedListPage key={`${place.id}/${place.name}/${place.from ?? ''}`} object={place.object} id={place.id} name={place.name} from={place.from} />;
    case 'search': return <SearchPage q={place.q} object={place.object} />;
    default: return <Missing />;
  }
}

const ABOUT_REPORTS = /^[or]\/(Report|Dashboard)(\/|$)/;
function NoReports() {
  const setTitle = usePageTitle();
  useEffect(() => { setTitle({ title: 'Reports' }); }, [setTitle]);
  return <div className="slds-card dl-list-none"><Illustration picture="assistant" title="Reports and dashboards aren't switched on for you.">Ask an admin of your team if you need them.</Illustration></div>;
}

function ObjectHome({ object, name }: { readonly object: string; readonly name: string | null }) {
  const setTitle = usePageTitle();
  const { objects } = useSession();
  const plural = objects.find((o) => o.name === object)?.labelPlural ?? object;
  useEffect(() => { setTitle({ title: plural, object }); }, [setTitle, plural, object]);
  return <ListPage object={object} name={name} />;
}

function HomePage({ preview }: { readonly preview: PagePreview | null }) {
  const title = tabLabel(useSession(), HOME_TARGET, 'Home');
  const crm = useCrm();
  const setTitle = usePageTitle();
  const page = useLoad(`home:${JSON.stringify(preview)}`, () => crm.page({ type: 'home' }, preview));
  useNewDesigns(page.reload);
  const design = page.data?.page.name ?? null;
  useEffect(() => { setTitle({ title, page: design }); }, [setTitle, title, design]);
  if (page.data && hasNoHome(page.data)) return <NoHome />;
  return <Drawn page={page} />;
}

/** An app a person built starts without a Home: the server then answers with its usual page, empty. */
export const hasNoHome = ({ page }: Pick<ResolvedPage, 'page'>): boolean => page.id.startsWith('built-in:') && allItems(page.body).length === 0;
const NoHome = () => (
  <div className="slds-card dl-list-none">
    <Illustration picture="assistant" title="This app has no Home page yet" action={<a href={pathTo('pages')}>Make one in the App Builder</a>}>Choose what you want to see here first.</Illustration>
  </div>
);

const Drawn = ({ page }: { readonly page: { readonly data: ResolvedPage | null; readonly error: string | null; readonly reload: () => void } }) =>
  (page.data ? <PageRenderer resolved={page.data} mode="run" onReload={page.reload} /> : page.error ? <Failed of={page} /> : <PageStencil />);

/** A tab of its own: a page made in the App Builder, or one component of Sales over the whole width. */
function TabPage({ name, preview }: { readonly name: string; readonly preview: PagePreview | null }) {
  const crm = useCrm();
  const { tabs = [] } = useSession();
  const setTitle = usePageTitle();
  const tab = tabs.find((t) => t.name === name);
  const body = tab && bodyOfTab(tab);
  const label = tab?.label ?? name;
  const pageName = body?.page ?? (tab ? null : name);
  const page = useLoad(pageName ? `${pageName}:${JSON.stringify(preview)}` : null, () => crm.page({ type: 'app', pageName: pageName! }, preview));
  useNewDesigns(page.reload);
  const design = page.data?.page;
  useEffect(() => { setTitle({ title: design && !tab ? design.label : label, page: design?.name ?? null }); }, [setTitle, label, design, tab]);
  const component = body?.lwcComponent;
  const own = useMemo(() => (component ? onlyComponent(label, `c:${component}`) : null), [component, label]);
  if (own) return <PageRenderer resolved={own} mode="run" />;
  return pageName ? <Drawn page={page} /> : <Missing />;
}

function onlyComponent(label: string, component: string): ResolvedPage {
  const empty = newPage({ type: 'AppPage', object: null, label, template: 'flexipage:defaultAppHomeTemplate' });
  const body = insertItem(empty, 'main', 0, newComponent(empty, component));
  return {
    page: { kind: 'page', id: '', name: '', label, body, version: 1, activeVersion: 1, locked: false, lockReason: null, ownerId: null, updatedAt: '', updatedBy: '' },
    layout: null, compactLayout: null, path: null, actions: [], relatedLists: [], record: null,
  };
}

export const Missing = () => <div className="slds-card dl-list-none"><Illustration picture="assistant" title="This page doesn't exist.">It may have been removed, or the address is not right.</Illustration></div>;
