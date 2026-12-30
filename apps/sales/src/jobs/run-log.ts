import type { Db } from '@sales-suite/platform';
import type { ClosableDatabase } from '@sales-suite/platform/db';
import type { ExportSchedule } from '@sales-suite/platform/api';
import type { JobHealth } from '@sales-suite/app-builder';
import { WEEKDAYS, type KnownSchedule } from '../server/data/export-schedule.js';
import { JobProblem } from './problem.js';

export type Counts = Readonly<Record<string, number>>;

/** Every job, when it runs, and after how many hours without a good run something is wrong, while the program runs. */
export const SCHEDULE = {
  'scheduled-automations': { schedule: 'Every 5 minutes', overdueHours: 3 },
  subscriptions: { schedule: 'Every minute', overdueHours: 3 },
  'purge-bins': { schedule: 'Once a day', overdueHours: 49 },
  'weekly-export': { schedule: 'Once a week', overdueHours: 24 * 8 },
  'daily-backup': { schedule: 'Once a day', overdueHours: 49 },
} as const satisfies Readonly<Record<string, { readonly schedule: string; readonly overdueHours: number }>>;

export type JobName = keyof typeof SCHEDULE;
export const isJobName = (name: string): name is JobName => Object.hasOwn(SCHEDULE, name);

const OFF = 'Switched off';
const JOB_LOCK = 4_015_520;
const RUNS_KEPT = 200;
const CUT_OFF = 'Stopped before it was finished.';

/**
 * Runs a job unless the same one is still running somewhere, and writes down how it went. A run that did nothing is only
 * kept when it is the first in an hour: one job alone would write 1,440 empty rows a day.
 */
export async function runLogged(db: ClosableDatabase, job: JobName, now: () => Date, work: () => Promise<Counts>, explain: (error: unknown) => string): Promise<'done' | 'already running' | 'failed'> {
  return withLock(db, job, async () => {
    const at = now().toISOString();
    // Nobody else holds the lock, so a run without an end was cut off.
    await db.query('UPDATE crm_job_runs SET finished_at = $2, ok = false, error = $3 WHERE job = $1 AND finished_at IS NULL', [job, at, CUT_OFF]);
    const { rows: [run] } = await db.query<{ id: number }>('INSERT INTO crm_job_runs (job, started_at) VALUES ($1, $2) RETURNING id', [job, at]);
    const end = (ok: boolean, counts: Counts, error: string | null) =>
      db.query('UPDATE crm_job_runs SET finished_at = $2, ok = $3, counts = $4::jsonb, error = $5 WHERE id = $1', [run!.id, now().toISOString(), ok, JSON.stringify(counts), error]);
    try {
      const counts = await work();
      await end(true, counts, null);
      if (Object.values(counts).every((n) => n === 0)) await dropIfQuiet(db, job, run!.id);
      return 'done' as const;
    } catch (error) {
      await end(false, error instanceof JobProblem ? error.counts : {}, explain(error));
      return 'failed' as const;
    } finally {
      await db.query('DELETE FROM crm_job_runs WHERE job = $1 AND id <= (SELECT id FROM crm_job_runs WHERE job = $1 ORDER BY id DESC OFFSET $2::int LIMIT 1)', [job, RUNS_KEPT]);
    }
  });
}

async function dropIfQuiet(db: Db, job: JobName, id: number): Promise<void> {
  await db.query(`DELETE FROM crm_job_runs r WHERE r.id = $2 AND EXISTS (
    SELECT 1 FROM crm_job_runs e WHERE e.job = $1 AND e.id < r.id AND e.ok AND e.started_at > r.started_at - interval '1 hour')`, [job, id]);
}

/** The lock belongs to a transaction that stays open while the job works, so it is gone when the server stops half-way. */
export async function withLock<T>(db: ClosableDatabase, job: JobName, work: () => Promise<T>): Promise<T | 'already running'> {
  // PGlite has one connection: a transaction held open would block the job itself, and there is only one server anyway.
  if (!('pool' in db)) return work();
  return db.transaction(async (tx) => {
    // This transaction waits all through the job, and PostgreSQL would end one that waits longer than a minute.
    await tx.query('SET LOCAL idle_in_transaction_session_timeout = 0');
    const { rows } = await tx.query<{ got: boolean }>('SELECT pg_try_advisory_xact_lock($1, hashtext($2)) AS got', [JOB_LOCK, job]);
    return rows[0]?.got === true ? work() : 'already running' as const;
  });
}

type Runs = JobHealth['runs'];

/** The last ten runs of each job, the newest first. */
export async function runsByJob(db: Db): Promise<ReadonlyMap<string, Runs>> {
  const { rows } = await db.query<{ job: string; started_at: string; finished_at: string | null; ok: boolean | null; counts: Counts; error: string | null }>(
    `SELECT job, started_at, finished_at, ok, counts, error FROM (SELECT *, row_number() OVER (PARTITION BY job ORDER BY id DESC) AS n FROM crm_job_runs) r WHERE n <= 10 ORDER BY job, n`);
  const iso = (at: string | null): string | null => (at === null ? null : new Date(at).toISOString());
  const found = new Map<string, Runs>();
  for (const r of rows) found.set(r.job, [...found.get(r.job) ?? [], { startedAt: iso(r.started_at)!, finishedAt: iso(r.finished_at), ok: r.ok, counts: r.counts, error: r.error }]);
  return found;
}

const HOUR_MS = 3_600_000;

/** Whether a job had no good run for too long although the program was running. The time it was switched off does not count. */
function isOverdue(job: JobName, runs: Runs, weekly: KnownSchedule, now: Date, runningSince: Date): boolean {
  if (job === 'weekly-export' && !weekly.on) return false;
  const good = runs.find((r) => r.ok === true)?.startedAt;
  const from = [runningSince.toISOString(), ...(good ? [good] : []), ...(job === 'weekly-export' ? [weekly.changedAt, weekly.lastGood].filter((at) => at !== null) : [])].sort().at(-1)!;
  return now.getTime() - Date.parse(from) > SCHEDULE[job].overdueHours * HOUR_MS;
}

const scheduleText = (job: JobName, { on, weekday }: ExportSchedule): string => (job !== 'weekly-export' ? SCHEDULE[job].schedule : on ? `Every ${WEEKDAYS[weekday]}` : OFF);

/** `backupsOn`: a folder for the daily backup is chosen. */
export async function jobHealth(db: Db, now: Date, weekly: KnownSchedule, runningSince: Date, backupsOn = false): Promise<readonly JobHealth[]> {
  const known = await runsByJob(db);
  return (Object.keys(SCHEDULE) as JobName[]).map((job) => {
    const runs = known.get(job) ?? [];
    if (job === 'daily-backup' && !backupsOn) return { job, schedule: OFF, ok: true, runs };
    return { job, schedule: scheduleText(job, weekly), ok: runs.find((r) => r.ok !== null)?.ok !== false && !isOverdue(job, runs, weekly, now, runningSince), runs };
  });
}
