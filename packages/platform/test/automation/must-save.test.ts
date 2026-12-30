import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { SaveError, type RecordValues, type SaveHook } from '../../src/contracts.js';
import { lead } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, type TestAutomation } from './support.js';

const FLOWS = ['Refuses', 'Spoils', 'Faults'];
/** The rules after the automations: a lead with Do Not Call must be saved, but never one from Nowhere. */
const rules: SaveHook = {
  name: 'rules',
  mustSave: ({ object, record }) => object === 'Lead' && record.values['DoNotCall'] === true,
  beforeSave: async (_, { object, record }) => {
    if (object === 'Lead' && record.values['City'] === 'Nowhere') throw new SaveError([{ field: 'City', code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'Never from Nowhere.' }]);
  },
};

let p: TestAutomation;
beforeAll(async () => { p = await automation({}, [rules]); });
afterAll(() => p.db.close());
afterEach(async () => { for (const name of FLOWS) await p.off(name).catch(() => undefined); });

const start = (element: string, triggerType: 'RecordBeforeSave' | 'RecordAfterSave') => ({ connector: to(element), object: 'Lead', triggerType, recordTriggerType: 'CreateAndUpdate' as const });
const refuses = flow('Refuses', { start: start('Stop', 'RecordBeforeSave'), customErrors: [{ name: 'Stop', customErrorMessages: [{ errorMessage: 'Not today.', isFieldError: false }] }] });
const spoils = flow('Spoils', { start: start('Blank', 'RecordBeforeSave'), assignments: [{ name: 'Blank', assignmentItems: [set('$Record.Company', ''), set('$Record.City', 'Ashton')] }] });
/** Makes a task, and then a lead that lacks what a lead needs. */
const faults = flow('Faults', {
  start: start('Note', 'RecordAfterSave'),
  recordCreates: [
    { name: 'Note', object: 'Task', connector: to('Make'), inputAssignments: [{ field: 'Subject', value: lit('Half done') }, { field: 'WhoId', value: ref('$Record.Id') }] },
    { name: 'Make', object: 'Lead', inputAssignments: [{ field: 'City', value: lit('Ashton') }] },
  ],
});
const both = (name: string) => p.records.saveMany(p.ctx(), 'Lead', [{ values: lead(`${name} listed`, { DoNotCall: true }) }, { values: lead(`${name} other`) }]);
const failures = async (name: string) => { await p.engine.idle(); return p.engine.failures(p.ctx(), { flow: name }); };
const names = async (): Promise<unknown[]> => (await p.rows('Lead', ['Company'])).map((r: RecordValues) => r['Company']);

it('a Custom Error before the save refuses only the record that need not be saved', async () => {
  await p.use(refuses);
  const [listed, other] = await both('Refused');
  expect([listed!.ok, other]).toMatchObject([true, { ok: false, errors: [{ message: 'Not today.' }] }]);
  expect(await names()).toEqual(['Refused listed']);
  expect(await failures('Refuses')).toMatchObject([{ recordId: listed!.id, message: 'Not today.' }]);
});

it('what an automation sets is left out when the record cannot be saved with it', async () => {
  await p.use(spoils);
  const [listed, other] = await both('Spoiled');
  expect([listed!.ok, other!.ok]).toEqual([true, false]);
  expect(await p.rows('Lead', ['Company', 'City'], { Id: listed!.id! })).toEqual([{ Company: 'Spoiled listed', City: null }]);
  expect(await failures('Spoils')).toMatchObject([{ recordId: listed!.id }]);
});

it('a fault after the save undoes only the work of the automation', async () => {
  await p.use(faults);
  const [listed, other] = await both('Faulted');
  expect([listed!.ok, other!.ok]).toEqual([true, false]);
  expect(await names()).not.toContain('Faulted other');
  expect(await p.rows('Task', ['Subject'], { Subject: 'Half done' })).toEqual([]);
  expect((await failures('Faults')).map((f) => f.recordId)).toContain(listed!.id);
});

it('the other hooks still refuse', async () => {
  await p.use(refuses);
  await expect(p.records.create(p.ctx(), 'Lead', lead('Never Co', { DoNotCall: true, City: 'Nowhere' }))).rejects.toThrow('Never from Nowhere.');
});
