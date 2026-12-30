import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FlowRecordCreate } from '../../src/automation/metadata.js';
import { lead } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => { p = await automation(); });
afterAll(() => p.db.close());

const equal = (field: string, value: ReturnType<typeof ref> | ReturnType<typeof lit> | undefined) => ({ field, operator: 'EqualTo' as const, ...(value && { value }) });
const MATCH = { operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultipleMatchingRecords: 'UpdateLatestRecord' } as const;
/** Creates a lead of these values, or finds one, and says which one it was or what went wrong. */
const put = (more: Partial<FlowRecordCreate>) => flow('Put_Lead', {
  start: { connector: to('Put') },
  variables: [...['company', 'phone', 'email', 'city'].map((name) => ({ name, dataType: 'String', isInput: true })), { name: 'id', dataType: 'String', isOutput: true }, { name: 'why', dataType: 'String', isOutput: true }],
  recordCreates: [{
    name: 'Put', object: 'Lead', assignRecordIdToReference: 'id', faultConnector: to('Explain'),
    inputAssignments: [{ field: 'LastName', value: lit('Tester') }, ...[['Company', 'company'], ['Phone', 'phone'], ['Email', 'email'], ['City', 'city']].map(([field, name]) => ({ field: field!, value: ref(name!) }))], ...more,
  }],
  assignments: [{ name: 'Explain', assignmentItems: [set('why', ref('$Flow.FaultMessage'))] }],
});
const run = async (values: { company: string; phone?: string; email?: string; city?: string }) => p.engine.run(p.ctx(), 'Put_Lead', values);
const problems = async (f: ReturnType<typeof flow>) => (await p.engine.validate(p.ctx(), f)).map((x) => `${x.severity}: ${x.message}`);

describe('Create Records that checks for matching records', () => {
  beforeEach(() => p.use(put({ ...MATCH, filters: [equal('Email', ref('email'))] })));

  it('finds nothing by a blank value, so a lead without an address is not written over another one', async () => {
    const [one, two] = [await run({ company: 'Blank One' }), await run({ company: 'Blank Two', email: ' ' })];
    expect(one['id']).toBeTruthy();
    expect(two['id']).toBeTruthy();
    expect(two['id']).not.toBe(one['id']);
    const known = await run({ company: 'Blank Three', email: 'one@example.com' });
    expect((await run({ company: 'Blank Four', email: 'ONE@example.com' }))['id']).toBe(known['id']);
  });

  it('still finds by the other condition when only one of them is blank', async () => {
    await p.use(put({ ...MATCH, filterLogic: 'or', filters: [equal('Email', ref('email')), equal('Phone', ref('phone'))] }));
    const one = await run({ company: 'Either One', phone: '(212) 555-0111' });
    expect((await run({ company: 'Either Two', phone: '(212) 555-0111' }))['id']).toBe(one['id']);
  });

  it('reads both names for "multiple", and skips when nothing is said', async () => {
    for (const email of ['twin@example.com', 'twin@example.com']) await p.records.create(p.ctx(), 'Lead', lead('Twin Co', { Email: email }));
    const { operationOneMatchingRecord } = MATCH;
    const filters = [equal('Email', ref('email'))];
    const found = async (more: Partial<FlowRecordCreate>) => {
      const f = put({ operationOneMatchingRecord, filters, ...more });
      expect(await problems(f)).toEqual([]);
      await p.use(f);
      return (await run({ company: 'Twin Co', email: 'twin@example.com' }))['id'];
    };
    expect(await found({ operationMultMatchingRecords: 'UpdateLatestRecord' })).toBeTruthy();
    expect(await found({ operationMultMatchingRecords: 'SkipAllRecords' })).toBeNull();
    expect(await found({ operationMultipleMatchingRecords: 'UpdateLatestRecord' })).toBeTruthy();
    expect(await found({})).toBeNull();
    expect(await p.rows('Lead', ['Company'], { Email: 'twin@example.com' })).toHaveLength(2);
  });

  it('takes the fault path without a condition, and with a whole record', async () => {
    await p.use(put({ ...MATCH, filters: [] }));
    expect(await run({ company: 'No Condition' })).toMatchObject({ id: null, why: 'Add a condition that finds the matching record.' });
    const whole = flow('Whole', {
      start: { connector: to('Put') }, variables: [{ name: 'varLead', dataType: 'SObject', objectType: 'Lead' }, { name: 'why', dataType: 'String', isOutput: true }],
      recordCreates: [{ name: 'Put', inputReference: 'varLead', ...MATCH, filters: [equal('Email', lit('one@example.com'))], faultConnector: to('Explain') }], assignments: [{ name: 'Explain', assignmentItems: [set('why', ref('$Flow.FaultMessage'))] }],
    });
    const why = 'Matching records can be checked only when the field values are set manually.';
    expect(await problems(whole)).toEqual([`error: ${why}`]);
    await p.use(whole);
    expect(await p.engine.run(p.ctx(), 'Whole')).toEqual({ why });
  });

  it('is checked before the automation is activated', async () => {
    const filters = [equal('Email', ref('email'))];
    expect(await problems(put({ ...MATCH }))).toEqual(['error: Add a condition that finds the matching record.']);
    expect(await problems(put({ ...MATCH, operationOneMatchingRecord: 'Guess' as never, filters }))).toEqual(['error: Choose what to do if one matching record is found.']);
    expect(await problems(put({ operationMultipleMatchingRecords: 'Guess' as never, filters }))).toEqual(['error: Choose what to do if one matching record is found.', 'error: Choose what to do if multiple matching records are found.']);
    const blank = 'warning: The condition on Email has a blank value, so it finds no matching record.';
    for (const value of [undefined, lit(''), ref('$GlobalConstant.EmptyString')]) expect(await problems(put({ ...MATCH, filters: [equal('Email', value)] }))).toEqual([blank]);
    expect(await problems(put({ ...MATCH, filters: [{ field: 'Email', operator: 'IsNull', value: lit(true) }] }))).toEqual([]);
  });

  it('makes one record for two in one save that differ only in capitals', async () => {
    await p.use(flow('Account_Of_Lead', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', filters: [equal('City', lit('Capital City'))], connector: to('Put') },
      recordCreates: [{ name: 'Put', object: 'Account', ...MATCH, filters: [equal('Name', ref('$Record.Company'))], inputAssignments: [{ field: 'Name', value: ref('$Record.Company') }] }],
    }));
    await p.records.saveMany(p.ctx(), 'Lead', ['Mixed Co', 'MIXED CO', 'mixed co'].map((name) => ({ values: lead(name, { City: 'Capital City' }) })));
    expect(await p.rows('Account', ['Name'])).toHaveLength(1);
    await p.off('Account_Of_Lead');
  });
});

describe('a text that is no date', () => {
  it('takes the fault path of its element and says which one it is', async () => {
    const action = { type: 'apex', name: 'Meet', label: 'Meet', inputs: [{ name: 'at', label: 'Start', type: 'datetime' as const }], outputs: [], run: async () => [{ outputs: {} }] };
    const q = await automation({ actions: [action] });
    const why = [{ name: 'Explain', assignmentItems: [set('why', ref('$Flow.FaultMessage'))] }];
    const variables = [{ name: 'text', dataType: 'String', isInput: true }, { name: 'day', dataType: 'Date' }, { name: 'why', dataType: 'String', isOutput: true }];
    await q.use(
      flow('Call_It', { start: { connector: to('Do') }, variables, assignments: why, actionCalls: [{ name: 'Do', actionType: 'apex', actionName: 'Meet', inputParameters: [{ name: 'at', value: ref('text') }], faultConnector: to('Explain') }] }),
      flow('Store_It', { start: { connector: to('Do') }, variables, assignments: why, recordCreates: [{ name: 'Do', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('It') }, { field: 'ActivityDate', value: ref('text') }], faultConnector: to('Explain') }] }),
      flow('Set_It', { start: { connector: to('Do') }, variables, assignments: [{ name: 'Do', assignmentItems: [set('day', ref('text'))] }] }),
      flow('On_Save', {
        start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: to('Do') },
        actionCalls: [{ name: 'Do', actionType: 'apex', actionName: 'Meet', inputParameters: [{ name: 'at', value: ref('$Record.City') }], faultConnector: to('Mark') }],
        recordUpdates: [{ name: 'Mark', inputReference: '$Record', inputAssignments: [{ field: 'State', value: ref('$Flow.FaultMessage') }] }],
      }),
    );
    expect(await q.engine.run(q.ctx(), 'Call_It', { text: 'next week' })).toEqual({ why: 'Start is not a date.' });
    expect(await q.engine.run(q.ctx(), 'Call_It', { text: '12/31/2026 9:00 AM' })).toEqual({ why: null });
    expect(await q.engine.run(q.ctx(), 'Store_It', { text: 'next week' })).toEqual({ why: 'Due Date Only is not a date.' });
    await expect(q.engine.run(q.ctx(), 'Set_It', { text: 'next week' })).rejects.toThrow('"next week" is not a date.');
    await q.records.saveMany(q.ctx(), 'Lead', ['2026-12-31', 'next week'].map((city) => ({ values: lead('Dated Co', { City: city }) })), { allOrNone: true });
    expect((await q.rows('Lead', ['State', 'City'])).map((r) => r['State'])).toEqual(expect.arrayContaining([null, 'Start is not a date.']));
    await q.db.close();
  });
});
