import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { automation, flow, lit, ref, set, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => { p = await automation(); });
afterAll(() => p.db.close());
const task = (subject: string) => ({ object: 'Task', inputAssignments: [{ field: 'Subject', value: lit(subject) }] });
const subjects = async (start: string) => (await p.rows('Task', ['Subject'])).map((r) => String(r['Subject'])).filter((s) => s.startsWith(start));

describe('values in a run', () => {
  it('knows the summaries of the record that started it', async () => {
    await p.designs.seed(p.ctx('migration'), [
      { kind: 'field', name: 'Account.Total__c', label: 'Total', active: true, body: { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'sum', summarizedField: 'Opportunity.Amount' } },
      { kind: 'field', name: 'Account.Deals__c', label: 'Deals', active: true, body: { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'count' } },
      { kind: 'field', name: 'Account.Twice__c', label: 'Twice', active: true, body: { type: 'Currency', formula: 'Total__c * 2', scale: 2 } },
    ] as never, { existing: 'replace' });
    const a = await p.records.create(p.ctx(), 'Account', { Name: 'Big' });
    for (const n of [600, 700]) await p.records.create(p.ctx(), 'Opportunity', { Name: `O${n}`, AccountId: a.id, StageName: 'Prospecting', CloseDate: '2027-01-01', Amount: n });
    const body = (triggerType: string) => ({
      start: { object: 'Account', triggerType, recordTriggerType: 'CreateAndUpdate', connector: to('Big') },
      decisions: [{ name: 'Big', rules: [{ name: 'R', conditions: [when('$Record.Total__c', 'GreaterThan', 1000)], connector: to('T1') }], defaultConnector: to('T2') }],
    });
    const text = '{!$Record.Total__c} {!$Record.Deals__c} {!$Record.Twice__c}';
    await p.use(flow('Roll', { ...body('RecordAfterSave'), recordCreates: [{ name: 'T1', ...task(`Roll big ${text}`) }, { name: 'T2', ...task(`Roll small ${text}`) }] } as never),
      flow('RollBefore', { ...body('RecordBeforeSave'), assignments: [{ name: 'T1', assignmentItems: [set('$Record.Name', 'was big')] }, { name: 'T2', assignmentItems: [set('$Record.Name', 'was small')] }] } as never));
    await p.records.update(p.ctx(), 'Account', a.id, { Name: 'Big 2' });
    expect(await subjects('Roll')).toEqual(['Roll big 1300 2 2600']);
    expect((await p.records.get(p.ctx(), 'Account', a.id))!.values['Name']).toBe('was big');
    const fresh = await p.records.create(p.ctx(), 'Account', { Name: 'New' });
    expect(await subjects('Roll small')).toEqual(['Roll small 0 0 0']);
    expect((await p.records.get(p.ctx(), 'Account', fresh.id))!.values['Name']).toBe('was small');
    await p.off('Roll', 'RollBefore');
  });

  it('a validation rule on a count lets a new record in, however the rule is written, and holds from the next save on', async () => {
    await p.designs.seed(p.ctx('migration'), [
      { kind: 'field', name: 'Account.Cases__c', label: 'Count', active: true, body: { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'count' } },
      ...['Cases__c = 0', 'NOT(Cases__c > 0)', 'Cases__c < 1'].map((rule, i) => ({ kind: 'validationRule', name: `Account.Rule_${i}`, label: `Rule ${i}`, active: true, body: { active: true, errorConditionFormula: `AND(${rule}, LEFT(Name, 4) = 'Rule')`, errorMessage: `Needs a deal ${i}` } })),
    ] as never, { existing: 'replace' });
    const { id } = await p.records.create(p.ctx(), 'Account', { Name: 'Rule' });
    for (const i of [0, 1, 2]) await expect(p.records.update(p.ctx(), 'Account', id, { Name: 'Rule 2' })).rejects.toThrow(`Needs a deal ${i}`);
    await p.records.create(p.ctx(), 'Opportunity', { Name: 'D', AccountId: id, StageName: 'Prospecting', CloseDate: '2027-01-01' });
    await p.records.update(p.ctx(), 'Account', id, { Name: 'Rule 2' });
  });

  it('warns of a percent beside a whole number and of ^ after *, and lets the automation be saved', async () => {
    const formula = (expression: string) => p.engine.validate(p.ctx(), flow('Warn', {
      start: { object: 'Opportunity', triggerType: 'RecordBeforeSave', recordTriggerType: 'Create', connector: to('S') },
      formulas: [{ name: 'f', dataType: 'Number', scale: 2, expression }], assignments: [{ name: 'S', assignmentItems: [set('$Record.Probability', ref('f'))] }],
    } as never));
    expect(await formula('{!$Record.Probability} + 10')).toEqual([{ severity: 'warning', at: 'f', message: expect.stringContaining('10 stands for 1000% here') }]);
    expect(await formula('2 * {!$Record.Amount} ^ 2')).toEqual([{ severity: 'warning', at: 'f', message: expect.stringContaining('^ is worked out after * and /') }]);
    expect(await formula('({!$Record.Probability} + 0.1) * 100')).toEqual([]);
  });

  it('adds up money without a trace of binary fractions', async () => {
    await p.use(flow('Sum', {
      variables: [{ name: 'xs', dataType: 'SObject', objectType: 'Lead', isCollection: true }, { name: 'x', dataType: 'SObject', objectType: 'Lead' }, { name: 'ok', dataType: 'Boolean', isOutput: true, value: { booleanValue: false } }],
      start: { connector: to('Fill') },
      assignments: [{ name: 'Fill', assignmentItems: [set('x.AnnualRevenue', 0.1), set('xs', ref('x'), 'Add'), set('x.AnnualRevenue', 0.2), set('xs', ref('x'), 'Add')], connector: to('T') }, { name: 'Yes', assignmentItems: [set('ok', true)] }],
      transforms: [{ name: 'T', dataType: 'Currency', isCollection: false, connector: to('D'), transformValues: [{ transformValueReference: 'xs', transformValueActions: [{ transformType: 'Sum', inputParameters: [{ name: 'aggregateField', value: lit('AnnualRevenue') }] }] }] }],
      decisions: [{ name: 'D', rules: [{ name: 'R', conditions: [when('T', 'EqualTo', 0.3)], connector: to('Yes') }] }],
    } as never));
    expect(await p.engine.run(p.ctx(), 'Sum')).toMatchObject({ ok: true });
  });

  it('text that is no number leaves a date as it is, and the record is saved', async () => {
    const days = (name: string, value: string) => flow(name, {
      variables: [{ name: 'd', dataType: 'Date', isOutput: true, value: { dateValue: '2028-01-31' } }, { name: 't', dataType: 'String', value: { stringValue: value } }],
      start: { connector: to('A') }, assignments: [{ name: 'A', assignmentItems: [set('d', ref('t'), 'Add')] }],
    } as never);
    await p.use(days('Ten', 'ten'), days('Thirty', '30'), days('Far', '99999999999'));
    expect(await p.engine.run(p.ctx(), 'Ten')).toMatchObject({ d: '2028-01-31' });
    expect(await p.engine.run(p.ctx(), 'Thirty')).toMatchObject({ d: '2028-03-01' });
    expect(await p.engine.run(p.ctx(), 'Far').then(() => 'ran', (e: Error) => String(e))).not.toMatch(/RangeError|Invalid time/);
  });

  it('a loop inside a loop starts anew with each item, also after it was left early', async () => {
    const col = (name: string) => ({ name, dataType: 'String', isCollection: true });
    await p.use(flow('Nest', {
      variables: [col('outer'), col('inner'), { name: 'log', dataType: 'String', isOutput: true }],
      start: { connector: to('F') },
      assignments: [
        { name: 'F', assignmentItems: [set('outer', 'A', 'Add'), set('outer', 'B', 'Add')], connector: to('O') },
        { name: 'Mk', assignmentItems: [set('inner', '{!O}1', 'Assign'), set('inner', '{!O}2', 'Add'), set('inner', '{!O}3', 'Add')], connector: to('I') },
        { name: 'L', assignmentItems: [set('log', '{!I} ', 'Add')], connector: to('D') }],
      loops: [{ name: 'O', collectionReference: 'outer', nextValueConnector: to('Mk') }, { name: 'I', collectionReference: 'inner', nextValueConnector: to('L'), noMoreValuesConnector: to('O') }],
      decisions: [{ name: 'D', rules: [{ name: 'Found', conditions: [{ leftValueReference: 'I', operator: 'EndsWith', rightValue: { stringValue: '1' } }], connector: to('O') }], defaultConnector: to('I') }],
    } as never));
    expect(await p.engine.run(p.ctx(), 'Nest')).toMatchObject({ log: 'A1 B1 ' });
  });
});
