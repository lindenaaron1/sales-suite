// Every request of every page goes through the browser's fetch, so the sign-in sits there, once. A request that is told
// "sign in first" (401) waits until the person has signed in, and is then sent again: the page behind it never hears of
// it and keeps what was typed. A request that carries a password is never sent again by itself: the page that asked gets
// the answer, and the person types it once more. In `solo` nothing is touched.
import type { TeamMode } from '../../../packages/platform/src/team-api.js';

/** On a request a page makes by itself while nobody is at the computer: it doesn't count against signing out. */
export const BY_ITSELF = 'x-by-itself';
/** After this long without a key or the mouse. */
export const ALONE_AFTER_MS = 60_000;

/** The way in itself: a 401 there is an answer for the page that asked. */
const WAY_IN = /^\/api\/team\/(state|sign-in|second-step|sign-out|invitation|claim|authenticator)(\/|\?|$)/;
/** With a password: somebody who is in already and wants a new phone. */
const NEW_PHONE = /^\/api\/team\/authenticator(\?|$)/;
/** The question that is always open. */
const ALWAYS_ASKED = /^\/api\/crm\/changes(\?|$)/;
const NOBODY_THERE = new Set([502, 503, 504]);
const NEW_PASSWORD = /^\/api\/team\/password(\?|$)/;
/** What a page says when somebody typed a password and was not signed in any more. The server ends the session after too many wrong ones. */
export const SIGNED_OUT = 'You were signed out, so nothing was changed. That also happens after too many wrong passwords. Type it once more.';

export interface Keeper {
  readonly mode: () => TeamMode;
  /** Asks who is signed in. `in`: this person still is. Otherwise it shows the sign-in page, and `in` comes once they are back. */
  readonly signedOut: () => Promise<'still' | 'again'>;
  /** A request got no answer. */
  readonly lost: () => void;
  readonly sinceAction: () => number;
}

const pathOf = (input: RequestInfo | URL): string => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try { const { pathname, search } = new URL(url, 'http://local'); return pathname + search; } catch { return ''; }
};

/** Whether a password goes with it, at the top of what is sent. */
function holdsPassword(path: string, body: unknown): boolean {
  if (NEW_PASSWORD.test(path)) return true;
  if (typeof body !== 'string' || !body.includes('"password"')) return false;
  try { return typeof (JSON.parse(body) as { readonly password?: unknown } | null)?.password === 'string'; } catch { return false; }
}

/** Ends with the caller's own "never mind", also while it waits for the sign-in. */
function unlessGone<T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const gone = (): void => reject(signal.reason as Error);
    if (signal.aborted) { gone(); return; }
    signal.addEventListener('abort', gone, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', gone));
  });
}

/** An answer that no page gets is read to its end all the same: until then the browser counts the request as open. */
const readOut = (res: Response): void => void res.arrayBuffer().catch(() => undefined);

export function keptFetch(inner: typeof fetch, keeper: Keeper): typeof fetch {
  return async (input, init) => {
    const path = pathOf(input);
    if (keeper.mode() === 'solo' || !path.startsWith('/api/') || (WAY_IN.test(path) && !(NEW_PHONE.test(path) && holdsPassword(path, init?.body)))) return inner(input, init);
    const signal = init?.signal;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const send = async (): Promise<Response> => {
      const alone = ALWAYS_ASKED.test(path) || keeper.sinceAction() > ALONE_AFTER_MS;
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (alone) headers.set(BY_ITSELF, '1');
      try {
        // A Request can be read once only, so each try gets a copy.
        const res = await inner(input instanceof Request ? input.clone() : input, { ...init, headers });
        if (NOBODY_THERE.has(res.status)) keeper.lost();
        return res;
      } catch (error) {
        if (!signal?.aborted) keeper.lost();
        throw error;
      }
    };
    let res = await send();
    if (res.status === 401 && method !== 'GET' && holdsPassword(path, init?.body)) {
      readOut(res);
      void keeper.signedOut();
      return new Response(JSON.stringify({ message: SIGNED_OUT }), { status: 401, headers: { 'content-type': 'application/json' } });
    }
    for (let again = 0; res.status === 401; again += 1) {
      const found = await unlessGone(keeper.signedOut(), signal);
      // Signed in and refused all the same: somebody signed in in another tab just now, or the answer is about something
      // else. Only a question is asked again.
      if (found === 'still' && (again > 0 || method !== 'GET')) return res;
      readOut(res);
      res = await send();
    }
    return res;
  };
}
