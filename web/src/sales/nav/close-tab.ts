import { useEffect, useRef } from 'react';

type Listener = (href: string) => void;
const listeners = new Set<Listener>();

/** Takes the tab of a page that is gone out of the navigation bar, which keeps its own list. */
export const closeTab = (href: string): void => listeners.forEach((l) => l(href));

export function useClosedTabs(then: Listener): void {
  const now = useRef(then);
  now.current = then;
  useEffect(() => {
    const listener: Listener = (href) => now.current(href);
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
}
