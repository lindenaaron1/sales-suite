// The browser tells its listeners of Back and Forward in the order they were added. This one is added when this file is
// read, so an entry file imports it before it draws the router: only then can a page stop the router from leaving it.
type Guard = (e: PopStateEvent) => void;

let guard: Guard | null = null;
export const setBackGuard = (next: Guard | null): void => { guard = next; };

if (typeof window !== 'undefined') window.addEventListener('popstate', (e) => guard?.(e));
