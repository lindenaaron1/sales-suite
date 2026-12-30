import type { RunContext, UserContext } from '@sales-suite/platform';
import type { Core } from '../server/core/core.js';
import { rightsOn } from '../server/team/rights.js';
import { exportSchedule, whyNotNow } from '../server/data/export-schedule.js';
import { BackupProblem } from '../server/backup/format.js';
import { adminIds } from '../server/backup/in-a-team.js';
import { notify } from '../server/core/notices.js';
import { forgetErasedFiles } from '../server/files/erased.js';
import { forgetErasedNotes } from '../server/notes/versions.js';
import { writeDue } from '../server/subscriptions/send.js';
import { JobProblem } from './problem.js';
import { runLogged, runsByJob, type Counts, type JobName } from './run-log.js';

/** Waiting automations that one run takes on. The next run, five minutes later, goes on with the rest. */
const AUTOMATIONS_AT_ONCE = 500;
const DAY_MS = 86_400_000;

const WORK: Readonly<Record<JobName, (core: Core) => Promise<Counts>>> = {
  'scheduled-automations': async (core) => {
    await core.generation();
    // An automation that a person clicked through goes on with what is closed to them; one of somebody who is gone stops.
    const user = async (ctx: RunContext, id: string): Promise<UserContext | null> => {
      const found = await core.users.byId(ctx.db, id);
      return found && (rightsOn(found).all || rightsOn(found).role !== '') ? found : null;
    };
    return { ran: await core.automation.runDue(core.systemContext(), { user, forPerson: (ctx) => core.gate.asPerson(ctx), limit: AUTOMATIONS_AT_ONCE }) };
  },
  subscriptions: async (core) => {
    const { givenUp, ...counts } = await writeDue(core);
    if (givenUp.length > 0) throw new JobProblem(`${givenUp.length} of the subscriptions to reports and dashboards could not be worked out after three tries.`, { cause: givenUp[0] });
    return counts;
  },
  'purge-bins': async (core) => {
    const ctx = core.systemContext();
    // One design that can't be erased today must not keep the rest from being cleaned up.
    const [designs] = await Promise.allSettled([core.platform.designs.purge(ctx)]);
    const records = await core.platform.records.purgeRecycleBin(ctx);
    await forgetErasedNotes(core.db);
    await core.automation.purge(ctx);
    const files = await core.data.purge(ctx) + await forgetErasedFiles(core);
    await core.db.query("DELETE FROM crm_upload_parts WHERE at < $1::timestamptz - interval '1 day'", [ctx.now.toISOString()]);
    if (designs.status === 'rejected') throw designs.reason;
    return { records, designs: designs.value.length, files };
  },
  'weekly-export': async (core) => {
    const ctx = core.systemContext();
    const { id } = await core.data.exports.startFull(ctx);
    const { status, rowCount, bytes } = await core.data.exports.settled(ctx, id);
    if (status !== 'done') throw new JobProblem('The export stopped before it was finished.');
    return { records: rowCount ?? 0, bytes: bytes ?? 0 };
  },
  'daily-backup': async (core) => {
    try {
      await core.backups.make();
    } catch (error) {
      if (!(error instanceof BackupProblem)) throw error;
      await tellOfNoBackup(core, error.message);
      throw new JobProblem(error.message, { cause: error });
    }
    return { bytes: (await core.backups.view()).last?.bytes ?? 0 };
  },
};

const NO_BACKUP = 'The daily backup could not be made';

/** In the bell, once a day: it is tried again many times. */
async function tellOfNoBackup(core: Core, why: string): Promise<void> {
  const { now } = core.systemContext();
  for (const userId of await adminIds(core)) {
    const { rows } = await core.db.query("SELECT 1 FROM crm_notices WHERE user_id = $1 AND title = $2 AND at > $3::timestamptz - interval '20 hours' LIMIT 1", [userId, NO_BACKUP, now.toISOString()]);
    if (rows.length === 0) await notify(core.db, now, { userId, title: NO_BACKUP, text: why, href: '/settings/team' });
  }
}

/**
 * Whether a job that does not run every few minutes is due. The program is not always on, so nothing waits for a clock
 * time: what is due is done when the program runs next.
 */
export async function isDue(core: Core, job: 'purge-bins' | 'weekly-export' | 'daily-backup'): Promise<boolean> {
  if (job === 'daily-backup') return core.backups.isDue();
  const { now } = core.systemContext();
  const runs = (await runsByJob(core.db)).get(job) ?? [];
  if (job === 'purge-bins') return runs[0] === undefined || now.getTime() - Date.parse(runs[0].startedAt) >= DAY_MS;
  return whyNotNow(await exportSchedule(core.platform, core.systemContext()), runs.map((r) => r.startedAt), now, core.users.timeZone) === null;
}

/** Only messages known to hold no record's values; of any other error its kind. */
function explain(error: unknown): string {
  if (error instanceof JobProblem) return error.message;
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return `Stopped by an error (${[name, code].filter((part) => typeof part === 'string').join(' ') || 'unknown'}).`;
}

export type JobEnd = 'done' | 'already running' | 'failed';

/** `failed` also gets the reason in words that may be logged. */
export async function runJob(core: Core, job: JobName, failed: (error: unknown, why: string) => void = () => undefined): Promise<JobEnd> {
  return runLogged(core.db, job, () => core.systemContext().now, () => WORK[job](core), (error) => {
    const why = explain(error);
    failed(error instanceof JobProblem ? error.cause ?? error : error, why);
    return why;
  });
}
