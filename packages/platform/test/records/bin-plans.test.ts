import { afterAll, beforeAll, expect, it } from 'vitest';
import type { DatabaseTx } from '../../src/db/index.js';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(); });
afterAll(() => p.db.close());

type Asked = readonly [sql: string, params: readonly unknown[] | undefined];

/** The same database, which writes down what it is asked. */
function listening(asked: Asked[]): TestPlatform['db'] {
  const on = <T extends DatabaseTx>(tx: T): T => ({
    ...tx,
    query: ((sql: string, params?: readonly unknown[]) => { asked.push([sql, params]); return tx.query(sql, params); }) as T['query'],
    transaction: ((work: Parameters<T['transaction']>[0], options?: Parameters<T['transaction']>[1]) => tx.transaction((inner) => work(on(inner)), options)) as T['transaction'],
  });
  return on(p.db as unknown as DatabaseTx) as unknown as TestPlatform['db'];
}

/** The tables that a statement reads from the first to the last row though it could use an index. */
const readWhole = ([sql, params]: Asked): Promise<string[]> => p.db.transaction(async (tx) => {
  await tx.query('SET LOCAL enable_seqscan = off');
  const { rows } = await tx.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${sql}`, params);
  return rows.flatMap((r) => /Seq Scan on "?(\w+)/.exec(r['QUERY PLAN'])?.[1] ?? []);
});

it('the recycle bin is shown and emptied without reading every record', async () => {
  const { id } = await p.records.create(p.ctx(), 'Lead', lead('Deleted Co'));
  await p.records.create(p.ctx(), 'Task', { Subject: 'Call back', WhoId: id });
  await p.records.remove(p.ctx(), 'Lead', id);
  const asked: Asked[] = [];
  const ctx = { ...p.ctx(), db: listening(asked) };
  expect((await p.records.recycleBin(ctx)).items.map((i) => i.id)).toEqual([id]);
  const before = p.clock.now;
  p.clock.now = new Date(before.getTime() + 20 * 86_400_000);
  expect(await p.records.purgeRecycleBin({ ...ctx, now: p.clock.now })).toBeGreaterThan(0);
  p.clock.now = before;
  const about = asked.filter(([sql]) => /_deletion_root|_deleted_at <=|DELETE FROM crm_cleared_lookups/.test(sql));
  expect(about.length).toBeGreaterThan(3);
  for (const one of about) expect((await readWhole(one)).filter((table) => /^o_|^crm_cleared/.test(table)), one[0]).toEqual([]);
}, 60_000);
