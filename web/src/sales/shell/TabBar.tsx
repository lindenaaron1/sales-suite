import { useEffect, useState } from 'react';
import type { ListViewsView, RecordView } from '../../../../packages/platform/src/api.js';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import { NavBar, type MenuEntry, type NavTab } from '../../ui';
import { objectNamed, useAllowed, useCrm, useSession } from '../api/context';
import { useClosedTabs } from '../nav/close-tab';
import { useNavigation } from '../nav/context';
import { bodyOfTab, hrefOfTab, tabOfPath } from '../nav/tabs';
import { useActions } from '../record/actions';
import { keep, kept } from '../ui/kept';
import { AppMenu } from './apps';
import { NavEditor, navItems, type NavItem } from './NavEditor';

interface Extra { readonly id: string; readonly label: string; readonly href: string }
interface Recent { readonly records: readonly RecordView[]; readonly lists: ListViewsView['lists'] }
const NAV = 'nav';
const MOST_EXTRA = 8;

/**
 * The white bar with the app's tabs. A page that belongs to none of them gets a tab of its own at the end, until it is
 * closed ("* Home").
 */
export function TabBar({ path, title, favourites }: { readonly path: string; readonly title: string | null; readonly favourites: readonly string[] }) {
  const crm = useCrm();
  const session = useSession();
  const { links, go } = useNavigation();
  const { create } = useActions();
  const { may } = useAllowed();
  const { app, tabs = [], user } = session;
  // Each app has a bar of its own.
  const nav = app.name === 'Sales' ? NAV : `${NAV}:${app.name}`;
  const { isNavPersonalizationDisabled: fixed, isNavAutoTempTabsDisabled: noExtras } = app.body as { readonly isNavPersonalizationDisabled?: boolean; readonly isNavAutoTempTabsDisabled?: boolean };
  const [chosen, setOwn] = useState(() => kept<readonly NavItem[]>(user.id, nav));
  const own = fixed ? null : chosen;
  const [extras, setExtras] = useState<readonly Extra[]>([]);
  const [recent, setRecent] = useState<Readonly<Record<string, Recent>>>({});
  const [editing, setEditing] = useState(false);
  const items = navItems(app, own, tabs.map((t) => t.name));
  const shown = items.map((i) => ({ item: i, tab: tabs.find((t) => t.name === i.tab)! }));
  const current = tabOfPath(shown.map((s) => s.tab), links, path);
  const elsewhere = current ? null : tabOfPath(tabs, links, path);
  const isRecord = path.startsWith(`${links.base}/r/`);
  const label = title ?? elsewhere?.label ?? null;
  const onItsOwn = !noExtras && current === null && path !== links.base && label !== null;
  const id = elsewhere && !isRecord ? elsewhere.name : path;

  useEffect(() => {
    if (!onItsOwn) return;
    setExtras((all) => {
      const next = { id, label, href: path };
      return all.some((e) => e.id === id) ? all.map((e) => (e.id === id ? next : e)) : [...all, next].slice(-MOST_EXTRA);
    });
  }, [onItsOwn, id, label, path]);
  // A record's related lists have pages of their own below its address.
  useClosedTabs((href) => setExtras((all) => all.filter((e) => !e.href.startsWith(href.replace(/view$/, '')))));

  const load = async (tab: Design): Promise<void> => {
    const { object } = bodyOfTab(tab);
    if (!object) return;
    const [records, lists] = await Promise.all([crm.recent(object).catch(() => []), crm.lists(object).then((l) => (l.recent ?? []).flatMap((name) => l.lists.find((x) => x.name === name) ?? []), () => [])]);
    setRecent((r) => ({ ...r, [tab.name]: { records: records.slice(0, 5), lists: lists.filter((l) => !/^RecentlyViewed/.test(l.name)).slice(0, 3) } }));
  };
  const menuOf = (tab: Design): readonly MenuEntry[] | undefined => {
    const { object } = bodyOfTab(tab);
    const def = object ? objectNamed(session, object) : undefined;
    if (!def) return undefined;
    const known = recent[tab.name];
    return [
      ...(may(def.name, 'create') ? [{ id: 'new', label: `New ${def.label}`, icon: 'utility:add', onSelect: () => create(def.name, { open: true }) } as const, { type: 'divider' } as const] : []),
      { type: 'header', label: 'Recent records' },
      ...(known?.records.length ? known.records.map((r): MenuEntry => ({ id: r.id, label: r.display[def.nameField] || '(no name)', href: links.record(r.object, r.id) })) : [{ id: 'no-records', label: known ? 'None yet' : 'Loading...', disabled: true } as MenuEntry]),
      { type: 'divider' },
      { type: 'header', label: 'Recent lists' },
      ...(known?.lists.length ? known.lists.map((l): MenuEntry => ({ id: `list-${l.name}`, label: l.label, href: links.list(def.name, l.name) })) : [{ id: 'no-lists', label: known ? 'None yet' : 'Loading...', disabled: true } as MenuEntry]),
    ];
  };
  const bar: readonly NavTab[] = [
    ...shown.map(({ item, tab }) => ({ id: tab.name, label: item.label || tab.label, href: hrefOfTab(tab, links), menu: menuOf(tab) })),
    ...extras.map((e) => ({ ...e, temporary: true })),
  ];
  const close = (which: string): void => {
    setExtras((all) => all.filter((e) => e.id !== which));
    if (which === id && !current) go(bar[0] && bar[0].id !== which ? bar[0].href : links.home());
  };
  return (
    <>
      <div className="dl-nav">
        <AppMenu />
        <NavBar appName={app.label} tabs={bar} current={current?.name ?? id} onSelect={(to) => { const tab = bar.find((t) => t.id === to); if (tab) go(tab.href); }} onClose={close}
          onMenuOpen={(name) => { const tab = tabs.find((t) => t.name === name); if (tab) void load(tab); }} onEdit={fixed ? undefined : () => setEditing(true)} />
      </div>
      {editing && <NavEditor items={items} favourites={favourites} onClose={() => setEditing(false)} onSave={(next) => { keep(user.id, nav, next); setOwn(next); }} />}
    </>
  );
}
