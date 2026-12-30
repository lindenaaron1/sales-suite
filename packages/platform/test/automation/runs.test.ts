import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowValue, InvocableAction } from '../../src/automation/index.js';
import type { RecordValues } from '../../src/contracts.js';
import { MEMBER, lead, OWNER, person } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
const sent: unknown[] = [];
const sentWithin: string[] = [];
const send: InvocableAction = {
  type: 'apex', name: 'SendNote', label: 'Send note', leavesDatabase: true, importOutputs: { length: -1 },
  inputs: [{ name: 'text', label: 'Text', type: 'string', required: true }], outputs: [{ name: 'length', label: 'Length', type: 'double' }],
  async run(ctx, calls) {
    return calls.map((c) => {
      if (c['text'] === 'fail') return { error: 'It was refused.' };
      sent.push(c['text']);
      sentWithin.push(`${String(c['text'])}: ${ctx.within ?? 'nothing'}`);
      return { outputs: { length: String(c['text']).length } };
    });
  },
};

beforeAll(async () => { p = await automation({ actions: [send] }); });
afterAll(() => p.db.close());
const at = (time: string) => { p.clock.now = new Date(time); };
const due = () => p.engine.runDue(p.ctx('job'), { user: async (_ctx, id) => person(id) });

describe('elements', () => {
  it('stops at a text whose comma stands for decimals, and saves no other number', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Comma Co', { Deal_Size__c: 7 }));
    await p.use(flow('Comma', {
      start: { connector: to('Save') }, variables: [{ name: 'typed', dataType: 'String', isInput: true }, { name: 'id', dataType: 'String', isInput: true }],
      recordUpdates: [{ name: 'Save', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('id') }], inputAssignments: [{ field: 'Deal_Size__c', value: ref('typed') }] }],
    }));
    const size = async () => (await p.records.get(p.ctx(), 'Lead', id))!.values['Deal_Size__c'];
    for (const [typed, number] of [['1,5', '1.5'], ['1234,50', '1234.50']]) await expect(p.engine.run(p.ctx(), 'Comma', { id, typed: typed! }), typed).rejects.toThrow(`Use a point for decimals, for example ${number}`);
    expect(await size()).toBe(7);
    await p.engine.run(p.ctx(), 'Comma', { id, typed: '1,234' });
    expect(await size()).toBe(1234);
  });

  it('counts, sorts, filters, loops and calls a subflow and an action', async () => {
    await p.records.saveMany(p.ctx(), 'Lead', [3, 1, 2, 5].map((n) => ({ values: lead(`Sum ${n}`, { Deal_Size__c: n, City: 'Sumville' }) })));
    await p.use(
      flow('Double', {
        start: { connector: to('Do') }, formulas: [{ name: 'fTwice', dataType: 'Number', scale: 0, expression: '{!n}*2' }],
        variables: [{ name: 'n', dataType: 'Number', isInput: true, scale: 0 }, { name: 'twice', dataType: 'Number', isOutput: true, scale: 0 }],
        assignments: [{ name: 'Do', assignmentItems: [set('twice', ref('fTwice'))] }],
      }),
      flow('Sum', {
        start: { connector: to('Get_All') },
        variables: [
          { name: 'city', dataType: 'String', isInput: true }, { name: 'total', dataType: 'Number', isOutput: true, scale: 0, value: lit(0) }, { name: 'names', dataType: 'String', isCollection: true, isOutput: true },
          { name: 'count', dataType: 'Number', isOutput: true, scale: 0 }, { name: 'len', dataType: 'Number', isOutput: true, scale: 0 }],
        recordLookups: [
          { name: 'Get_All', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: ref('city') }], connector: to('Get_Count') },
          { name: 'Get_Count', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: ref('city') }], connector: to('Big') }],
        collectionProcessors: [
          { name: 'Big', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Get_All', assignNextValueToReference: 'currentItem_Big', conditionLogic: 'and', conditions: [when('currentItem_Big.Deal_Size__c', 'GreaterThan', 1)], connector: to('Sorted') },
          { name: 'Sorted', collectionProcessorType: 'SortCollectionProcessor', collectionReference: 'Big', sortOptions: [{ sortField: 'Deal_Size__c', sortOrder: 'Desc' }], limit: 2, connector: to('Each') }],
        loops: [{ name: 'Each', collectionReference: 'Sorted', nextValueConnector: to('Twice'), noMoreValuesConnector: to('Tell') }],
        subflows: [{ name: 'Twice', flowName: 'Double', inputAssignments: [{ name: 'n', value: ref('Each.Deal_Size__c') }], storeOutputAutomatically: true, connector: to('Add') }],
        assignments: [
          { name: 'Add', assignmentItems: [set('total', ref('Twice.twice'), 'Add'), set('names', ref('Each.Company'), 'Add')], connector: to('Each') },
          { name: 'End', assignmentItems: [set('count', ref('Get_Count'), 'AssignCount'), set('len', ref('Tell.length'))] }],
        actionCalls: [{ name: 'Tell', actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: lit('Total {!total}') }], connector: to('End') }],
      }),
    );
    expect(await p.engine.run(p.ctx(), 'Sum', { city: 'Sumville' })).toEqual({ total: 16, names: ['Sum 5', 'Sum 3'], count: 4, len: 8 });
    expect(sent).toEqual(['Total 16']);
    const traced = await p.engine.debug(p.ctx(), { name: 'Sum', inputs: { city: 'sumVILLE' } });
    expect(traced).toMatchObject({ status: 'finished', outputs: { total: 16, len: null } });
    expect(sent).toHaveLength(1);
    expect(traced.trace.find((t) => t.element === 'Tell')!.lines).toEqual(['text = Total 16', 'Not run: this test is rolled back.']);
    expect(traced.trace.filter((t) => t.element === 'Each').map((t) => t.lines[0]!.slice(0, 11))).toEqual(['Item 1 of 2', 'Item 2 of 2', 'After Last ']);
  });

  it('goes round once for each record, also when the steps inside read nothing of it', async () => {
    await p.records.saveMany(p.ctx(), 'Lead', [1, 2, 3].map((n) => ({ values: lead(`Round ${n}`, { City: 'Roundville' }) })));
    await p.use(flow('Rounds', {
      start: { connector: to('Get_All') }, variables: [{ name: 'rounds', dataType: 'Number', isOutput: true, scale: 0, value: lit(0) }],
      recordLookups: [{ name: 'Get_All', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: lit('Roundville') }], storeOutputAutomatically: true, connector: to('Each') }],
      loops: [{ name: 'Each', collectionReference: 'Get_All', nextValueConnector: to('One') }],
      assignments: [{ name: 'One', assignmentItems: [set('rounds', 1, 'Add')], connector: to('Each') }],
    }));
    expect(await p.engine.run(p.ctx(), 'Rounds')).toEqual({ rounds: 3 });
  });

  it('fetches the fields that a formula names without the marks', async () => {
    await p.records.saveMany(p.ctx(), 'Lead', [1, 2].map((n) => ({ values: lead(`Plain ${n}`, { City: 'Plainville' }) })));
    await p.use(flow('Plain_Names', {
      start: { connector: to('Get_All') }, variables: [{ name: 'names', dataType: 'String', isOutput: true, value: lit('') }],
      formulas: [{ name: 'fName', dataType: 'String', expression: '{!names} & Each.Company & " Each.Nothing;"' }],
      recordLookups: [{ name: 'Get_All', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: lit('Plainville') }], sortField: 'Company', sortOrder: 'Asc', storeOutputAutomatically: true, connector: to('Each') }],
      loops: [{ name: 'Each', collectionReference: 'Get_All', nextValueConnector: to('Add') }],
      assignments: [{ name: 'Add', assignmentItems: [set('names', ref('fName'))], connector: to('Each') }],
    }));
    expect(await p.engine.run(p.ctx(), 'Plain_Names')).toEqual({ names: 'Plain 1 Each.Nothing;Plain 2 Each.Nothing;' });
  });

  it('takes the fault path of an action, and Roll Back undoes what the run did', async () => {
    await p.use(flow('Undo', {
      start: { connector: to('Make') }, variables: [{ name: 'why', dataType: 'String', isOutput: true }],
      recordCreates: [{ name: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: lit('Undone') }], connector: to('Tell') }, { name: 'Again', object: 'Account', inputAssignments: [{ field: 'Name', value: lit('Kept') }] }],
      actionCalls: [{ name: 'Tell', actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: lit('fail') }], faultConnector: to('Back') }],
      recordRollbacks: [{ name: 'Back', connector: to('Why') }], assignments: [{ name: 'Why', assignmentItems: [set('why', ref('$Flow.FaultMessage'))], connector: to('Again') }],
    }));
    expect(await p.engine.run(p.ctx(), 'Undo')).toEqual({ why: 'It was refused.' });
    expect((await p.rows('Account', ['Name'])).map((r) => r['Name'])).toEqual(['Kept']);
  });

  it('looks for a match before it creates a record', async () => {
    const upsert = (more: object = {}) => flow('Upsert', {
      start: { connector: to('Put') }, variables: [{ name: 'name', dataType: 'String', isInput: true }, { name: 'city', dataType: 'String', isInput: true }, { name: 'id', dataType: 'String', isOutput: true }],
      recordCreates: [{
        name: 'Put', object: 'Lead', operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultipleMatchingRecords: 'UpdateLatestRecord', filters: [{ field: 'Company', operator: 'EqualTo', value: ref('name') }],
        inputAssignments: Object.entries(lead('', { City: '' })).map(([field, value]) => ({ field, value: field === 'Company' ? ref('name') : field === 'City' ? ref('city') : lit(value ?? '') })), assignRecordIdToReference: 'id', ...more,
      }],
    });
    const put = async (name: string, city: string) => (await p.engine.run(p.ctx(), 'Upsert', { name, city }))['id'];
    const cities = async (name: string) => (await p.rows('Lead', ['City'], { Company: name })).map((r) => r['City']);

    await p.use(upsert());
    const first = await put('Match Co', 'One');
    expect(await put('Match Co', 'Two')).toBe(first);
    expect(await cities('Match Co')).toEqual(['Two']);

    await p.use(upsert({ operationOneMatchingRecord: 'SkipMatchingRecord' }));
    expect(await put('Match Co', 'Three')).toBe(first);
    expect(await cities('Match Co')).toEqual(['Two']);

    at('2026-12-21T18:00:00.000Z');
    const second = (await p.records.create(p.ctx(), 'Lead', lead('Match Co', { City: 'Newer' }))).id;
    expect(await put('Match Co', 'Four')).toBe(second);
    expect(await cities('Match Co')).toEqual(['Four', 'Two']);
    await p.use(upsert({ operationMultipleMatchingRecords: 'SkipAllRecords' }));
    expect(await put('Match Co', 'Five')).toBeNull();
    expect(await cities('Match Co')).toEqual(['Four', 'Two']);
  });

  it('makes one record for two in one save that look for the same match', async () => {
    await p.use(flow('Account_Of_Lead', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', filters: [{ field: 'City', operator: 'EqualTo', value: lit('Batchville') }], connector: to('Put') },
      recordCreates: [{ name: 'Put', object: 'Account', operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultipleMatchingRecords: 'UpdateLatestRecord', filters: [{ field: 'Name', operator: 'EqualTo', value: ref('$Record.Company') }], inputAssignments: [{ field: 'Name', value: ref('$Record.Company') }] }],
    }));
    await p.records.saveMany(p.ctx(), 'Lead', ['Same Co', 'Same Co', 'Other Co'].map((name) => ({ values: lead(name, { City: 'Batchville' }) })));
    expect((await p.rows('Account', ['Name'])).map((r) => r['Name']).filter((n) => String(n).endsWith('Co'))).toEqual(['Other Co', 'Same Co']);
    await p.off('Account_Of_Lead');
  });

  it('never calls an action without what it requires', async () => {
    const tell = (text: string | null) => flow('Tell_Blank', {
      start: { connector: to('Tell') }, variables: [{ name: 'why', dataType: 'String', isOutput: true }, { name: 'text', dataType: 'String', ...(text !== null && { value: lit(text) }) }],
      actionCalls: [{ name: 'Tell', actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: ref('text') }], faultConnector: to('Why') }],
      assignments: [{ name: 'Why', assignmentItems: [set('why', ref('$Flow.FaultMessage'))] }],
    });
    const before = sent.length;
    for (const text of [null, '', '  ']) {
      await p.use(tell(text));
      expect(await p.engine.run(p.ctx(), 'Tell_Blank'), JSON.stringify(text)).toEqual({ why: 'Text is required.' });
    }
    expect((await p.engine.debug(p.ctx(), { name: 'Tell_Blank' })).outputs).toEqual({ why: 'Text is required.' });
    expect(sent).toHaveLength(before);
  });

  it('treats blanks as nothing', async () => {
    const outcome = async (left: FlowValue, operator: Parameters<typeof when>[1], right: string | boolean) => {
      await p.use(flow('Blank', {
        start: { connector: to('Is') }, variables: [{ name: 'v', dataType: 'String', isInput: true }, { name: 'out', dataType: 'Boolean', isOutput: true, value: lit(false) }],
        decisions: [{ name: 'Is', rules: [{ name: 'Yes', conditions: [when('v', operator, right)], connector: to('Set') }] }], assignments: [{ name: 'Set', assignmentItems: [set('out', true)] }],
      }));
      return (await p.engine.run(p.ctx(), 'Blank', { v: left }))['out'];
    };
    expect(await outcome(null, 'IsNull', true)).toBe(true);
    expect(await outcome('', 'IsNull', true)).toBe(false);
    expect(await outcome(null, 'NotEqualTo', '')).toBe(true);
    expect(await outcome('a', 'EqualTo', 'A')).toBe(false);
  });
});

describe('later', () => {
  it('runs a path after the save and a path at a time from a field, moves it, and drops it', async () => {
    const note = (name: string) => ({ name, object: 'Task', inputAssignments: [{ field: 'Subject', value: lit(`${name} {!$Record.Company}`) }] });
    await p.use(flow('Remind', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', connector: to('Now'),
        filters: [{ field: 'Visit_At__c', operator: 'IsNull', value: lit(false) }],
        scheduledPaths: [
          { name: 'Async', pathType: 'AsyncAfterCommit', connector: to('Soon') },
          { name: 'Hour', label: 'An hour before', timeSource: 'RecordField', recordField: 'Visit_At__c', offsetNumber: -1, offsetUnit: 'Hours', connector: to('Before') }] },
      recordCreates: [note('Now'), note('Soon'), note('Before')],
    }));
    const subjects = async () => (await p.rows('Task', ['Subject'])).map((r) => r['Subject']);
    const one = await p.records.create(p.ctx(), 'Lead', lead('Ann', { Visit_At__c: '2026-12-22T15:00:00.000Z' }));
    expect(await subjects()).toEqual(['Now Ann']);
    expect(await due()).toBe(1);
    expect(await subjects()).toEqual(['Now Ann', 'Soon Ann']);
    await p.records.update(p.ctx(), 'Lead', one.id, { Visit_At__c: '2026-12-23T15:00:00.000Z' });
    await due();
    at('2026-12-22T16:00:00.000Z');
    expect(await due()).toBe(0);
    at('2026-12-23T14:00:00.000Z');
    expect(await due()).toBe(1);
    expect((await subjects()).filter((s) => String(s).startsWith('Before'))).toEqual(['Before Ann']);
    await p.records.update(p.ctx(), 'Lead', one.id, { Visit_At__c: '2026-12-29T15:00:00.000Z' });
    await p.records.update(p.ctx(), 'Lead', one.id, { Visit_At__c: null });
    await due();
    at('2026-12-30T14:00:00.000Z');
    expect(await due()).toBe(0);
    await p.off('Remind');
  });

  it('runs a schedule once per time, for every record that matches, and waits', async () => {
    at('2026-12-21T17:00:00.000Z');
    await p.use(
      flow('Nightly', {
        start: { triggerType: 'Scheduled', object: 'Lead', schedule: { frequency: 'Weekdays', startDate: '2026-12-21', startTime: '18:30:00.000Z' }, connector: to('Up'), filters: [{ field: 'City', operator: 'EqualTo', value: lit('Sumville') }] },
        recordUpdates: [{ name: 'Up', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('$Record.Id') }], inputAssignments: [{ field: 'Attempts__c', value: { formulaExpression: '{!$Record.Attempts__c}+1' } }] }],
      }),
      flow('Waits', {
        start: { connector: to('Wait') }, waits: [{ name: 'Wait', waitEvents: [{ name: 'E', offset: 2, offsetUnit: 'Hours', connector: to('Then') }] }],
        recordCreates: [{ name: 'Then', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Waited') }] }],
      }));
    const attempts = async () => (await p.rows('Lead', ['Attempts__c'], { City: 'Sumville' })).map((r) => r['Attempts__c']);
    await p.engine.run(p.ctx(), 'Waits');
    expect(await due()).toBe(0);
    at('2026-12-22T00:31:00.000Z');
    expect(await due()).toBe(2);
    expect(await due()).toBe(0);
    expect(await attempts()).toEqual([1, 1, 1, 1]);
    expect(await p.rows('Task', ['Subject'], { Subject: 'Waited' })).toHaveLength(1);
    at('2026-12-28T17:00:00.000Z');
    expect(await due()).toBe(1);
    expect(await attempts()).toEqual([2, 2, 2, 2]);
  });

  it('remembers that an import or its undo set a path and a wait off, until the last save was another one', async () => {
    at('2026-12-28T18:00:00.000Z');
    const tell = (name: string, next?: string) => ({
      name, actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: lit(`${name} {!$Record.Company}`) }], ...(next && { connector: to(next) }),
    });
    await p.use(flow('Tells_later', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', filters: [{ field: 'City', operator: 'EqualTo', value: lit('Importville') }],
        scheduledPaths: [{ name: 'Async', pathType: 'AsyncAfterCommit', connector: to('Soon') }] },
      actionCalls: [tell('Soon', 'Wait'), tell('Later')],
      waits: [{ name: 'Wait', waitEvents: [{ name: 'E', offset: 1, offsetUnit: 'Hours', connector: to('Later') }] }],
    }));
    const add = async (name: string, within?: 'import' | 'undo') => (await p.records.create({ ...p.ctx(within ? 'import' : 'page'), ...(within && { within }) }, 'Lead', lead(name, { City: 'Importville' }))).id;
    await add('Ann', 'import');
    await add('Ben', 'undo');
    await add('Cat');
    await p.records.update(p.ctx(), 'Lead', await add('Dan', 'import'), { Attempts__c: 1 });
    sentWithin.length = 0;
    await due();
    expect([...sentWithin].sort()).toEqual(['Soon Ann: import', 'Soon Ben: undo', 'Soon Cat: nothing', 'Soon Dan: nothing']);
    sentWithin.length = 0;
    at('2026-12-28T19:00:00.000Z');
    await due();
    expect([...sentWithin].sort()).toEqual(['Later Ann: import', 'Later Ben: undo', 'Later Cat: nothing', 'Later Dan: nothing']);
    await p.off('Tells_later');
  });

  it('sends the follow-up of a person although an import or its undo moves it, and for that person', async () => {
    at('2026-12-28T20:00:00.000Z');
    await p.use(flow('Follows_up', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', filters: [{ field: 'City', operator: 'EqualTo', value: lit('Followville') }],
        scheduledPaths: [{ name: 'In_3_days', timeSource: 'RecordTriggerEvent', offsetNumber: 3, offsetUnit: 'Days', connector: to('Tell') }] },
      actionCalls: [{ name: 'Tell', actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: lit('Follow up {!$Record.Company} for {!$User.Id}') }] }],
    }));
    const by = (id: string, within?: 'import' | 'undo') => ({ ...p.ctx(within ? 'import' : 'page'), user: person(id), ...(within && { within }) });
    const add = async (name: string, within?: 'import') => (await p.records.create(by(MEMBER, within), 'Lead', lead(name, { City: 'Followville' }))).id;
    const ids = [await add('Eve'), await add('Fay'), await add('Gus', 'import')];
    at('2026-12-29T20:00:00.000Z');
    for (const id of ids) await p.records.update(by(OWNER, 'import'), 'Lead', id, { Attempts__c: 1 });
    await p.records.update(by(OWNER, 'undo'), 'Lead', ids[1]!, { Attempts__c: 0 });
    sentWithin.length = 0;
    at('2026-12-31T21:00:00.000Z');
    await due();
    expect(sentWithin).toEqual([]);
    at('2027-01-01T20:00:00.000Z');
    await due();
    expect([...sentWithin].sort()).toEqual([`Follow up Eve for ${MEMBER}: nothing`, `Follow up Fay for ${MEMBER}: nothing`, `Follow up Gus for ${OWNER}: import`]);
    expect((await p.engine.elementsOfPath(p.ctx(), 'Follows_up', 'In_3_days')).map((e) => e.node.name)).toEqual(['Tell']);
    await p.off('Follows_up');
  });
});

it('goes in the preview of an import the way the import will go, where an action does nothing', async () => {
  await p.use(flow('Tell_length', {
    start: { connector: to('Tell') }, variables: [{ name: 'len', dataType: 'Number', isOutput: true, scale: 0 }],
    actionCalls: [{ name: 'Tell', actionName: 'SendNote', actionType: 'apex', inputParameters: [{ name: 'text', value: lit('Hello') }], connector: to('Keep') }],
    assignments: [{ name: 'Keep', assignmentItems: [set('len', ref('Tell.length'))] }],
  }));
  sent.length = 0;
  expect(await p.engine.run({ ...p.ctx('import'), within: 'import', dryRun: true }, 'Tell_length')).toEqual({ len: -1 });
  expect(sent).toEqual([]);
});

describe('what cannot be run at all', () => {
  it('is tried three times, logged and set aside, and holds up nothing else', async () => {
    at('2026-12-29T17:00:00.000Z');
    await p.off('Nightly');
    await p.use(flow('Stuck', {
      start: { connector: to('Wait') }, waits: [{ name: 'Wait', waitEvents: [{ name: 'E', offset: 1, offsetUnit: 'Hours', connector: to('Then') }] }],
      recordCreates: [{ name: 'Then', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Came after') }] }],
    }));
    await p.engine.run(p.ctx(), 'Stuck');
    await p.engine.run(p.ctx(), 'Stuck');
    await p.db.query("UPDATE crm_flow_jobs SET user_id = 'broken', run_at = run_at - interval '1 minute' WHERE id = (SELECT min(id) FROM crm_flow_jobs WHERE flow = 'Stuck')");
    const run = () => p.engine.runDue(p.ctx('job'), { user: async (_ctx, id) => { if (id === 'broken') throw new Error('No such person'); return person(id); } });
    const came = async () => (await p.rows('Task', ['Subject'], { Subject: 'Came after' })).length;

    const state = async () => (await p.db.query<{ failures: number; set_aside: boolean }>("SELECT failures, set_aside FROM crm_flow_jobs WHERE flow = 'Stuck'")).rows;
    at('2026-12-29T18:00:00.000Z');
    expect([await run(), await came(), await state()]).toEqual([1, 1, [{ failures: 1, set_aside: false }]]);
    expect([await run(), await state()]).toEqual([0, [{ failures: 1, set_aside: false }]]);
    at('2026-12-29T18:05:00.000Z');
    await run();
    expect(await p.engine.failures(p.ctx(), { flow: 'Stuck' })).toEqual([]);
    at('2026-12-29T18:10:00.000Z');
    await run();
    await p.engine.idle();
    at('2026-12-30T18:00:00.000Z');
    await run();
    expect([await came(), await state()]).toEqual([1, [{ failures: 3, set_aside: true }]]);
    expect(await p.engine.failures(p.ctx(), { flow: 'Stuck' })).toMatchObject([{ kind: 'path', flowLabel: 'Stuck', message: 'This automation could not be run in 3 tries and was set aside: No such person' }]);
  });

  it('gives a schedule a new chance at its next time', async () => {
    at('2027-01-04T17:00:00.000Z');
    const daily = (name: string, field: string) => flow(name, {
      start: { triggerType: 'Scheduled', object: 'Lead', schedule: { frequency: 'Daily', startDate: '2027-01-04', startTime: '18:30:00.000Z' }, connector: to('Add'), filters: [{ field, operator: 'EqualTo', value: lit('Dailyville') }] },
      recordCreates: [{ name: 'Add', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit(name) }] }],
    });
    await p.records.create(p.ctx(), 'Lead', lead('Daily Co', { City: 'Dailyville' }));
    await p.use(daily('A_Broken', 'Nope__c'), daily('B_Good', 'City'));
    const good = async () => (await p.rows('Task', ['Subject'], { Subject: 'B_Good' })).length;
    const logged = async () => { await p.engine.idle(); return (await p.engine.failures(p.ctx(), { flow: 'A_Broken' })).length; };
    at('2027-01-05T00:35:00.000Z');
    await due();
    expect([await good(), await logged()]).toEqual([1, 0]);
    await due();
    await due();
    expect([await good(), await logged()]).toEqual([1, 1]);
    await due();
    expect(await logged()).toBe(1);
    at('2027-01-06T00:35:00.000Z');
    for (let i = 0; i < 4; i += 1) await due();
    expect([await good(), await logged()]).toEqual([2, 2]);
    await p.off('A_Broken', 'B_Good');
  });
});

describe('what waits for its next step', () => {
  const waiting = (name: string) => flow(name, {
    start: { connector: to('Wait') }, waits: [{ name: 'Wait', waitEvents: [{ name: 'E', offset: 1, offsetUnit: 'Hours', connector: to('Then') }] }],
    recordCreates: [{ name: 'Then', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit(`${name} came after`) }] }],
  });
  const came = async (name: string) => (await p.rows('Task', ['Subject'], { Subject: `${name} came after` })).length;
  const jobs = async (name: string) => (await p.db.query('SELECT 1 FROM crm_flow_jobs WHERE flow = $1', [name])).rows.length;

  it('stops when the person it worked for is gone, and never goes on as the server', async () => {
    at('2027-02-01T17:00:00.000Z');
    await p.use(waiting('Left_Behind'));
    await p.engine.run({ ...p.ctx(), user: person(MEMBER) }, 'Left_Behind');
    expect(await jobs('Left_Behind')).toBe(1);
    at('2027-02-01T18:30:00.000Z');
    const asked: string[] = [];
    expect(await p.engine.runDue(p.ctx('job'), { user: async (_ctx, id) => { asked.push(id); return null; } })).toBe(0);
    await p.engine.idle();
    expect([asked, await came('Left_Behind'), await jobs('Left_Behind')]).toEqual([[MEMBER], 0, 0]);
    expect(await p.engine.failures(p.ctx(), { flow: 'Left_Behind' })).toMatchObject([{ kind: 'path', message: expect.stringContaining('is not here any more') }]);
    await p.off('Left_Behind');
  });

  it('goes on for the person who started it with what holds for their own requests; the server is not asked who it is', async () => {
    at('2027-02-02T17:00:00.000Z');
    await p.use(waiting('Clicked'), flow('Saved', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', filters: [{ field: 'City', operator: 'EqualTo', value: lit('Waitville') }],
        scheduledPaths: [{ name: 'In_1_hour', timeSource: 'RecordTriggerEvent', offsetNumber: 1, offsetUnit: 'Hours', connector: to('Then') }] },
      recordCreates: [{ name: 'Then', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Saved came after') }] }],
    }));
    await p.engine.run({ ...p.ctx(), user: person(MEMBER) }, 'Clicked');
    await p.engine.run(p.ctx('job'), 'Clicked');
    await p.records.create({ ...p.ctx(), user: person(MEMBER) }, 'Lead', lead('Wait Co', { City: 'Waitville' }));
    at('2027-02-02T18:30:00.000Z');
    const [asked, held]: string[][] = [[], []];
    const ran = await p.engine.runDue(p.ctx('job'), {
      user: async (_ctx, id) => { asked.push(id); return person(id); },
      forPerson: async (ctx) => { held.push(ctx.user.id); return ctx; },
    });
    expect([ran, await came('Clicked'), await came('Saved')]).toEqual([3, 2, 1]);
    // Asked for the two that the member set off; held as a person only for the one they started themselves.
    expect([asked, held]).toEqual([[MEMBER, MEMBER], [MEMBER]]);
    await p.off('Clicked', 'Saved');
  });
});

describe('debug and validate', () => {
  const before = flow('Try', {
    start: { object: 'Lead', triggerType: 'RecordBeforeSave', recordTriggerType: 'Update', connector: to('Up'), filters: [{ field: 'City', operator: 'IsChanged', value: lit(true) }] },
    assignments: [{ name: 'Up', assignmentItems: [set('$Record.State', 'was {!$Record__Prior.City}')] }],
  });

  it('rehearses a draft on a real record', async () => {
    const { id } = await p.records.create(p.ctx(), 'Lead', lead('Try Co', { City: 'Ashton' }));
    expect(await p.engine.debug(p.ctx('builder'), { name: 'Try', draft: before, record: { id, values: { City: 'Jasper' } } })).toMatchObject({ status: 'finished', record: { City: 'Jasper', State: 'was Ashton' } });
    expect((await p.engine.debug(p.ctx('builder'), { name: 'Try', draft: before, record: { id } })).status).toBe('notEntered');
    expect((await p.records.get(p.ctx(), 'Lead', id))!.values['City']).toBe('Ashton');
  });

  it('rehearses what happens after a new record is saved, and leaves no record behind', async () => {
    const after = flow('Try_New', {
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: to('Change') },
      recordUpdates: [{ name: 'Change', inputReference: '$Record', inputAssignments: [{ field: 'State', value: lit('Illinois') }] }],
    });
    const tried = (values: RecordValues) => p.engine.debug(p.ctx('builder'), { name: 'Try_New', draft: after, record: { values } });
    expect(await tried(lead('Rehearsed Co'))).toMatchObject({ status: 'finished', changed: [{ object: 'Lead' }] });
    expect((await p.rows('Lead', ['Company'])).map((r) => r['Company'])).not.toContain('Rehearsed Co');
    const refused = await tried({ City: 'Ashton' });
    expect(refused.status).toBe('failed');
    expect(refused.trace[0]!.lines[0]).toMatch(/^This record can't be saved, so the automation runs without it: .*Company: /);
  });

  it('knows the item a filter looks at without a variable for it', async () => {
    const filtered = (field: string) => flow('Filtered', {
      start: { connector: to('Get_All') }, variables: [{ name: 'count', dataType: 'Number', isOutput: true, scale: 0 }],
      recordLookups: [{ name: 'Get_All', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: lit('Filterville') }], storeOutputAutomatically: true, connector: to('Big') }],
      collectionProcessors: [{ name: 'Big', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Get_All', conditionLogic: 'and', conditions: [when(`currentItem_Big.${field}`, 'GreaterThan', 1)], connector: to('End') }],
      assignments: [{ name: 'End', assignmentItems: [set('count', ref('Big'), 'AssignCount')] }],
    });
    expect(await p.engine.validate(p.ctx('builder'), filtered('Deal_Size__c'))).toEqual([]);
    expect((await p.engine.validate(p.ctx('builder'), filtered('Nope__c'))).map((x) => x.message)).toContain('{!currentItem_Big.Nope__c} doesn\'t exist.');
    await p.records.saveMany(p.ctx(), 'Lead', [1, 2, 3].map((n) => ({ values: lead(`Filter ${n}`, { Deal_Size__c: n, City: 'Filterville' }) })));
    await p.use(filtered('Deal_Size__c'));
    expect(await p.engine.run(p.ctx(), 'Filtered')).toEqual({ count: 2 });
  });

  it('asks for the settings an element can\'t do without', async () => {
    const problems = await p.engine.validate(p.ctx('builder'), flow('Empty', {
      start: { connector: to('Get_All') },
      recordLookups: [{ name: 'Get_All', object: 'Lead', getFirstRecordOnly: false, filters: [{ field: 'City', operator: 'EqualTo', value: lit('x') }], storeOutputAutomatically: true, connector: to('None') }],
      collectionProcessors: [
        { name: 'None', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Get_All', conditionLogic: 'and', conditions: [], connector: to('Sorted') },
        { name: 'Sorted', collectionProcessorType: 'SortCollectionProcessor', collectionReference: 'Get_All', sortOptions: [{ sortField: '', sortOrder: 'Asc' }], connector: to('Map') }],
      transforms: [{ name: 'Map', dataType: 'SObject', objectType: 'Lead', isCollection: false, transformValues: [{ transformValueReference: 'Get_All', transformValueActions: [{ transformType: 'Map', outputFieldApiName: '' }] }], connector: to('Set') }],
      assignments: [{ name: 'Set', assignmentItems: [set('', 'x')] }],
    }));
    expect(problems.map((x) => `${x.severity} ${x.at}: ${x.message}`)).toEqual([
      'error Set: Choose a variable for each assignment.',
      'error None: Add at least one condition.',
      'error Sorted: Choose a field to sort by.',
      'error Map: Choose a target field for each mapping.',
    ]);
  });

  it('finds what is wrong', async () => {
    expect(await p.engine.validate(p.ctx('builder'), before)).toEqual([]);
    const problems = await p.engine.validate(p.ctx('builder'), flow('Wrong', {
      start: { object: 'Lead', triggerType: 'RecordBeforeSave', recordTriggerType: 'Update', connector: to('A'), filterLogic: '1 AND 3', filters: [{ field: 'Nope__c', operator: 'EqualTo', value: lit('x') }, { field: 'City', operator: 'EqualTo', value: lit('x') }] },
      formulas: [{ name: 'fBad', dataType: 'Number', expression: '{!missing} + 1' }],
      assignments: [{ name: 'A', assignmentItems: [set('$Record.Company', ref('varNone'))], connector: to('Gone') }],
      recordUpdates: [{ name: 'U', label: 'Update all', object: 'Lead', inputAssignments: [{ field: 'IsConverted', value: lit(true) }] }],
      actionCalls: [{ name: 'S', actionName: 'SendNote', actionType: 'apex' }],
    }));
    expect(problems.map((x) => `${x.severity} ${x.at}: ${x.message}`)).toEqual([
      'error $start: The field Nope__c on Lead doesn\'t exist.',
      'error $start: The condition logic uses condition 3, which doesn\'t exist.',
      'error $start: Condition 2 isn\'t used in the condition logic.',
      'error U: Update Records can\'t be used in an automation that runs before the record is saved. Run it after the record is saved.',
      'error S: Action can\'t be used in an automation that runs before the record is saved. Run it after the record is saved.',
      'error A: The path leads to Gone, which doesn\'t exist.',
      'warning U: Nothing leads to Update all, so it never runs.',
      'warning S: Nothing leads to S, so it never runs.',
      'error fBad: {!missing} doesn\'t exist.',
      'error A: {!varNone} doesn\'t exist.',
      'error fBad: Error: Field missing does not exist. Check spelling.',
      'error U: Without conditions this would change every Lead record. Add a condition.',
      'error U: The field IsConverted on Lead can\'t be changed.',
      'error S: Text is required.',
    ]);
  });
});
