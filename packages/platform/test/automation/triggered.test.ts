import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type RecordValues } from '../../src/contracts.js';
import { lead, OWNER } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => {
  p = await automation();
  await p.use(
    flow('A_Before', {
      start: { connector: to('Get_Zone'), object: 'Lead', triggerType: 'RecordBeforeSave', recordTriggerType: 'CreateAndUpdate' },
      formulas: [{ name: 'fCode', dataType: 'String', expression: 'LEFT({!$Record.Phone}, 3)' }],
      recordLookups: [{ name: 'Get_Zone', object: 'Zone__c', getFirstRecordOnly: true, storeOutputAutomatically: true, filters: [{ field: 'Name', operator: 'EqualTo', value: ref('fCode') }], connector: to('Set_Zone') }],
      assignments: [
        { name: 'Set_Zone', assignmentItems: [set('$Record.Zone__c', ref('Get_Zone.Id'))], connector: to('Is_STOP') },
        { name: 'Set_STOP', assignmentItems: [set('$Record.Status', 'STOP')] },
      ],
      decisions: [{ name: 'Is_STOP', rules: [{ name: 'Yes_STOP', conditions: [when('$Record.DoNotCall', 'EqualTo', true)], connector: to('Set_STOP') }] }],
    }),
    flow('B_Spread', {
      start: {
        connector: to('Get_Others'), object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', doesRequireRecordChangedToMeetCriteria: true,
        filters: [{ field: 'DoNotCall', operator: 'EqualTo', value: lit(true) }, { field: 'Phone', operator: 'IsNull', value: lit(false) }],
      },
      variables: [{ name: 'vTask', dataType: 'SObject', objectType: 'Task' }, { name: 'vTasks', dataType: 'SObject', objectType: 'Task', isCollection: true }],
      recordLookups: [{ name: 'Get_Others', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: to('Any'), filters: [
        { field: 'Phone', operator: 'EqualTo', value: ref('$Record.Phone') }, { field: 'DoNotCall', operator: 'EqualTo', value: lit(false) }, { field: 'Id', operator: 'NotEqualTo', value: ref('$Record.Id') }] }],
      decisions: [{ name: 'Any', rules: [{ name: 'Some', conditions: [when('Get_Others', 'IsNull', false)], connector: to('Each') }] }],
      loops: [{ name: 'Each', collectionReference: 'Get_Others', nextValueConnector: to('Build'), noMoreValuesConnector: to('Mark') }],
      assignments: [{ name: 'Build', connector: to('Each'), assignmentItems: [
        set('vTask.WhoId', ref('Each.Id')), set('vTask.OwnerId', ref('Each.OwnerId')), set('vTask.Subject', 'Same phone as {!$Record.Company}'), set('vTask.Status', 'Completed'), set('vTask.ActivityDate', ref('$Flow.CurrentDate')), set('vTasks', ref('vTask'), 'Add')] }],
      recordUpdates: [{ name: 'Mark', object: 'Lead', inputAssignments: [{ field: 'DoNotCall', value: lit(true) }], connector: to('Save_Tasks'), filters: [
        { field: 'Phone', operator: 'EqualTo', value: ref('$Record.Phone') }, { field: 'DoNotCall', operator: 'EqualTo', value: lit(false) }] }],
      recordCreates: [{ name: 'Save_Tasks', inputReference: 'vTasks' }],
    }),
  );
  await p.records.saveMany(p.ctx(), 'Zone__c', [{ values: { Name: '555', Allowed__c: true, Offset__c: -6 } }, { values: { Name: '556', Offset__c: -5 } }]);
});
afterAll(() => p.db.close());

const create = async (values: RecordValues) => (await p.records.create(p.ctx(), 'Lead', values)).values;
const refusal = async (work: Promise<unknown>) => {
  try { await work; } catch (error) { if (error instanceof SaveError) return error.errors[0]!; throw error; }
  throw new Error('It was not refused.');
};

describe('before a save', () => {
  it('changes the record itself, with values from a query and from formulas', async () => {
    expect(await create(lead('Zone Co', { Phone: '555-0101' }))).toMatchObject({ Status: 'New', Allowed_Area__c: true });
    expect(await create(lead('No Zone Co', { Phone: '999-0101' }))).toMatchObject({ Zone__c: null });
    expect(await create(lead('Stop Co', { DoNotCall: true }))).toMatchObject({ Status: 'STOP' });
  });

  it('shares its queries within a batch', async () => {
    const seen: string[] = [];
    const db = { ...p.db, transaction: <T>(work: (tx: never) => Promise<T>) => p.db.transaction((tx) => work({ ...tx, query: (sql: string, values?: readonly unknown[]) => { seen.push(sql); return tx.query(sql, values); } } as never)) };
    const rows = Array.from({ length: 200 }, (_, i) => ({ values: lead(`Bulk ${i}`, { Phone: `${i % 2 ? '555' : '556'}-${String(1000 + i)}` }) }));
    const saved = await p.records.saveMany({ ...p.ctx('import'), db: db as never }, 'Lead', rows);
    expect(saved.every((s) => s.ok)).toBe(true);
    expect(seen.length).toBeLessThan(60);
  });
});

describe('after a save', () => {
  it('marks every lead with the same phone and leaves a task on each', async () => {
    const phone = '555-0177';
    for (const name of ['Two', 'Three']) await create(lead(name, { Phone: phone }));
    const one = await create(lead('One', { Phone: phone }));
    await p.records.update(p.ctx(), 'Lead', String(one['Id']), { DoNotCall: true });
    expect(await p.rows('Lead', ['Company', 'DoNotCall', 'Status'], { Phone: phone })).toEqual(['One', 'Three', 'Two'].map((Company) => ({ Company, DoNotCall: true, Status: 'STOP' })));
    const tasks = await p.rows('Task', ['Subject', 'Status', 'ActivityDate', 'OwnerId', 'Who.Company'], { Subject: 'Same phone as One' });
    expect(tasks.map((t) => t['Who.Company']).sort()).toEqual(['Three', 'Two']);
    expect(tasks[0]).toMatchObject({ Status: 'Completed', ActivityDate: '2026-12-21', OwnerId: OWNER });
  });

  it('does not start again while the record keeps meeting the conditions', async () => {
    const before = (await p.rows('Task', ['Id'])).length;
    const { records } = await p.records.query(p.ctx(), { object: 'Lead', fields: ['Id'], filters: [{ field: 'Company', operator: 'equals', value: 'One' }] });
    await p.records.update(p.ctx(), 'Lead', records[0]!.id, { City: 'Ashton' });
    expect((await p.rows('Task', ['Id'])).length).toBe(before);
  });
});

describe('errors', () => {
  it('stops the save, undoes everything, says why and logs the run', async () => {
    await p.use(flow('C_Fails', {
      start: { connector: to('Make'), object: 'Account', triggerType: 'RecordAfterSave', recordTriggerType: 'Create' },
      recordCreates: [{ name: 'Make', label: 'Make a lead', object: 'Lead', inputAssignments: [{ field: 'LastName', value: lit('X') }, { field: 'Company', value: ref('$Record.Name') }, { field: 'Status', value: lit('Visit planned') }] }],
    }));
    const error = await refusal(p.records.create(p.ctx(), 'Account', { Name: 'Bad Co' }));
    expect(error).toEqual({ field: null, code: 'CANNOT_EXECUTE_FLOW_TRIGGER', message: 'We can\'t save this record because the automation “C Fails” failed. This error occurred when the automation tried to create records: FIELD_CUSTOM_VALIDATION_EXCEPTION: Pick a date and time for the visit.: Visit_At__c.' });
    expect(await p.rows('Account', ['Id'], { Name: 'Bad Co' })).toEqual([]);
    // A preview finds the same error and writes nothing down.
    expect(await p.records.saveMany(p.ctx('import'), 'Account', [{ values: { Name: 'Bad Co' } }], { dryRun: true })).toMatchObject([{ ok: false, errors: [error] }]);
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'C_Fails' })).toMatchObject([{ element: 'Make', elementLabel: 'Make a lead', version: 1, userId: OWNER, kind: 'record' }]);
  });

  it('takes the fault path, and undoes only what failed', async () => {
    await p.use(flow('C_Fails', {
      start: { connector: to('Make'), object: 'Account', triggerType: 'RecordAfterSave', recordTriggerType: 'Create' },
      recordCreates: [
        { name: 'Make', object: 'Lead', faultConnector: to('Note'), inputAssignments: [{ field: 'LastName', value: lit('X') }, { field: 'Company', value: ref('$Record.Name') }, { field: 'Status', value: lit('Visit planned') }] },
        { name: 'Note', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Failed for {!$Record.Name}: {!$Flow.FaultMessage}') }, { field: 'WhatId', value: ref('$Record.Id') }] },
      ],
    }));
    const saved = await p.records.saveMany(p.ctx(), 'Account', [{ values: { Name: 'Fault A' } }, { values: { Name: 'Fault B' } }]);
    expect(saved.every((s) => s.ok)).toBe(true);
    const tasks = await p.rows('Task', ['Subject', 'WhatId'], { WhatId: saved[1]!.id });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!['Subject']).toMatch(/^Failed for Fault B: This error occurred/);
  });

  it('shows a Custom Error at its field and refuses only the record it is about', async () => {
    await p.use(flow('C_Fails', {
      start: { connector: to('Is_Bad'), object: 'Account', triggerType: 'RecordBeforeSave', recordTriggerType: 'CreateAndUpdate' },
      decisions: [{ name: 'Is_Bad', rules: [{ name: 'Bad', conditions: [when('$Record.Name', 'EqualTo', 'Bad')], connector: to('Stop') }] }],
      customErrors: [{ name: 'Stop', customErrorMessages: [{ errorMessage: '{!$Record.Name} is not a name.', isFieldError: true, fieldSelection: 'Name' }] }],
    }));
    const saved = await p.records.saveMany(p.ctx(), 'Account', [{ values: { Name: 'Good' } }, { values: { Name: 'Bad' } }]);
    expect(saved[0]!.ok).toBe(true);
    expect(saved[1]).toMatchObject({ ok: false, errors: [{ field: 'Name', message: 'Bad is not a name.' }] });
  });
});

describe('the order of automations and their versions', () => {
  it('runs by trigger order, then without one, and only while active', async () => {
    const add = (name: string, triggerOrder: number | null) => flow(name, {
      triggerOrder, start: { connector: to('Add'), object: 'Zone__c', triggerType: 'RecordBeforeSave', recordTriggerType: 'Create' },
      assignments: [{ name: 'Add', assignmentItems: [set('$Record.Name', name.at(-1)!, 'Add')] }],
    });
    await p.use(add('Order_c', 1500), add('Order_b', null), add('Order_a', 5));
    expect((await p.records.create(p.ctx(), 'Zone__c', { Name: '-' })).values['Name']).toBe('-abc');
    await p.off('Order_b');
    expect((await p.records.create(p.ctx(), 'Zone__c', { Name: '-' })).values['Name']).toBe('-ac');
    await p.off('Order_a', 'Order_c');
  });

  it('does not start again from its own update of the record', async () => {
    await p.use(flow('Self', {
      start: { connector: to('Up'), object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate' },
      recordUpdates: [{ name: 'Up', object: 'Opportunity', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('$Record.Id') }], inputAssignments: [{ field: 'Amount', value: { formulaExpression: 'BLANKVALUE({!$Record.Amount},0)+1' } }] }],
    }));
    const made = await p.records.create(p.ctx(), 'Opportunity', { Name: 'Loop', StageName: 'Contacted', CloseDate: '2026-12-31' });
    expect(made.values['Amount']).toBe(1);
    await p.off('Self');
  });

  it('sets fields on the record that started it, when that record meets the element\'s conditions', async () => {
    await p.use(flow('Self_Set', {
      start: { connector: to('Mark'), object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate' },
      assignments: [{ name: 'Mark', assignmentItems: [set('$Record.Name', ' (seen)', 'Add')], connector: to('Up') }],
      recordUpdates: [
        { name: 'Up', inputReference: '$Record', inputAssignments: [{ field: 'Amount', value: lit(7) }], connector: to('Up_If') },
        {
          name: 'Up_If', inputReference: '$Record', inputAssignments: [{ field: 'CloseDate', value: lit('2027-01-15') }], filterLogic: 'or',
          filters: [{ field: 'StageName', operator: 'EqualTo', value: lit('Won') }, { field: 'Name', operator: 'StartsWith', value: lit('Yes') }],
        },
      ],
    }));
    const saved = await p.records.saveMany(p.ctx(), 'Opportunity', ['Yes', 'No'].map((Name) => ({ values: { Name, StageName: 'Contacted', CloseDate: '2026-12-31', Amount: 1 } })));
    expect(saved.every((r) => r.ok)).toBe(true);
    expect(await p.rows('Opportunity', ['Name', 'Amount', 'CloseDate'], { Amount: 7 })).toEqual([
      expect.objectContaining({ Name: 'No (seen)', Amount: 7, CloseDate: '2026-12-31' }),
      expect.objectContaining({ Name: 'Yes (seen)', Amount: 7, CloseDate: '2027-01-15' }),
    ]);
    await p.off('Self_Set');
  });

  it('goes through a loop with nothing inside it to what comes after', async () => {
    await p.use(flow('Empty_Loop', {
      start: { connector: to('Get_All'), object: 'Opportunity', triggerType: 'RecordAfterSave', recordTriggerType: 'Create' },
      recordLookups: [{ name: 'Get_All', object: 'Zone__c', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: to('Each') }],
      loops: [{ name: 'Each', collectionReference: 'Get_All', noMoreValuesConnector: to('Up') }],
      recordUpdates: [{ name: 'Up', inputReference: '$Record', inputAssignments: [{ field: 'Amount', value: lit(9) }] }],
    }));
    const made = await p.records.create(p.ctx(), 'Opportunity', { Name: 'After', StageName: 'Contacted', CloseDate: '2026-12-31' });
    expect(made.values['Amount']).toBe(9);
    await p.off('Empty_Loop');
  });
});
