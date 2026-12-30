import type { DesignKind } from '@sales-suite/platform';
import type { ChangesView } from '@sales-suite/platform/api';
import type { ClosableDatabase } from '@sales-suite/platform/db';

/** A question waits this long at most: every proxy and browser lets it through. */
const WAIT_MS = 25_000;
const LOOK_EVERY_MS = 400;
/** After more changes than this the page loads everything again anyway. */
const MOST = 500;

/** Tells an open page which designs changed, whoever changed them: the App Builder, another page or an AI program. */
export class Changes {
  readonly #stopped = new AbortController();

  constructor(private readonly db: ClosableDatabase, private readonly waitMs = WAIT_MS) {}

  async version(): Promise<number> {
    const { rows } = await this.db.query<{ version: string | number }>('SELECT COALESCE(max(id), 0) AS version FROM crm_design_events');
    return Number(rows[0]!.version);
  }

  /** Answers at once when something changed after `since`, and otherwise when something does or the time is up. */
  async after(since: number, gone: AbortSignal): Promise<ChangesView> {
    const end = AbortSignal.any([gone, this.#stopped.signal]);
    const until = performance.now() + this.waitMs;
    let version = await this.version();
    while (version <= since && !end.aborted && performance.now() < until) {
      await pause(LOOK_EVERY_MS, end);
      if (!end.aborted) version = await this.version();
    }
    // A page of a database that was put back from a copy: it starts again from here.
    if (version <= since) return { version, designs: [] };
    const { rows } = await this.db.query<{ kind: DesignKind; name: string }>(
      'SELECT kind, name FROM crm_design_events WHERE id > $1 AND id <= $2 GROUP BY kind, name ORDER BY max(id) DESC LIMIT $3::int', [since, version, MOST]);
    return { version, designs: rows };
  }

  /** The server is stopping: nobody waits any longer. */
  stop(): void {
    this.#stopped.abort();
  }
}

const pause = (ms: number, end: AbortSignal): Promise<void> => new Promise((done) => {
  const finish = (): void => { clearTimeout(timer); end.removeEventListener('abort', finish); done(); };
  const timer = setTimeout(finish, ms);
  end.addEventListener('abort', finish);
});
