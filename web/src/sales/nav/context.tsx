import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useSession } from '../api/context';
import { fromKept, linksUnder, type Links } from './links';

export interface Navigation {
  readonly links: Links;
  readonly go: (href: string, options?: { readonly replace?: boolean }) => void;
}
/** Off the app (a canvas in the Builder) links lead nowhere. */
const Nav = createContext<Navigation>({ links: linksUnder('/sales'), go: () => undefined });

export const NavigationProvider = Nav.Provider;
export const useNavigation = (): Navigation => useContext(Nav);
export const useLinks = (): Links => useContext(Nav).links;

/** Turns an address kept in a design, a formula or a text into one of the app's own; null for any other. */
export function useOwnAddress(): (href: string) => string | null {
  const { base } = useLinks();
  const { objects } = useSession();
  return useMemo(() => {
    const prefixes = new Map(objects.map((o) => [o.keyPrefix, o.name]));
    return (href) => (href.startsWith(`${base}/`) ? href : href.startsWith('/') ? fromKept(linksUnder(base), href, (id) => prefixes.get(id.slice(0, 3))) : null);
  }, [base, objects]);
}

/** The address of a mailto: link; null when it is written wrongly, and then the browser may try. */
export function addressOfMail(href: string): string | null {
  try {
    return decodeURIComponent(href.slice('mailto:'.length).split('?')[0]!) || null;
  } catch {
    return null;
  }
}

export interface LinkCatcherProps {
  /** An e-mail address was pressed; false lets the computer's own mail program open. */
  readonly onMail?: (address: string) => boolean;
  readonly children: ReactNode;
}
/**
 * Opens plain links to pages of the app without loading it again, also those inside formulas and rich text and those in
 * windows, which are drawn at the end of the page. A click with Ctrl, Shift or the middle button is the browser's.
 */
export function LinkCatcher({ onMail, children }: LinkCatcherProps) {
  const { go } = useNavigation();
  const ownAddress = useOwnAddress();
  const now = useRef({ go, onMail, ownAddress });
  now.current = { go, onMail, ownAddress };
  useEffect(() => {
    const click = (e: MouseEvent): void => {
      if (e.defaultPrevented || e.button > 1) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      const href = a?.getAttribute('href');
      if (!a || !href || !a.closest('.sf-area')) return;
      const at = now.current;
      // A mailto: link in a text: also with Ctrl or the middle button the computer's own mail program must not get it.
      if (/^mailto:/i.test(href)) {
        const address = addressOfMail(href);
        if (address && at.onMail?.(address)) e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      const mail = a.getAttribute('data-mail');
      if (mail && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) && at.onMail?.(mail)) return e.preventDefault();
      const ours = at.ownAddress(href);
      if (!ours) return;
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.getAttribute('target') === '_blank') {
        if (ours !== href) a.setAttribute('href', ours);
        return;
      }
      e.preventDefault();
      at.go(ours);
    };
    document.addEventListener('click', click);
    document.addEventListener('auxclick', click);
    return () => { document.removeEventListener('click', click); document.removeEventListener('auxclick', click); };
  }, []);
  return <>{children}</>;
}
