import type { JsonObject, RunContext } from '../contracts.js';
import { readMigrations, resourceFolder, type Migration } from '../db/migrate.js';
import { NEVER } from './permission.js';
import type { AutomationStore, FailedRun, FlowJob, Interview, StoredSession } from './types.js';

/** Screens that nobody went on with, and what failed, are kept so many days. */
const [SCREEN_DAYS, FAILURE_DAYS] = [7, 90];

export function automationMigrations(): Promise<Migration[]> {
  return readMigrations(resourceFolder(import.meta.url, './migrations', 'migrations/automation'), 'automation');
}

const iso = (value: unknown): string => new Date(value as string).toISOString();

interface SessionRow { id: string; user_id: string; flow: string; version: number; step: number; state: JsonObject; at: string }
interface JobRow { id: string; kind: FlowJob['kind']; flow: string; path: string; object: string | null; record_id: string | null; user_id: string; run_at: string; state: JsonObject | null; caused_by: FlowJob['within'] }
interface FailureRow { at: string; flow: string; flow_label: string; version: number; element: string | null; element_label: string | null; message: string; user_id: string; record_id: string | null; source: FailedRun['source']; kind: FailedRun['kind'] }

/** Keeps sessions, jobs and failed runs in PostgreSQL (`migrations/`). */
export const sqlAutomationStore: AutomationStore = {
  async createSession({ db }, s) {
    await db.query('INSERT INTO crm_flow_sessions (id, user_id, flow, version, step, state, at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [s.id, s.userId, s.flow, s.version, s.step, JSON.stringify(s.state), s.at]);
  },
  async session({ db, user }, id) {
    const { rows } = await db.query<SessionRow>('SELECT * FROM crm_flow_sessions WHERE id = $1 AND user_id = $2 FOR UPDATE', [id, user.id]);
    const row = rows[0];
    return row ? { id: row.id, userId: row.user_id, flow: row.flow, version: row.version, step: row.step, state: row.state, at: iso(row.at) } : null;
  },
  async saveSession({ db }, s: StoredSession, step) {
    const { rows } = await db.query('UPDATE crm_flow_sessions SET step = $3, state = $4, at = $5 WHERE id = $1 AND step = $2 RETURNING id', [s.id, step, s.step, JSON.stringify(s.state), s.at]);
    return rows.length === 1;
  },
  async endSession({ db }, id) {
    await db.query('DELETE FROM crm_flow_sessions WHERE id = $1', [id]);
  },
  async addJobs({ db }, jobs) {
    for (const j of jobs) {
      await db.query(`INSERT INTO crm_flow_jobs (id, kind, flow, path, object, record_id, user_id, run_at, state, caused_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (flow, path, record_id) WHERE kind = 'path' DO UPDATE SET
          run_at = excluded.run_at, state = excluded.state, user_id = excluded.user_id, caused_by = excluded.caused_by, failures = 0, set_aside = false`,
        [j.id, j.kind, j.flow, j.path, j.object, j.recordId, j.userId, j.runAt, j.state && JSON.stringify(j.state), j.within]);
    }
  },
  async cancelJobs({ db }, flow, recordIds) {
    const { rows } = await db.query<JobRow>("DELETE FROM crm_flow_jobs WHERE kind = 'path' AND flow = $1 AND record_id = ANY($2::text[]) RETURNING path, record_id, user_id, caused_by", [flow, recordIds]);
    return rows.map((r) => ({ path: r.path, recordId: r.record_id, userId: r.user_id, within: r.caused_by }));
  },
  async pathRan({ db }, { flow, path, recordId, date, overAt }) {
    await db.query(`INSERT INTO crm_flow_paths_run (flow, path, record_id, date, over_at) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (flow, path, record_id) DO UPDATE SET date = excluded.date, over_at = excluded.over_at`, [flow, path, recordId, date, overAt]);
  },
  async pathsRun({ db }, flow, recordIds) {
    const { rows } = await db.query<{ path: string; record_id: string; date: string }>('SELECT path, record_id, date FROM crm_flow_paths_run WHERE flow = $1 AND record_id = ANY($2::text[])', [flow, recordIds]);
    return rows.map((r) => ({ path: r.path, recordId: r.record_id, date: r.date }));
  },
  async forgetPathsRun({ db }, flow, recordIds) {
    await db.query('DELETE FROM crm_flow_paths_run WHERE flow = $1 AND record_id = ANY($2::text[])', [flow, recordIds]);
  },
  async takeJob({ db, now }, kind) {
    const { rows } = await db.query<JobRow>(`DELETE FROM crm_flow_jobs WHERE id = (
      SELECT id FROM crm_flow_jobs WHERE run_at <= $1 AND NOT set_aside AND ($2::text IS NULL OR kind = $2) ORDER BY run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, [now.toISOString(), kind ?? null]);
    const row = rows[0];
    return row ? { id: row.id, kind: row.kind, flow: row.flow, path: row.path, object: row.object, recordId: row.record_id, userId: row.user_id, runAt: iso(row.run_at), state: row.state, within: row.caused_by } : null;
  },
  async heldRuns({ db }) {
    const { rows } = await db.query<{ state: JsonObject }>("SELECT state FROM crm_flow_jobs WHERE kind = 'wait' AND run_at = $1 ORDER BY state->>'startedAt', id", [NEVER]);
    return rows.map((r) => r.state as unknown as Interview);
  },
  async release({ db, now }, flow, goOn) {
    const held = "kind = 'wait' AND run_at = $1 AND state->'frames'->0->>'design' = $2";
    if (goOn) await db.query(`UPDATE crm_flow_jobs SET run_at = $3 WHERE ${held}`, [NEVER, flow, now.toISOString()]);
    else await db.query(`DELETE FROM crm_flow_jobs WHERE ${held}`, [NEVER, flow]);
  },
  async jobFailed({ db }, id, retryAt, tries) {
    const { rows } = await db.query<{ set_aside: boolean }>(
      'UPDATE crm_flow_jobs SET failures = failures + 1, run_at = $2, set_aside = failures + 1 >= $3 WHERE id = $1 RETURNING set_aside', [id, retryAt, tries]);
    return rows[0]?.set_aside === true;
  },
  async scheduleFailed({ db }, flow) {
    const { rows } = await db.query<{ failures: number }>(`INSERT INTO crm_flow_schedules (flow, last_run, failures) VALUES ($1, 'epoch', 1)
      ON CONFLICT (flow) DO UPDATE SET failures = crm_flow_schedules.failures + 1 RETURNING failures`, [flow]);
    return rows[0]!.failures;
  },
  async lastScheduledRun({ db }, flow) {
    const { rows } = await db.query<{ last_run: string }>('SELECT last_run FROM crm_flow_schedules WHERE flow = $1 FOR UPDATE', [flow]);
    return rows[0] ? iso(rows[0].last_run) : null;
  },
  async activeSince({ db }, flow) {
    const { rows } = await db.query<{ at: string | null }>(`SELECT COALESCE(min(e.at) FILTER (WHERE e.action IN ('activated', 'undeleted')), min(e.at)) AS at
      FROM crm_designs d JOIN crm_design_events e ON e.design_id = d.id
      WHERE d.kind = 'flow' AND lower(d.name) = lower($1) AND d.deleted_at IS NULL
        AND e.id > COALESCE((SELECT max(o.id) FROM crm_design_events o WHERE o.design_id = d.id AND o.action IN ('deactivated', 'deleted')), 0)`, [flow]);
    return rows[0]?.at ? iso(rows[0].at) : null;
  },
  async setLastScheduledRun({ db }, flow, at) {
    await db.query('INSERT INTO crm_flow_schedules (flow, last_run) VALUES ($1, $2) ON CONFLICT (flow) DO UPDATE SET last_run = excluded.last_run, failures = 0', [flow, at]);
  },
  async logFailure({ db }: RunContext, r) {
    await db.query(`INSERT INTO crm_flow_failures (at, flow, flow_label, version, element, element_label, message, user_id, record_id, source, kind)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [r.at, r.flow, r.flowLabel, r.version, r.element, r.elementLabel, r.message, r.userId, r.recordId, r.source, r.kind]);
  },
  async purge({ db, now }) {
    const before = (days: number): string => new Date(now.getTime() - days * 86_400_000).toISOString();
    await db.query('DELETE FROM crm_flow_sessions WHERE at < $1', [before(SCREEN_DAYS)]);
    await db.query('DELETE FROM crm_flow_failures WHERE at < $1', [before(FAILURE_DAYS)]);
    await db.query('DELETE FROM crm_flow_jobs WHERE set_aside AND run_at < $1', [before(FAILURE_DAYS)]);
    await db.query('DELETE FROM crm_flow_paths_run WHERE over_at < $1', [now.toISOString()]);
  },
  async failures({ db }, filter = {}) {
    const { rows } = await db.query<FailureRow>('SELECT * FROM crm_flow_failures WHERE $1::text IS NULL OR flow = $1 ORDER BY id DESC LIMIT $2::int', [filter.flow ?? null, filter.limit ?? 100]);
    return rows.map((r) => ({
      at: iso(r.at), flow: r.flow, flowLabel: r.flow_label, version: r.version, element: r.element, elementLabel: r.element_label, message: r.message,
      userId: r.user_id, recordId: r.record_id, source: r.source, kind: r.kind,
    }));
  },
};
