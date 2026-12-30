import { describe, expect, it } from 'vitest';
import { createPgDatabase, createTestDatabase, NO_TEST_POSTGRES, testServer } from '@sales-suite/platform/db';
import { runLogged, type Counts } from '../../src/jobs/run-log.js';

const TABLE = 'CREATE TABLE crm_job_runs (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, job text NOT NULL, started_at timestamptz NOT NULL, finished_at timestamptz, ok boolean, counts jsonb NOT NULL DEFAULT \'{}\', error text)';
const now = () => new Date();
const explain = () => 'Stopped.';

describe('a job', () => {
  it('marks a run that was cut off when the next one starts', async () => {
    const db = await createTestDatabase();
    try {
      await db.query(TABLE);
      await db.query("INSERT INTO crm_job_runs (job, started_at) VALUES ('purge-bins', now()), ('subscriptions', now())");
      expect(await runLogged(db, 'purge-bins', now, async () => ({ records: 1 }), explain)).toBe('done');
      const { rows } = await db.query<{ job: string; ok: boolean | null }>('SELECT job, ok FROM crm_job_runs ORDER BY id');
      expect(rows.map((r) => [r.job, r.ok])).toEqual([['purge-bins', false], ['subscriptions', null], ['purge-bins', true]]);
    } finally {
      await db.close();
    }
  });

  it.skipIf(NO_TEST_POSTGRES !== null)('keeps its lock for longer than an idle transaction may last', async () => {
    const outer = await createTestDatabase();
    const { rows: [{ name }] } = await outer.query<{ name: string }>('SELECT current_database() AS name') as { rows: [{ name: string }] };
    const db = createPgDatabase({ ...testServer(process.env['TEST_DATABASE_URL']!), database: name, max: 4, idle_in_transaction_session_timeout: 300 });
    try {
      await db.query(TABLE);
      const second: unknown[] = [];
      const work = async (): Promise<Counts> => {
        await new Promise((done) => { setTimeout(done, 1200); });
        second.push(await runLogged(db, 'weekly-export', now, async () => ({}), explain));
        return { updated: 1 };
      };
      expect(await runLogged(db, 'weekly-export', now, work, explain)).toBe('done');
      expect(second).toEqual(['already running']);
      expect(await runLogged(db, 'weekly-export', now, async () => ({ records: 2 }), explain)).toBe('done');
    } finally {
      await db.close();
      await outer.close();
    }
  });
});

it('a run that fails keeps what was said about it, and a quiet run is kept once an hour', async () => {
  const db = await createTestDatabase();
  try {
    await db.query(TABLE);
    expect(await runLogged(db, 'purge-bins', now, () => Promise.reject(new Error('a value of a record')), explain)).toBe('failed');
    for (let i = 0; i < 3; i++) await runLogged(db, 'subscriptions', now, async () => ({ sent: 0 }), explain);
    const { rows } = await db.query('SELECT job, ok, error FROM crm_job_runs ORDER BY id');
    expect(rows).toEqual([{ job: 'purge-bins', ok: false, error: 'Stopped.' }, { job: 'subscriptions', ok: true, error: null }]);
  } finally {
    await db.close();
  }
});
