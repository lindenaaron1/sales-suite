import type { Json } from '../../../../packages/platform/src/contracts.js';

/**
 * Small choices of one person: density, timeline filters, the tabs they put in the bar, how a list is shown. The server
 * keeps them (`SessionView.settings`); this browser holds a copy, so a page looks right before the server has answered.
 */
const nameOf = (user: string, key: string): string => `sales-suite:${user}:${key}`;

type Save = (key: string, value: Json) => Promise<unknown>;
let owner: { readonly user: string; readonly save: Save } | null = null;
let last: Promise<unknown> = Promise.resolve();

/** With the first answer of the server, before any screen is drawn. Later answers may be older than what was just changed. */
export function fillKept(user: string, settings: Readonly<Record<string, Json>>, save: Save): void {
  if (owner?.user === user) return;
  owner = { user, save };
  if (kept(user, SENT) === null) sendOwn(user, settings);
  for (const [key, value] of Object.entries(settings)) write(user, key, value);
}

const SENT = 'sent';
/** Once in each browser: what it kept before the server did goes to the server. Later, a key the server lacks was put back to the usual elsewhere. */
function sendOwn(user: string, settings: Readonly<Record<string, Json>>): void {
  const start = nameOf(user, '');
  try {
    const own = Object.keys(localStorage).flatMap((name) => (name.startsWith(start) ? [name.slice(start.length)] : []));
    write(user, SENT, true);
    for (const key of own) if (!Object.hasOwn(settings, key)) keep(user, key, kept(user, key));
  } catch {
    // A browser that keeps nothing has nothing to send.
  }
}

export function kept<T>(user: string, key: string): T | null {
  try {
    const text = localStorage.getItem(nameOf(user, key));
    return text === null ? null : (JSON.parse(text) as T);
  } catch {
    return null;
  }
}

export function keep(user: string, key: string, value: unknown): void {
  write(user, key, value);
  if (owner === null || owner.user !== user) return;
  const { save } = owner;
  // One after the other, so that the last choice is the one that stays. One that can't be saved holds in this browser.
  last = last.then(() => save(key, (value ?? null) as Json)).catch(() => undefined);
}

function write(user: string, key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(nameOf(user, key));
    else localStorage.setItem(nameOf(user, key), JSON.stringify(value));
  } catch {
    // A browser that keeps nothing starts from the server's answer next time.
  }
}
