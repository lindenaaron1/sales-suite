/** What an editor holds: every step back and forward, and what the server has. */
export interface Steps<T> {
  readonly past: readonly T[];
  readonly now: T;
  readonly future: readonly T[];
  /** Null for something that was never saved. */
  readonly saved: T | null;
  /** Changes with the same key one after another are one Undo step, so a typed word is not undone letter by letter. */
  readonly key: string | null;
}

const MOST = 200;

export const startSteps = <T>(now: T, isNew: boolean): Steps<T> => ({ past: [], now, future: [], saved: isNew ? null : now, key: null });

export function step<T>(s: Steps<T>, now: T, key: string | null = null): Steps<T> {
  if (now === s.now) return s;
  if (key !== null && key === s.key) return { ...s, now, future: [] };
  return { ...s, past: [...s.past.slice(1 - MOST), s.now], now, future: [], key };
}
export function undo<T>(s: Steps<T>): Steps<T> {
  const back = s.past.at(-1);
  return back === undefined ? s : { ...s, past: s.past.slice(0, -1), now: back, future: [s.now, ...s.future], key: null };
}
export function redo<T>(s: Steps<T>): Steps<T> {
  const [next, ...future] = s.future;
  return next === undefined ? s : { ...s, past: [...s.past, s.now], now: next, future, key: null };
}
export const saved = <T>(s: Steps<T>, what: T): Steps<T> => ({ ...s, saved: what, key: null });
export const isChanged = <T>({ now, saved: kept }: Steps<T>): boolean => kept === null || (now !== kept && JSON.stringify(now) !== JSON.stringify(kept));
