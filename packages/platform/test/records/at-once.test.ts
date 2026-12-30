import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunContext } from '../../src/contracts.js';
import { NO_TEST_POSTGRES } from '../../src/db/index.js';
import { createPlatform, type Platform } from '../../src/platform.js';
import { MEMBER, lead, person } from '../support/platform.js';
import { automation, flow, lit, ref, to, when, type TestAutomation } from '../automation/support.js';

// Only a server with several connections shows these: TEST_DATABASE_URL=postgres://postgres:…@localhost:<port>/postgres
describe.skipIf(NO_TEST_POSTGRES)('two at the same moment', () => {
  let p: TestAutomation;
  let other: Platform;
  let carl: RunContext;
  beforeAll(async () => {
    p = await automation();
    other = createPlatform({ db: p.db, designCheckMs: 0, clock: () => p.clock.now, encryptionKey: Buffer.alloc(32, 7) });
    carl = other.context(person(MEMBER), 'page');
  });
  afterAll(() => p.db.close());

  const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
  const outcome = async (work: Promise<unknown>): Promise<'saved' | 'refused'> => work.then(() => 'saved' as const, () => 'refused' as const);

  it('a task saved while its lead is being deleted goes with the lead or is refused', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Going Co'));
    let removing: Promise<unknown> | undefined;
    let removed = false;
    await p.records.transaction(p.ctx(), async (ctx) => {
      await p.records.create(ctx, 'Task', { Subject: 'Late task', WhoId: id });
      removing = other.records.remove(carl, 'Lead', id).then(() => { removed = true; });
      // The deletion has to wait for this one. Today it does not, and is over before the task is there.
      await wait(1500);
      expect(removed).toBe(false);
    });
    await removing;
    const left = await p.db.query("SELECT t.id FROM o_task t JOIN o_lead l ON l.id = t.whoid WHERE t.subject = 'Late task' AND NOT t.isdeleted AND l.isdeleted");
    expect(left.rows).toEqual([]);
  });

  it('a task for a lead whose deletion is not over yet waits, and is refused', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Gone Co'));
    let adding: Promise<'saved' | 'refused'> | undefined;
    await p.records.transaction(p.ctx(), async (ctx) => {
      await p.records.remove(ctx, 'Lead', id);
      adding = outcome(other.records.create(carl, 'Task', { Subject: 'Too late', WhoId: id }));
      await wait(1500);
    });
    expect(await adding).toBe('refused');
  });

  it('an ordinary save of a lead does not hold up a new task for it', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Busy Co'));
    await p.records.transaction(p.ctx(), async (ctx) => {
      await p.records.update(ctx, 'Lead', id, { City: 'Elton' });
      const first = await Promise.race([outcome(other.records.create(carl, 'Task', { Subject: 'At once', WhoId: id })), wait(3000).then(() => 'waits' as const)]);
      expect(first).toBe('saved');
    });
  });

  it('a scheduled path decides on the record as it is when its turn comes', async () => {
    await p.use(flow('Later_Path', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', filters: [{ field: 'City', operator: 'EqualTo', value: lit('Pathville') }], scheduledPaths: [{ name: 'Async', pathType: 'AsyncAfterCommit', connector: to('Still_New') }] },
      decisions: [{ name: 'Still_New', rules: [{ name: 'Yes', conditionLogic: 'and', conditions: [when('$Record.Status', 'EqualTo', 'New')], connector: to('Up') }] }],
      recordUpdates: [{ name: 'Up', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('$Record.Id') }], inputAssignments: [{ field: 'Status', value: lit('Callback scheduled') }] }],
    }));
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Path Co', { City: 'Pathville', Status: 'New' }));
    let due: Promise<number> | undefined;
    await p.records.transaction(p.ctx(), async (ctx) => {
      await p.records.update(ctx, 'Lead', id, { Status: 'Won' });
      due = p.engine.runDue(p.ctx('job'), { user: async (_, who) => person(who) });
      await wait(1500);
    });
    await due;
    expect((await p.records.get(p.ctx(), 'Lead', id, ['Status']))!.values['Status']).toBe('Won');
  });
});
