import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type RunContext } from '../../src/contracts.js';
import { NO_TEST_POSTGRES } from '../../src/db/index.js';
import { DesignError } from '../../src/design-store/index.js';
import { createPlatform, type Platform } from '../../src/platform.js';
import { MEMBER, lead, person, testPlatform, type TestPlatform } from '../support/platform.js';

/** Resolves for everyone once `count` have come. */
function meeting(count: number): () => Promise<void> {
  let open!: () => void;
  const all = new Promise<void>((done) => { open = done; });
  return () => {
    count -= 1;
    if (count <= 0) open();
    return all;
  };
}

const reason = (result: PromiseSettledResult<unknown>): unknown => (result.status === 'rejected' ? result.reason : null);

// The in-memory database has one connection, so there everything takes turns by itself.
describe.skipIf(NO_TEST_POSTGRES)('on several connections', () => {
  let p: TestPlatform;
  /** A second server on the same database, with its own copy of the designs. */
  let other: Platform;
  let carl: RunContext;
  beforeAll(async () => {
    p = await testPlatform();
    other = createPlatform({ db: p.db, designCheckMs: 0, clock: () => p.clock.now, encryptionKey: Buffer.alloc(32, 7) });
    carl = other.context(person(MEMBER), 'page');
  });
  afterAll(() => p.db.close());

  /** Until a connection waits for a lock that another one holds. */
  async function someoneWaits(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const { rows } = await p.db.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
      if (rows.length > 0) return;
      await new Promise((done) => { setTimeout(done, 25); });
    }
    throw new Error('Nobody waited for a lock.');
  }

  it('two saves of one record take turns, and the second builds on the first', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Turns Co', { City: 'Elton' }));
    let second: Promise<unknown> | undefined;
    await p.records.transaction(p.ctx(), async (ctx) => {
      await p.records.update(ctx, 'Lead', id, { DoNotCall: true });
      second = other.records.update(carl, 'Lead', id, { DoNotCall: false, City: 'Ashton' });
      second.catch(() => undefined);
      await someoneWaits();
    });
    // The rule compares with the value before the save: read too early, that would still be "off" and the save would pass.
    await expect(second).rejects.toThrow('Do Not Call stays on.');
    expect((await p.records.get(p.ctx(), 'Lead', id, ['DoNotCall', 'City']))!.values).toMatchObject({ DoNotCall: true, City: 'Elton' });
  });

  it('saves of different fields of one record are all kept', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Fields Co'));
    const values = { City: 'Ashton', State: 'Illinois', Fee__c: 12, Attempts__c: 3, Website: 'https://www.example.com', Status: 'Contacted' };
    await Promise.all(Object.entries(values).map(([field, value], i) => (i % 2 ? p.records.update(p.ctx(), 'Lead', id, { [field]: value }) : other.records.update(carl, 'Lead', id, { [field]: value }))));
    expect((await p.records.get(p.ctx(), 'Lead', id, Object.keys(values)))!.values).toMatchObject(values);
  });

  it('of two new records with the same unique value, one is refused and its field named', async () => {
    const values = { Ref__c: '00-0000042' };
    const results = await Promise.allSettled([p.records.create(p.ctx(), 'Lead', lead('Same One', values)), other.records.create(carl, 'Lead', lead('Same Two', values))]);
    const [refused, ...more] = results.map(reason).filter((why) => why !== null);
    expect(more).toEqual([]);
    expect(refused).toBeInstanceOf(SaveError);
    expect((refused as SaveError).errors).toMatchObject([{ field: 'Ref__c', code: 'DUPLICATE_VALUE' }]);
  });

  it('two transactions that wait for each other both end well when they may be repeated', async () => {
    const { id: a } = await p.records.create(p.ctx(), 'Lead', lead('Cross A'));
    const { id: b } = await p.records.create(p.ctx(), 'Lead', lead('Cross B'));
    const meet = meeting(2);
    let runs = 0;
    const cross = (platform: Platform, context: RunContext, first: string, then: string, field: string) => platform.records.transaction(context, async (ctx) => {
      runs += 1;
      await platform.records.update(ctx, 'Lead', first, { [field]: 'x' });
      await meet();
      await platform.records.update(ctx, 'Lead', then, { [field]: 'x' });
    }, { repeatable: true });
    await Promise.all([cross(p, p.ctx(), a, b, 'City'), cross(other, carl, b, a, 'State')]);
    expect(runs).toBeGreaterThan(2);
    for (const id of [a, b]) expect((await p.records.get(p.ctx(), 'Lead', id, ['City', 'State']))!.values).toMatchObject({ City: 'x', State: 'x' });
  });

  const view = (columns: string[], baseVersion: number | null) => ({ kind: 'listView' as const, name: 'Lead.Shared', label: 'Shared', body: { label: 'Shared', columns, filters: [] }, baseVersion });
  const columnsSeenBy = async (platform: Platform): Promise<unknown> =>
    ((await platform.designs.get(platform.context(person(), 'builder'), { kind: 'listView', name: 'Lead.Shared' }))?.body as { columns?: unknown } | undefined)?.columns;

  it('of two people saving the same version of a design, one is told that it changed', async () => {
    await p.designs.save(p.ctx('builder'), view(['Name'], null));
    const results = await Promise.allSettled([p.designs.save(p.ctx('builder'), view(['Name', 'City'], 1)), other.designs.save({ ...carl, source: 'builder' }, view(['Name', 'Phone'], 1))]);
    const refused = results.map(reason).filter((why) => why !== null);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(DesignError);
    expect(refused[0]).toMatchObject({ code: 'STALE', details: { currentVersion: 2 } });
    expect(await p.designs.versions(p.ctx(), { kind: 'listView', name: 'Lead.Shared' })).toHaveLength(2);
  });

  it('a design change is seen by the other server once it is saved, not before', async () => {
    const before = await columnsSeenBy(other);
    let seenDuring: unknown;
    await p.records.transaction(p.ctx('builder'), async (ctx) => {
      await p.designs.save(ctx, view(['Company'], 2));
      seenDuring = await columnsSeenBy(other);
    });
    expect(seenDuring).toEqual(before);
    expect(await columnsSeenBy(other)).toEqual(['Company']);
  });

  it('a notice comes when the change can be read on another connection, and never for one that is undone', async () => {
    const seen = async (): Promise<boolean> => (await p.db.query("SELECT 1 FROM o_zone__c WHERE name = 'Notice'")).rows.length > 0;
    const insert = "INSERT INTO o_zone__c (id, name) VALUES ('a01000000000000NOT', 'Notice')";
    let noticed: Promise<boolean> | undefined;
    await expect(p.db.transaction(async (tx) => {
      tx.afterCommit(() => { noticed = seen(); });
      await tx.query(insert);
      throw new Error('stop');
    })).rejects.toThrow('stop');
    expect(noticed).toBeUndefined();
    await p.db.transaction(async (tx) => {
      tx.afterCommit(() => { noticed = seen(); });
      await tx.query(insert);
      expect(await seen()).toBe(false);
    });
    expect(await noticed).toBe(true);
  });
});
