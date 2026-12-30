import type { SessionView } from '../../../../packages/platform/src/api.js';
import type { Design } from '../../../../packages/platform/src/contracts.js';
import type { CalendarView } from '../calendar/dates';
import type { Links } from './links';

export interface TabBody { readonly object?: string; readonly component?: string; readonly lwcComponent?: string; readonly page?: string; readonly url?: string; readonly icon?: string; readonly description?: string; readonly roles?: readonly string[]; readonly view?: CalendarView }
/** The tab of a custom object: the object is the tab's name, and its icon is the `motif`. */
export function bodyOfTab(tab: Design): TabBody {
  const body = tab.body as TabBody & { readonly customObject?: boolean; readonly motif?: string };
  return body.customObject ? { ...body, object: body.object ?? tab.name, icon: body.icon ?? body.motif } : body;
}

/** Where a tab leads: an object's list, the calendar for events, Home, Reports, a page of its own, or a website. */
export function hrefOfTab(tab: Design, links: Links): string {
  const { object, component, url } = bodyOfTab(tab);
  if (object === 'Event') return links.calendar();
  if (object) return links.list(object);
  if (component === 'home') return links.home();
  if (component === 'recyclebin') return links.recycleBin();
  if (component === 'reports') return links.report();
  if (component === 'dashboards') return links.dashboard();
  // The server takes no other address for a tab.
  return url && /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : links.tab(tab.name);
}

/** The tab an address belongs to: a lead's page and every list of leads belong to Leads. */
export function tabOfPath(tabs: readonly Design[], links: Links, path: string): Design | null {
  const [kind = '', name = ''] = path.replace(`${links.base}/`, '').split('/').map(decodeURIComponent);
  return tabs.find((t) => {
    const { object, component } = bodyOfTab(t);
    if (kind === 'n') return t.name === name;
    if (kind === 'page') return component === name;
    if (kind !== 'o' && kind !== 'r') return false;
    return object === name || (component === 'reports' && name === 'Report') || (component === 'dashboards' && name === 'Dashboard');
  }) ?? null;
}

export const tabNamed = (session: SessionView, name: string): Design | undefined => session.tabs?.find((t) => t.name === name);
/** The page behind a tab is called what the tab is called; `usual` for a person who doesn't have the tab. */
export const tabLabel = (session: SessionView, name: string, usual: string): string => tabNamed(session, name)?.label ?? usual;
