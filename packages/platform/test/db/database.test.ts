import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  columnName, createPgDatabase, PLATFORM_MIGRATIONS, createTestDatabase, inTransaction, migrate, migratePlatform, readMigrations, rolledBack, splitStatements, tableName, type ClosableDatabase, type DatabaseTx,
  type TransactionOptions,
} from '../../src/db/index.js';

vi.setConfig({ hookTimeout: 60_000, testTimeout: 30_000 });
let db: ClosableDatabase;
beforeAll(async () => { db = await createTestDatabase(); await db.query('CREATE TABLE t (n int)'); });
afterAll(() => db.close());

const numbers = async (): Promise<number[]> => (await db.query<{ n: number }>('SELECT n FROM t ORDER BY n')).rows.map((r) => r.n);

describe('transactions', () => {
  it('undoes an inner one that fails and keeps the rest', async () => {
    const notices: string[] = [];
    await db.transaction(async (tx) => {
      tx.afterCommit(() => notices.push('outer'));
      await tx.query('INSERT INTO t VALUES (1)');
      await expect(inTransaction(tx, async (inner) => {
        inner.afterCommit(() => notices.push('undone'));
        await inner.query('INSERT INTO t VALUES (2)');
        throw new Error('stop');
      })).rejects.toThrow('stop');
      await inTransaction(tx, async (inner) => { inner.afterCommit(() => notices.push('inner')); await inner.query('INSERT INTO t VALUES (3)'); });
      expect(notices).toEqual([]);
    });
    expect(await numbers()).toEqual([1, 3]);
    expect(notices).toEqual(['outer', 'inner']);
  });

  it('undoes all of it when the outer one fails, and always after a dry run', async () => {
    await expect(db.transaction(async (tx) => { await tx.query('INSERT INTO t VALUES (4)'); throw new Error('stop'); })).rejects.toThrow('stop');
    expect(await rolledBack(db, async (tx) => { await tx.query('INSERT INTO t VALUES (5)'); return (await tx.query('SELECT 1 FROM t')).rows.length; })).toBe(3);
    expect(await numbers()).toEqual([1, 3]);
  });

  it('runs repeatable work again after a deadlock, with only the last try kept', async () => {
    const notices: number[] = [];
    let runs = 0;
    const work = (failures: number, code: string) => async (tx: DatabaseTx) => {
      const run = ++runs;
      tx.afterCommit(() => notices.push(run));
      await tx.query('INSERT INTO t VALUES (9)');
      if (run <= failures) await tx.query(`DO $$ BEGIN RAISE EXCEPTION 'conflict' USING ERRCODE = '${code}'; END $$`);
      return run;
    };
    expect(await db.transaction(work(2, '40P01'), { repeatable: true })).toBe(3);
    expect(notices).toEqual([3]);
    expect(await numbers()).toEqual([1, 3, 9]);

    const triesOf = async (code: string, options?: TransactionOptions): Promise<number> => {
      runs = 0;
      await expect(db.transaction(work(99, code), options)).rejects.toThrow('conflict');
      return runs;
    };
    expect(await triesOf('40001', { repeatable: true })).toBe(4);
    expect(await triesOf('40P01')).toBe(1);
    expect(await triesOf('23505', { repeatable: true })).toBe(1);
    await db.query('DELETE FROM t WHERE n = 9');
  });

  it('of the real database end when they hang, unless the caller sets other limits', async () => {
    const usual = createPgDatabase({});
    expect(usual.pool.options).toMatchObject({ statement_timeout: 120_000, idle_in_transaction_session_timeout: 60_000 });
    const own = createPgDatabase({ statement_timeout: 5 });
    expect(own.pool.options).toMatchObject({ statement_timeout: 5, idle_in_transaction_session_timeout: 60_000 });
    await Promise.all([usual.close(), own.close()]);
  });
});

describe('values', () => {
  it('come back in the forms of the contracts', async () => {
    const { rows } = await db.query("SELECT 12.50::numeric AS n, 7::bigint AS big, date '2026-12-21' AS d, timestamptz '2026-12-21 11:00-06' AS at, time '14:30' AS t, true AS b, ARRAY['a','b'] AS list, '{\"x\":1}'::jsonb AS j");
    expect(rows[0]).toEqual({ n: 12.5, big: 7, d: '2026-12-21', at: '2026-12-21T17:00:00.000Z', t: '14:30:00.000', b: true, list: ['a', 'b'], j: { x: 1 } });
  });
});

describe('migrations', () => {
  it('run once each, in order, and notice a file that changed afterwards', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'migrations-'));
    await writeFile(join(folder, '0002_b.sql'), 'INSERT INTO m VALUES (2);');
    await writeFile(join(folder, '0001_a.sql'), "-- a; comment\nCREATE TABLE m (n int, t text DEFAULT 'x;y');\nINSERT INTO m VALUES (1);");
    expect(await migrate(db, await readMigrations(folder, 'test'))).toEqual(['test/0001_a.sql', 'test/0002_b.sql']);
    expect(await migrate(db, await readMigrations(folder, 'test'))).toEqual([]);
    expect((await db.query('SELECT n FROM m')).rows).toEqual([{ n: 1 }, { n: 2 }]);
    await writeFile(join(folder, '0002_b.sql'), 'INSERT INTO m VALUES (3);');
    await expect(migrate(db, await readMigrations(folder, 'test'))).rejects.toThrow('0002_b');
  });

  it('of the platform can run again and again', async () => {
    await migratePlatform(db);
    expect(await migratePlatform(db)).toEqual([]);
    // Files of another folder don't matter; one that a newer program added to this folder does.
    const later = { name: 'platform/9999_later.sql', sql: 'CREATE TABLE later (n int);' };
    expect(await migrate(db, [...(await readMigrations(PLATFORM_MIGRATIONS, 'platform')), later])).toEqual([later.name]);
    await expect(migratePlatform(db)).rejects.toThrow('used by a newer version of Sales Suite');
  });

  it('are cut at semicolons outside quotes, comments and dollar quotes', () => {
    expect(splitStatements("SELECT ';'; DO $x$ BEGIN; END $x$; -- a;b\nSELECT 2; /* ; */")).toHaveLength(3);
  });
});

describe('names', () => {
  it('fit in 63 bytes and stay apart', () => {
    expect(tableName('Boat_House__c')).toBe('o_boat_house__c');
    const [a, b] = [columnName('x'.repeat(70)), columnName(`${'x'.repeat(69)}y`)];
    expect(Buffer.byteLength(a)).toBeLessThanOrEqual(63);
    expect(a).not.toBe(b);
  });
});
