import type { CSSProperties } from 'react';
import type { SessionView } from '../../../../packages/platform/src/api.js';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import { useAskToLeave } from '../../lib/unsaved';
import { MenuButton, type MenuEntry } from '../../ui';
import { useSession } from '../api/context';
import { useNavigation } from '../nav/context';
import { hrefOfTab } from '../nav/tabs';
import { keep, kept } from '../ui/kept';

export type AppEntry = SessionView['apps'][number];

// The app is chosen before the server has answered, so it is kept without the person.
export const keptApp = (): string | null => kept<string>('', 'app');
export const keepApp = (name: string | null): void => keep('', 'app', name);

/** The app an address asks for: `/app/Service` below the address of Sales. */
export function askedApp(inside: string): string | null {
  const name = /^\/app\/([^/]+)\/?$/.exec(inside)?.[1];
  if (!name) return null;
  try { return decodeURIComponent(name); } catch { return null; }
}

export interface Brand { readonly color: string | null; readonly logo: string | null }
const PLAIN: Brand = { color: null, logo: null };
const PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|svg\+xml)[;,]/i;

/** The app's own colour and picture, where its settings say they go before the usual look. Only a colour and a picture get through. */
export function brandOf(app: Design): Brand {
  const brand = app.body['brand'];
  if (brand === null || typeof brand !== 'object' || Array.isArray(brand)) return PLAIN;
  const { headerColor, logo, shouldOverrideOrgTheme } = brand as Readonly<Record<string, unknown>>;
  if (shouldOverrideOrgTheme !== true) return PLAIN;
  return {
    color: typeof headerColor === 'string' && /^#[0-9a-f]{6}$/i.test(headerColor) ? headerColor : null,
    logo: typeof logo === 'string' && PICTURE.test(logo) ? logo : null,
  };
}
export const brandStyle = ({ color }: Brand): CSSProperties | undefined => (color ? { '--dl-app-color': color } as CSSProperties : undefined);

/** The grid of dots in front of the app's name: the apps, and every item, also those that are not in the bar (Reports, Dashboards). */
export function AppMenu() {
  const { app, apps, tabs = [] } = useSession();
  const { links, go } = useNavigation();
  // Another app starts anew, without the windows at the bottom of this one.
  const ask = useAskToLeave();
  const items: readonly MenuEntry[] = [
    { type: 'header', label: 'Apps' }, ...apps.map((a) => ({ id: a.name, label: a.label, checked: a.name === app.name, onSelect: () => { if (a.name !== app.name) ask(() => go(links.app(a)), true); } })),
    { type: 'divider' }, { type: 'header', label: 'All Items' }, ...[...tabs].sort((a, b) => a.label.localeCompare(b.label)).map((t) => ({ id: `tab ${t.name}`, label: t.label, href: hrefOfTab(t, links) })),
  ];
  return (
    <span className="dl-app-menu">
      <MenuButton icon="utility:apps" label="App Launcher" align="start" items={items} />
    </span>
  );
}
