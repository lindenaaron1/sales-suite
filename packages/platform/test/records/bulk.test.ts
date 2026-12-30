import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SaveError, type RecordChange, type RunContext, type SaveHook } from '../../src/contracts.js';
import type { SaveInput } from '../../src/records/index.js';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
let calls: string[] = [];
let failAfter: string | null = null;
let dry: boolean[] = [];
let deadlocks = 0;

const refuse = (message: string) => new SaveError([{ field: null, code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message }]);

const automations: SaveHook = {
  name: 'automations',
  beforeSaveMany: async (_ctx, changes) => {
    calls.push(`before ${changes.length}`);
    for (const { record } of changes) if (record.values['State'] === 'IL') record.values = { ...record.values, State: 'Illinois' };
    return new Map(changes.filter((c) => c.record.values['Company'] === 'Refused by batch').map((c) => [c.record.id, refuse('No.')]));
  },
  afterSaveMany: async (_ctx, changes) => {
    calls.push(`after ${changes.length}`);
    if (failAfter && changes.some((c) => c.record.values['Company'] === failAfter)) throw refuse('Not this one.');
  },
};
const locked: SaveHook = {
  name: 'locked',
  beforeSave: async (ctx, change) => {
    dry.push(ctx.dryRun ?? false);
    if (deadlocks > 0) {
      deadlocks--;
      throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
    }
    if (change.record.values['Company'] === 'Refused alone') throw refuse('Locked rule.');
    if (change.record.values['Company'] === 'Wrong value') change.record.values = { ...change.record.values, City: 'x'.repeat(50) };
  },
};
/** Makes a task for every lead that becomes Won, as an automation does. */
const followUp: SaveHook = {
  name: 'follow-up',
  afterSave: async (ctx: RunContext, change: RecordChange) => {
    if (change.object !== 'Lead' || change.record.values['Status'] !== 'Won' || change.old?.values['Status'] === 'Won') return;
    await p.records.create({ ...ctx, source: 'automation' }, 'Task', { Subject: `Send papers to ${change.record.values['Company']}`, WhoId: change.record.id });
  },
};

beforeAll(async () => { p = await testPlatform(undefined, { hooks: [automations, locked, followUp] }); });
beforeEach(() => { calls = []; failAfter = null; dry = []; deadlocks = 0; });
afterAll(() => p.db.close());

const total = (company: string) => p.records.count(p.ctx(), { object: 'Lead', fields: [], filters: [{ field: 'Company', operator: 'startsWith', value: company, literal: true }] });

describe('saveMany', () => {
  it('saves the good records, says what is wrong with the others, and keeps the order', async () => {
    const rows = [lead('Mix 1'), lead('Refused by batch'), lead('Mix 2', { Email: 'nope' }), lead('Refused alone'), { City: 'Ashton' }, lead('Mix 3'), lead('Wrong value')];
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', rows.map((values) => ({ values })));
    expect(results.map((r) => (r.ok ? 'saved' : r.errors[0]!.message))).toEqual([
      'saved', 'No.', 'Email: "nope" is not an e-mail address', 'Locked rule.', 'Complete this field.', 'saved', expect.stringContaining('City: the text is too long'),
    ]);
    expect(await total('Mix')).toBe(2);
  });

  it('finds the one record that makes a batch hook fail', async () => {
    failAfter = 'Half 11';
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', Array.from({ length: 20 }, (_, i) => ({ values: lead(`Half ${i}`) })));
    expect(results.flatMap((r, i) => (r.ok ? [] : [i]))).toEqual([11]);
    expect(await total('Half')).toBe(19);
  });

  it('works in batches, tells how far it is, and gives a record that comes twice its second change after the first', async () => {
    const made = await p.records.create(p.ctx(), 'Lead', lead('Twice 0'));
    calls = [];
    const progress: number[] = [];
    const rows: SaveInput[] = [{ id: made.id, values: { City: 'Ashton' } }, { values: lead('Twice 1') }, { id: made.id, values: { City: 'Elton', Phone: '(555) 555-0100' } }, ...Array.from({ length: 5 }, (_, i) => ({ values: lead(`Twice ${i + 2}`) }))];
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', rows, { batchSize: 4, onProgress: (done) => { progress.push(done); } });
    expect(results.every((r) => r.ok)).toBe(true);
    expect(progress).toEqual([2, 6, 8]);
    expect(calls).toEqual(['before 2', 'after 2', 'before 4', 'after 4', 'before 2', 'after 2']);
    expect((await p.records.get(p.ctx(), 'Lead', made.id))!.values).toMatchObject({ City: 'Elton', Phone: '(555) 555-0100' });
  });

  it('refuses the second of two equal unique values, in one batch too', async () => {
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', [{ values: lead('Unique 1', { Ref__c: 'Q-1' }) }, { values: lead('Unique 2', { Ref__c: 'q-1' }) }]);
    expect(results.map((r) => r.ok)).toEqual([true, false]);
  });

  it('names the right field when only the index sees the duplicate', async () => {
    for (const name of ['Code__c', 'Old_Code__c']) {
      await p.schema.createField(p.ctx('builder'), { object: 'Lead', name, label: name, body: { type: 'Text', length: 20, unique: true } });
    }
    await p.records.create(p.ctx(), 'Lead', lead('Race 1', { Old_Code__c: 'taken' }));
    // Stands for another person's save between the check and the write.
    await p.db.query(`CREATE FUNCTION race() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.company = 'Race 2' THEN NEW.old_code__c := 'TAKEN'; END IF; RETURN NEW; END $$`);
    await p.db.query('CREATE TRIGGER race BEFORE INSERT ON o_lead FOR EACH ROW EXECUTE FUNCTION race()');
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', [{ values: lead('Race 2', { Code__c: 'free' }) }, { values: lead('Race 3') }]);
    expect(results.map((r) => (r.ok ? 'saved' : r.errors))).toEqual([
      [{ field: 'Old_Code__c', code: 'DUPLICATE_VALUE', message: 'Old_Code__c: another record already has this value, and it must be unique.' }], 'saved',
    ]);
    await p.db.query('DROP TRIGGER race ON o_lead');
  });

  it('saves again from the start after a deadlock, but not for ever', async () => {
    deadlocks = 1;
    await p.records.create(p.ctx(), 'Lead', lead('Deadlock 1'));
    deadlocks = 2;
    expect((await p.records.saveMany(p.ctx('import'), 'Lead', [{ values: lead('Deadlock 2') }, { values: lead('Deadlock 3') }])).every((r) => r.ok)).toBe(true);
    expect(await total('Deadlock')).toBe(3);
    deadlocks = 100;
    await expect(p.records.create(p.ctx(), 'Lead', lead('Deadlock 4'))).rejects.toThrow('deadlock detected');
    expect(deadlocks).toBe(96);
  });

  it('leaves it to the caller of a transaction whether all of it may run again', async () => {
    let runs = 0;
    const work = async (tx: RunContext) => { runs++; await p.records.create(tx, 'Lead', lead('Whole')); };
    deadlocks = 1;
    await expect(p.records.transaction(p.ctx(), work)).rejects.toThrow('deadlock detected');
    expect(runs).toBe(1);
    deadlocks = 1;
    await p.records.transaction(p.ctx(), work, { repeatable: true });
    expect(runs).toBe(3);
    expect(await total('Whole')).toBe(1);
  });

  it('tells the hooks when nothing will be kept', async () => {
    await p.records.create(p.ctx(), 'Lead', lead('Told 1'), { dryRun: true });
    await p.records.saveMany(p.ctx('import'), 'Lead', [{ values: lead('Told 2') }], { dryRun: true });
    await p.records.create(p.ctx(), 'Lead', lead('Told 3'));
    expect(dry).toEqual([true, true, false]);
    dry = [];
    await p.records.create(p.ctx(), 'Lead', lead('Told 4', { Status: 'Won' }), { dryRun: true });
    // The lead, and the task that the follow-up hook makes for it.
    expect(dry).toEqual([true, true]);
  });

  it('writes nothing in a dry run, and nothing at all when one is refused under all-or-none', async () => {
    const rows = [{ values: lead('Preview 1') }, { values: lead('Preview 2', { Ref__c: 'P-1' }) }, { values: lead('Preview 3', { Ref__c: 'P-1' }) }];
    const results = await p.records.saveMany(p.ctx('import'), 'Lead', rows, { dryRun: true, batchSize: 1 });
    expect(results.map((r) => r.ok)).toEqual([true, true, false]);
    await expect(p.records.saveMany(p.ctx('import'), 'Lead', rows, { allOrNone: true })).rejects.toBeInstanceOf(SaveError);
    expect(await total('Preview')).toBe(0);
  });
});

describe('automations and locked rules around a save', () => {
  it('lets a before-save step change the record, and an after-save step write others in the same transaction', async () => {
    const made = await p.records.create(p.ctx(), 'Lead', lead('Flow Co', { State: 'IL', Status: 'Won' }));
    expect(made.values['State']).toBe('Illinois');
    const tasks = await p.records.query(p.ctx(), { object: 'Task', fields: ['Subject', 'Who.Name'], filters: [{ field: 'WhoId', operator: 'equals', value: made.id }] });
    expect(tasks.records.map((r) => r.values)).toEqual([{ Subject: 'Send papers to Flow Co', 'Who.Name': 'Tester' }]);
    await p.records.create(p.ctx(), 'Lead', lead('Dry Flow Co', { Status: 'Won' }), { dryRun: true });
    expect(await p.records.count(p.ctx(), { object: 'Task', fields: [], filters: [{ field: 'Subject', operator: 'contains', value: 'Dry Flow' }] })).toBe(0);
  });

  it('undoes everything in a transaction that fails', async () => {
    await expect(p.records.transaction(p.ctx(), async (tx) => {
      await p.records.create(tx, 'Lead', lead('Together 1'));
      await p.records.create(tx, 'Lead', lead('Refused alone'));
    })).rejects.toThrow('Locked rule.');
    expect(await total('Together')).toBe(0);
  });

  it('holds a record in a transaction only', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Held'));
    await expect(p.records.lock(p.ctx(), 'Lead', [id])).rejects.toThrow('in a transaction only');
    await p.records.transaction(p.ctx(), (tx) => p.records.lock(tx, 'Lead', [id]));
  });
});
