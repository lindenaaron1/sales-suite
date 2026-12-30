import { useCallback, useState } from 'react';

/** Every state since the editor opened. */
export interface Steps<T> { readonly past: readonly T[]; readonly now: T; readonly future: readonly T[] }

export const startSteps = <T>(now: T): Steps<T> => ({ past: [], now, future: [] });
export const step = <T>(s: Steps<T>, next: T): Steps<T> => (next === s.now ? s : { past: [...s.past, s.now], now: next, future: [] });
export const undo = <T>(s: Steps<T>): Steps<T> => (s.past.length ? { past: s.past.slice(0, -1), now: s.past.at(-1)!, future: [s.now, ...s.future] } : s);
export const redo = <T>(s: Steps<T>): Steps<T> => (s.future.length ? { past: [...s.past, s.now], now: s.future[0]!, future: s.future.slice(1) } : s);

export function useSteps<T>(start: T) {
  const [steps, setSteps] = useState(() => startSteps(start));
  return {
    now: steps.now, canUndo: steps.past.length > 0, canRedo: steps.future.length > 0,
    change: useCallback((edit: (now: T) => T) => setSteps((s) => step(s, edit(s.now))), []), undo: useCallback(() => setSteps(undo), []), redo: useCallback(() => setSteps(redo), []),
  };
}
