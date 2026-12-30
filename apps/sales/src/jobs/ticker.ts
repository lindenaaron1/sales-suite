import type { Core } from '../server/core/core.js';
import type { LogLine } from '../server/http/app.js';
import { errorForLog } from '../server/http/errors.js';
import { isDue, runJob } from './jobs.js';
import type { JobName } from './run-log.js';

const MINUTE = 60_000;

/** The work that goes on by itself while the server runs. `stop` lets what is at work finish. */
export function startTicker(core: Core, log: (line: LogLine) => void): { stop(): Promise<void> } {
  const running = new Map<string, Promise<unknown>>();
  const timers: NodeJS.Timeout[] = [];
  let isOver = false;

  const every = (name: string, ms: number, work: () => Promise<unknown>, first = ms): void => {
    const turn = (): void => {
      if (isOver || running.has(name)) return;
      running.set(name, work().catch((error: unknown) => log({ level: 'error', job: name, ...errorForLog(error) })).finally(() => running.delete(name)));
    };
    timers.push(setInterval(turn, ms), setTimeout(turn, first));
  };
  const job = (name: JobName) => () => runJob(core, name, (error, why) => log({ level: 'error', job: name, why, ...errorForLog(error) }));

  every('scheduled-automations', 5 * MINUTE, job('scheduled-automations'), MINUTE);
  every('subscriptions', MINUTE, job('subscriptions'));
  for (const name of ['purge-bins', 'weekly-export', 'daily-backup'] as const) every(name, 15 * MINUTE, async () => { if (await isDue(core, name)) await job(name)(); }, 2 * MINUTE);
  // Imports and exports that a stopped server left behind, and files past their time.
  every('imports-exports', MINUTE, () => core.data.resume(core.systemContext()), 5_000);
  every('old-files', 60 * MINUTE, () => core.data.purge(core.systemContext()));

  return {
    async stop() {
      isOver = true;
      for (const timer of timers) clearTimeout(timer);
      await Promise.all(running.values());
    },
  };
}
