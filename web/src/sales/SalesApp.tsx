import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import type { Favorite, SessionView } from '../../../packages/platform/src/api.js';
import { useDesignChanges, useServerBack } from '../lib/design-changes';
import { useCurrency } from '../lib/money';
import { tellOwnApps } from '../lib/own-apps-changed';
import { withOwnTabs } from '../lib/rights';
import { tellZone } from '../lib/time-zone';
import { LeaveProvider, useAskToLeave, useGo } from '../lib/unsaved';
import { teamMode } from '../team/store';
import { Button, Illustration, InlineAlert, SfArea, ToastProvider, useToast, type Density } from '../ui';
import { createCrm, CrmError, messageOf, type Transport } from './api/client';
import { CrmProvider, useAllowed, useChanges, useCrm, useLoad, useSession, useTellChanges } from './api/context';
import { ComposerProvider, useComposers } from './composers/context';
import { LinkCatcher, NavigationProvider, useNavigation, type Navigation } from './nav/context';
import { linksUnder, type Links } from './nav/links';
import { bodyOfTab, hrefOfTab } from './nav/tabs';
import { ActionProvider, useActions } from './record/actions';
import { askedApp, brandOf, brandStyle, keepApp, keptApp } from './shell/apps';
import { withDataWindows } from './shell/data-windows';
import { ExtensionsProvider, type SalesExtensions } from './shell/extensions';
import { Header } from './shell/Header';
import { mergeFavorites } from './shell/merge-favorites';
import { appTabs } from './shell/NavEditor';
import { placeOf, Screen } from './shell/routes';
import { withOwnScreens } from './shell/own-screens';
import { TabBar } from './shell/TabBar';
import { TitleProvider, type PageTitle } from './shell/title';
import { Utilities } from './shell/Utilities';
import { fillKept, keep, kept } from './ui/kept';
import { StackProvider } from './ui/Stack';
import { PageStencil } from './ui/Stencil';
import './styles/sales.css';

export interface SalesAppProps {
  readonly transport: Transport;
  /** Where the app lives. */
  readonly base?: string;
  /** The one app that lives there, made in the App Builder. Without it this is Sales, with every app that is not one of those. */
  readonly app?: string;
  /** The dark strip at the far left with the other apps. */
  readonly rail?: ReactNode;
  /** Where the App Builder lives; null hides the way to it. */
  readonly builder?: string | null;
  /** Screens and buttons other parts bring. */
  readonly extensions?: SalesExtensions;
}
const NO_EXTENSIONS: SalesExtensions = {};
const SALES = '/sales';

/** All of Sales, or of one app a person built. It needs a router above it. */
export function SalesApp({ transport, base = SALES, app: only, rail = null, builder = '/builder', extensions = NO_EXTENSIONS }: SalesAppProps) {
  const all = useMemo(() => withOwnScreens(withDataWindows(extensions)), [extensions]);
  const [session, setSession] = useState<SessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const links = useMemo(() => linksUnder(base, only === undefined ? base : SALES), [base, only]);
  // `navigate` is another function on every page: what depends on it would run again with each.
  const way = useRef({ navigate, links });
  way.current = { navigate, links };
  const asked = only === undefined ? askedApp(pathname.slice(base.length)) : null;
  const [app, setApp] = useState(() => only ?? asked ?? keptApp());
  const chosen = useRef(app);
  chosen.current = app;
  const currency = useCurrency(session);
  const known = useRef(0);
  const reload = useRef<() => Promise<void>>(() => Promise.resolve());
  const crm = useMemo(() => createCrm(transport, (generation) => {
    // Someone saved a design: what this screen knows of tables, tabs and labels may be old.
    if (known.current === 0 || generation <= known.current) return;
    known.current = generation;
    tellOwnApps();
    void reload.current();
  }, () => chosen.current), [transport]);
  const load = useCallback(async () => {
    try {
      const view = await crm.session(app ?? undefined);
      if (chosen.current !== app) return;
      known.current = Math.max(known.current, view.generation);
      fillKept(view.user.id, view.settings ?? {}, crm.keepSetting);
      const opened = view.apps.find((a) => a.name === view.app.name);
      if (only === undefined && opened?.own) {
        keepApp(null);
        void way.current.navigate(way.current.links.app(opened), { replace: true });
        return;
      }
      setSession(withOwnTabs(view, teamMode()));
      setError(null);
      if (await tellZone(transport, view.user.timeZone)) void reload.current();
    } catch (e) {
      if (chosen.current !== app) return;
      // The app this browser remembers may be gone; the usual one opens instead.
      if (only === undefined && app !== null && e instanceof CrmError && e.status === 404) {
        keepApp(null);
        setApp(null);
        return;
      }
      setError(messageOf(e));
    }
  }, [crm, app, only, transport]);
  reload.current = load;
  useEffect(() => { void load(); }, [load]);
  useDesignChanges(() => void load());
  useServerBack(() => { if (error) void load(); });
  useEffect(() => {
    if (!asked) return;
    keepApp(asked);
    if (asked !== chosen.current) {
      setSession(null);
      setError(null);
      setApp(asked);
    }
    void way.current.navigate(base, { replace: true });
  }, [asked, base]);

  const [density, setDensity] = useState<Density>('comfy');
  const user = session?.user.id;
  useEffect(() => { if (user) setDensity(kept<Density>(user, 'density') ?? 'comfy'); }, [user]);
  const waiting = error ? <Illustration picture="assistant" title={only === undefined ? 'Sales could not be opened.' : 'This app could not be opened.'} action={<Button onClick={() => void load()}>Try again</Button>}>{error}</Illustration>
      : <PageStencil />;
  return (
    <SfArea density={density} timeZone={session?.user.timeZone} currency={currency}>
      <ToastProvider>
        <LeaveProvider home={base}>
          <AskingNavigation links={links}>
            {!session || asked ? (
              <div className="dl-app"><div className="sf-frame">{rail}<main className="sf-frame-main dl-waiting">{waiting}</main></div></div>
            ) : (
              <CrmProvider crm={crm} session={session} onReloadSession={load}>
                <ExtensionsProvider value={all}>
                  <StackProvider>
                    <ComposerProvider>
                      <ActionProvider windows={all.windows}>
                        <Frame key={session.app.name} rail={rail} builder={builder} density={density} onDensity={(d) => { setDensity(d); keep(session.user.id, 'density', d); }} />
                      </ActionProvider>
                    </ComposerProvider>
                  </StackProvider>
                </ExtensionsProvider>
              </CrmProvider>
            )}
          </AskingNavigation>
        </LeaveProvider>
      </ToastProvider>
    </SfArea>
  );
}

/** Every link and button of the app asks before unsaved changes are lost. */
function AskingNavigation({ links, children }: { readonly links: Links; readonly children: ReactNode }) {
  const goTo = useGo();
  const ask = useAskToLeave();
  const value = useMemo<Navigation>(() => ({ links, go: (href, options) => (href.startsWith('/') ? goTo(href, options) : ask(() => window.location.assign(href))) }), [links, goTo, ask]);
  return <NavigationProvider value={value}>{children}</NavigationProvider>;
}

interface FrameProps { readonly rail: ReactNode; readonly builder: string | null; readonly density: Density; readonly onDensity: (density: Density) => void }
function Frame({ rail, builder, density, onDensity }: FrameProps) {
  const crm = useCrm();
  const session = useSession();
  const { program } = useAllowed();
  const toast = useToast();
  const compose = useComposers();
  const { links } = useNavigation();
  const { pathname, search } = useLocation();
  const [utility, setUtility] = useState<string | null>(null);
  const [title, setTitle] = useState<PageTitle & { readonly at: string }>({ title: null, at: '' });
  const main = useRef<HTMLElement>(null);
  const at = useRef(pathname);
  at.current = pathname;
  const report = useCallback((next: PageTitle) => setTitle({ ...next, at: at.current }), []);
  const page: PageTitle = title.at === pathname ? title : { title: null };
  const inside = pathname.slice(links.base.length);
  const query = useMemo(() => new URLSearchParams(search), [search]);
  useEffect(() => { document.title = `${page.title ?? session.app.label} | Sales Suite`; }, [page.title, session.app.label]);
  useEffect(() => { main.current?.scrollTo({ top: 0 }); }, [pathname]);

  const saved = useLoad('favorites', () => crm.favorites());
  // The lists of reports and dashboards have stars of their own, saved in the same list.
  const tell = useTellChanges();
  useChanges([{ object: 'Favorite', id: '*' }], saved.reload);
  const favourites = saved.data ?? [];
  const setFavourites = async (next: readonly Favorite[]): Promise<void> => {
    // The whole list is saved at once: before it is known, a star would wipe the others.
    if (!saved.data) {
      saved.reload();
      return;
    }
    const before = favourites;
    saved.set(next);
    try {
      saved.set(await crm.saveFavorites(mergeFavorites(before, next, await crm.favorites())));
      tell([{ object: 'Favorite', id: '*' }]);
    } catch (error) {
      saved.set(before);
      toast({ variant: 'error', title: messageOf(error) });
    }
  };
  const first = session.tabs?.find((t) => t.name === appTabs(session.app)[0]);
  if (inside === '' || inside === '/') return <Navigate replace to={first ? hrefOfTab(first, links) : links.home()} />;
  const brand = brandOf(session.app);
  const starredTabs = (session.tabs ?? []).filter((t) => favourites.some((f) => f.href === hrefOfTab(t, links) || (f.kind !== 'page' && f.kind === bodyOfTab(t).object))).map((t) => t.name);
  return (
    <LinkCatcher onMail={(address) => {
      const place = placeOf(inside, query);
      compose.open('email', { recordIds: place.kind === 'record' ? [place.id] : [], object: place.kind === 'record' ? place.object : null, record: null, to: address });
      return true;
    }}>
      <div className={brand.color ? 'dl-app dl-branded' : 'dl-app'} style={brandStyle(brand)}>
        <div className="sf-frame">
          {rail ?? <div className="sf-rail" />}
          <Header page={page} path={pathname} favourites={favourites} onFavourites={(next) => void setFavourites(next)} density={density} onDensity={onDensity} builder={program.builder ? builder : null} />
          <TabBar path={pathname} title={page.title} favourites={starredTabs} />
          <main ref={main} className="sf-frame-main" id="sf-main" tabIndex={-1}>
            {query.has('preview') && <InlineAlert>You are looking at a saved version of this page. It is not in use yet.</InlineAlert>}
            <TitleProvider value={report}><Screen path={inside.replace(/^\//, '')} query={query} /></TitleProvider>
            <OpenWindowOfAddress path={inside} query={query} />
          </main>
          <Utilities openId={utility} onOpenChange={setUtility} />
        </div>
      </div>
    </LinkCatcher>
  );
}

/** `/o/Lead/new` and `/r/Lead/00Q.../edit` open their window over the page. */
function OpenWindowOfAddress({ path, query }: { readonly path: string; readonly query: URLSearchParams }) {
  const { create, edit } = useActions();
  const { links, go } = useNavigation();
  const place = placeOf(path, query);
  const now = useRef({ create, edit, go, links });
  now.current = { create, edit, go, links };
  const key = place.kind === 'new' ? `new/${place.object}` : place.kind === 'record' && place.edit ? `${place.object}/${place.id}` : null;
  useEffect(() => {
    if (!key) return;
    const [object = '', id = ''] = key.split('/');
    const { create: open, edit: change, go: to, links: at } = now.current;
    if (object === 'new') { to(at.list(id), { replace: true }); open(id, { open: true }); }
    else { to(at.record(object, id), { replace: true }); change(object, id); }
  }, [key]);
  return null;
}
