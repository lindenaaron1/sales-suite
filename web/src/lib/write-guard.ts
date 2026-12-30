// One guard against double submits for every page. All of them save through the browser's fetch, so the guard sits there, once.
// - A save (POST, PUT, PATCH or DELETE to /api/) that is the same as one still on its way (same method, address and
//   body) is not sent again: it gets the first one's answer.
// - The same save repeated within a few seconds of a good answer (2xx) gets that answer again, not a second record.
//   A failed answer is never reused, and only the latest save can be repeated: a different save forgets the earlier
//   ones, so on, off, on is sent three times.
// - A form names itself (FORM): pressed three times it saves once, while the same words in a form that was opened or
//   emptied since are a save of their own.
// - The button that started a save takes no more clicks until the answer comes back, and looks disabled.
// Only text bodies are compared; a file upload (a FormData or Blob body) is never held back, nor is a call marked
// repeatable.

/**
 * A POST with this header is a question or a switch, not a save (a search or a preview, whose filters are
 * too long for an address): the same one again is meant, and needs a fresh answer.
 */
export const REPEATABLE = 'x-repeatable';

/** The form a save comes from: a random name for each one that is opened or emptied. */
export const FORM = 'x-form';

export const REPEAT_WINDOW_MS = 4000;
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface Entry { done: boolean; at: number; response: Promise<Response> }

export function writeKey(input: RequestInfo | URL, init: RequestInit | undefined): string | null {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (!WRITE.has(method)) return null;
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let path: string;
  try { path = new URL(url, 'http://local').pathname + new URL(url, 'http://local').search; } catch { return null; }
  if (!path.startsWith('/api/')) return null;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (headers.has(REPEATABLE)) return null;
  const body = init?.body;
  if (body !== undefined && body !== null && typeof body !== 'string') return null;
  const form = headers.get(FORM);
  return `${method} ${path} ${body ?? ''}${form ? ` ${form}` : ''}`;
}

/** Wraps a fetch so identical saves are sent once. Pure enough to test: the clock and the fetch are given. */
export function guardedFetch(inner: typeof fetch, now: () => number = () => Date.now()): typeof fetch {
  const recent = new Map<string, Entry>();
  // the latest save started in this tab: only that one can be repeated or joined (on, off, on is sent three times)
  let latestKey: string | null = null;
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const key = writeKey(input, init);
    if (key === null) return inner(input, init);
    const t = now();
    for (const [k, e] of recent) if (e.done && t - e.at > REPEAT_WINDOW_MS) recent.delete(k);
    for (const [k, e] of recent) if (k !== key && e.done) recent.delete(k);
    const isRepeat = latestKey === key;
    latestKey = key;
    const seen = isRepeat ? recent.get(key) : undefined;
    if (seen && (!seen.done || t - seen.at <= REPEAT_WINDOW_MS)) return seen.response.then((r) => r.clone());
    const entry: Entry = { done: false, at: t, response: inner(input, init) };
    recent.set(key, entry);
    entry.response.then(
      (r) => { if (!r.ok) { if (recent.get(key) === entry) recent.delete(key); return; } entry.done = true; entry.at = now(); },
      () => { if (recent.get(key) === entry) recent.delete(key); },
    );
    return entry.response.then((r) => r.clone());
  };
}

/** Installs the guard on the page's fetch, and disables the button that started a save until its answer. */
export function installWriteGuard(): void {
  if (typeof window === 'undefined' || (window as { __writeGuard?: boolean }).__writeGuard) return;
  (window as { __writeGuard?: boolean }).__writeGuard = true;
  let lastButton: HTMLButtonElement | null = null;
  let lastAt = 0;
  // A busy button is marked, not disabled through its property, so a page's own "disabled" stays its own.
  document.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('button');
    if (!(b instanceof HTMLButtonElement)) return;
    if (b.hasAttribute('data-busy')) { e.preventDefault(); e.stopPropagation(); return; }
    if (b.type !== 'reset') { lastButton = b; lastAt = Date.now(); }
  }, true);
  document.addEventListener('submit', (e) => {
    const b = (e as SubmitEvent).submitter;
    if (b instanceof HTMLButtonElement) { lastButton = b; lastAt = Date.now(); }
  }, true);
  const guarded = guardedFetch(window.fetch.bind(window));
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const key = writeKey(input, init);
    const button = key !== null && lastButton && Date.now() - lastAt < 1500 && !lastButton.disabled ? lastButton : null;
    if (button) { button.setAttribute('data-busy', ''); button.setAttribute('aria-busy', 'true'); lastButton = null; }
    const p = guarded(input, init);
    if (button) {
      const release = () => { button.removeAttribute('data-busy'); button.removeAttribute('aria-busy'); };
      p.then(release, release);
    }
    return p;
  };
}
