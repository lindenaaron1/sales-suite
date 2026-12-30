// Tells every open page when a design was changed somewhere else: in another tab, by an automation, or by an AI that
// builds. The server holds the question open for up to 25 seconds, so an answer comes as soon as there is one.
import { useEffect, useRef } from 'react';
import { API_BASE, type ChangesView } from '../../../packages/platform/src/api.js';
import { tellOwnApps } from './own-apps-changed';

export type { ChangesView };
type Listener = (changes: ChangesView) => void;
type Ask = (since: number | null, signal: AbortSignal) => Promise<ChangesView>;

const AGAIN_AFTER_MS = 5_000;
/** At most one question in this time, should a server answer at once each time. */
const LEAST_MS = 1_000;
const pause = (ms: number): Promise<void> => new Promise((go) => { setTimeout(go, ms); });

/** Asks one question after the other between `start` and `stop`. The first answer of all only tells where the count stands. */
export class DesignWatch {
  #since: number | null = null;
  #over: AbortController | null = null;
  #silent = false;

  /** `back` is called with the first answer after the server gave none. */
  constructor(private readonly ask: Ask, private readonly tell: Listener, private readonly wait: (ms: number) => Promise<void> = pause, private readonly back: () => void = () => undefined) {}

  start(): void {
    if (this.#over) return;
    this.#over = new AbortController();
    void this.#run(this.#over.signal);
  }

  stop(): void {
    this.#over?.abort();
    this.#over = null;
  }

  async #run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const began = Date.now();
      try {
        const changes = await this.ask(this.#since, signal);
        if (signal.aborted) return;
        // A smaller number is a database that was put back: everything may be different.
        const moved = this.#since !== null && changes.version !== this.#since;
        this.#since = changes.version;
        if (moved) this.tell(changes);
        if (this.#silent) this.back();
        this.#silent = false;
        const left = LEAST_MS - (Date.now() - began);
        if (left > 0) await this.wait(left);
      } catch {
        if (signal.aborted) return;
        this.#silent = true;
        await this.wait(AGAIN_AFTER_MS);
      }
    }
  }
}

async function askServer(since: number | null, signal: AbortSignal): Promise<ChangesView> {
  const res = await fetch(`${API_BASE}/changes${since === null ? '' : `?since=${since}`}`, { cache: 'no-store', signal, headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`The server refused this (${res.status}).`);
  return (await res.json()) as ChangesView;
}

const listeners = new Set<Listener>();
const returns = new Set<() => void>();
const watch = new DesignWatch(askServer, (changes) => { tellOwnApps(); for (const one of [...listeners]) one(changes); }, undefined, () => { for (const one of [...returns]) one(); });
/** A browser keeps few connections to one server, so a tab nobody looks at asks nothing. It asks at once when it is seen again. */
const followSight = (): void => { if (document.hidden) watch.stop(); else watch.start(); };

export function onDesignChanges(listener: Listener): () => void {
  if (listeners.size === 0) {
    document.addEventListener('visibilitychange', followSight);
    followSight();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener('visibilitychange', followSight);
    watch.stop();
  };
}

/** Runs `then` for every change of a design, wherever it was made. */
export function useDesignChanges(then: Listener): void {
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => onDesignChanges((changes) => latest.current(changes)), []);
}

/** Runs `then` when the server answers again after it gave no answer, so that a page that could not be opened opens by itself. */
export function useServerBack(then: () => void): void {
  const latest = useRef(then);
  latest.current = then;
  useEffect(() => {
    const back = (): void => latest.current();
    returns.add(back);
    const end = onDesignChanges(() => undefined);
    return () => { returns.delete(back); end(); };
  }, []);
}
