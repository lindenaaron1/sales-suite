import { expect, it } from 'vitest';
import type { Db } from '../../src/contracts.js';
import { transactionOn } from '../../src/db/database.js';
import { DesignSnapshots } from '../../src/design-store/snapshots.js';

/** A database whose answers come when the test says so. */
function slowDb() {
  const waiting: ((generation: number) => void)[] = [];
  const db: Db = { query: (() => new Promise((done) => { waiting.push((generation) => done({ rows: [{ kind: 'field', generation }] })); })) as unknown as Db['query'] };
  return { db, asked: () => waiting.length, answer: (generation: number) => waiting.shift()!(generation) };
}
const number = async (numbers: Promise<ReadonlyMap<string, number>>): Promise<number | undefined> => (await numbers).get('field');

it('an answer that was on its way during a change is not kept for the next one who asks', async () => {
  const [snapshots, { db, answer, asked }] = [new DesignSnapshots(60_000), slowDb()];
  const early = number(snapshots.generations(db));
  const notices: (() => void)[] = [];
  snapshots.noteChange(transactionOn(db.query, notices));
  notices.forEach((notice) => notice());
  answer(1);
  expect(await early).toBe(1);
  const next = number(snapshots.generations(db));
  expect(asked()).toBe(1);
  answer(2);
  expect(await next).toBe(2);
});

it('what a transaction sees, which may be an older moment, is not kept for the others', async () => {
  const [snapshots, { db, answer, asked }] = [new DesignSnapshots(60_000), slowDb()];
  const inside = number(snapshots.generations(transactionOn(db.query, [])));
  answer(1);
  expect(await inside).toBe(1);
  const next = number(snapshots.generations(db));
  expect(asked()).toBe(1);
  answer(2);
  expect(await next).toBe(2);
});
