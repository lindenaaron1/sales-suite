import type { ReactNode } from 'react';
import { cx, iconOr, UtilityBar, type UtilityItem } from '../../ui';
import { readUtilityBar, usualIcon, type UtilityBar as Bar, type UtilityItem as BarItem } from '../../app-builder/apps/body';
import { useCrm, useLoad, useSession } from '../api/context';
import { ListPanel, NotesPanel, RecentPanel } from './panels';

interface Panel { readonly draw: (item: BarItem) => ReactNode }
const PANELS: Readonly<Record<string, Panel>> = {
  'flexipage:recentItems': { draw: (item) => <RecentPanel item={item} /> },
  'notes:notesUtilityItem': { draw: () => <NotesPanel /> },
  'flexipage:filterListCard': { draw: (item) => <ListPanel item={item} /> },
};
const NO_BAR: Bar = { centered: false, items: [] };
const within = (size: number, least: number, most: number): number => (Number.isFinite(size) ? Math.min(most, Math.max(least, size)) : least);

/** The app's utility bar, a page of its own. An app can do without one. */
function useBar(): Bar | null {
  const crm = useCrm();
  const { app } = useSession();
  const name = typeof app.body['utilityBar'] === 'string' && app.body['utilityBar'] ? app.body['utilityBar'] : null;
  // The bar's settings are read from its design as it is: the page engine drops the properties of a template.
  const page = useLoad(name ? `${name}@${app.version}` : null, async () => readUtilityBar((await crm.page({ type: 'app', pageName: name! })).page.body));
  return name === null || page.error ? NO_BAR : page.data;
}

export function Utilities({ openId, onOpenChange }: { readonly openId: string | null; readonly onOpenChange: (id: string | null) => void }) {
  const bar = useBar();
  const shown = (bar?.items ?? []).filter((i) => Object.hasOwn(PANELS, i.component));
  const items = shown.map((i): UtilityItem => ({
    id: i.identifier, label: i.label, icon: iconOr(i.icon.includes(':') ? i.icon : `utility:${i.icon}`, usualIcon(i.component)), width: within(i.width, 240, 1200), height: within(i.height, 200, 900),
    eager: i.startAutomatically,
    content: PANELS[i.component]!.draw(i),
  }));
  const none = bar !== null && items.length === 0;
  return <div className={cx('dl-utilities', bar?.centered && 'dl-utilities_centered', none && 'dl-utilities_none')}>{items.length > 0 && <UtilityBar openId={openId} onOpenChange={onOpenChange} items={items} />}</div>;
}
