import type { RunContext } from '@sales-suite/platform';
import type { Health } from '@sales-suite/app-builder';
import { jobHealth } from '../../jobs/run-log.js';
import { exportSchedule } from '../data/export-schedule.js';
import type { Core } from './core.js';

/** What `/builder/health` shows. Numbers and kinds of work only: nothing of any record. */
export async function healthOf(core: Core, ctx: RunContext): Promise<Health> {
  const { records } = core.platform;
  const objects = await records.objects();
  const [jobs, counts, failures, notSent] = await Promise.all([
    exportSchedule(core.platform, ctx).then(async (weekly) => jobHealth(ctx.db, ctx.now, weekly, core.startedAt, await core.backups.isOn())), Promise.all(objects.map((o) => records.count(core.systemContext(), { object: o.name, fields: ['Id'] }))),
    core.automation.failures(ctx, { limit: 500 }), ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM crm_not_sent'),
  ]);
  return { jobs, records: objects.map((o, i) => ({ object: o.name, label: o.labelPlural, count: counts[i]! })), failedRuns: failures.length, notSent: notSent.rows[0]!.n };
}
