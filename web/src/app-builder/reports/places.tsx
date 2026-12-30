import { createContext, useContext, type MouseEvent, type ReactNode } from 'react';
import { useSession } from '../../sales/api/context';
import { OWN_APPS_HOME, ownAppHref } from '../../sales/nav/links';
import { pathTo } from '../frame/routes';
import type { ReportItemKind } from './api';

/** Where the report screens lead: in Sales to its own pages, in the Builder to the Builder's. */
export interface Places {
  readonly list: (kind: ReportItemKind) => string;
  readonly view: (kind: ReportItemKind, name: string, query?: string) => string;
  readonly record: (object: string, id: string) => string;
  readonly go: (href: string, options?: { readonly replace?: boolean }) => void;
  /** The start page, for "Home > Dashboard". */
  readonly home: string;
  /** The Builder's own pages stand inside its frame; Sales's fill the page. */
  readonly inBuilder: boolean;
}
const SALES = '/sales';
/** Puts the app a builder is opened from in its address, so that it leads back there: `from=sales`, or `from=app-Projects` for one made here. */
export function fromApp(href: string, base: string): string {
  const own = base.startsWith(`${OWN_APPS_HOME}/`) ? base.slice(OWN_APPS_HOME.length + 1) : null;
  return `${href}${href.includes('?') ? '&' : '?'}from=${own === null ? 'sales' : `app-${own}`}`;
}
/** Where that app lives. Null when the builder was opened in the App Builder itself. */
export function appFrom(query: URLSearchParams): string | null {
  const from = query.get('from');
  if (from === 'sales') return SALES;
  const own = /^app-(\w+)$/.exec(from ?? '')?.[1];
  return own ? ownAppHref(own) : null;
}

export const editPath = (kind: ReportItemKind, name: string): string => pathTo('reports', kind, name);
export const newPath = (kind: ReportItemKind, type?: string): string => pathTo('reports', `new-${kind}`, ...(type ? [type] : []));

const Context = createContext<Places | null>(null);
export const PlacesProvider = Context.Provider;
export function usePlaces(): Places {
  const places = useContext(Context);
  if (!places) throw new Error('A report screen was drawn outside PlacesProvider.');
  return places;
}

const isPlain = (e: MouseEvent): boolean => !(e.ctrlKey || e.metaKey || e.shiftKey) && e.button === 0;
/** A link that stays in the app; with Ctrl it opens a new tab. */
export function To({ href, children, className, title }: { readonly href: string; readonly children: ReactNode; readonly className?: string; readonly title?: string }) {
  const { go } = usePlaces();
  return <a href={href} className={className} title={title} onClick={(e) => { if (isPlain(e)) { e.preventDefault(); go(href); } }}>{children}</a>;
}

/** The page of a record of which only the id is known. */
export function useRecordHref(): (id: string | null) => string | null {
  const { objects } = useSession();
  const { record } = usePlaces();
  return (id) => { const object = id && objects.find((o) => o.keyPrefix === id.slice(0, 3)); return id && object ? record(object.name, id) : null; };
}
