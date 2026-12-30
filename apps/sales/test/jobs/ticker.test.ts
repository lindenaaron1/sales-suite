import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startTicker } from '../../src/jobs/ticker.js';
import type { LogLine } from '../../src/server/http/app.js';
import { serverWorld, type ServerWorld } from '../server/world.js';

let world: ServerWorld;
beforeEach(async () => { world = await serverWorld(); }, 180_000);
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

const runs = async (): Promise<string[]> => (await world.core.db.query<{ job: string }>('SELECT DISTINCT job FROM crm_job_runs WHERE ok ORDER BY job')).rows.map((r) => r.job);

it('runs every job that is due while the server runs, and none after it stopped', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearInterval', 'clearTimeout'] });
  const lines: LogLine[] = [];
  const ticker = startTicker(world.core, (line) => lines.push(line));
  await vi.advanceTimersByTimeAsync(2 * 60_000);
  vi.useRealTimers();
  await vi.waitFor(async () => expect(await runs()).toEqual(['purge-bins', 'scheduled-automations', 'subscriptions']), { timeout: 20_000, interval: 100 });
  await ticker.stop();
  const { rows: [before] } = await world.core.db.query('SELECT count(*) AS n FROM crm_job_runs');
  await new Promise((done) => { setTimeout(done, 300); });
  expect((await world.core.db.query('SELECT count(*) AS n FROM crm_job_runs')).rows[0]).toEqual(before);
  expect(lines).toEqual([]);
}, 60_000);
