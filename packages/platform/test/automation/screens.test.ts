import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowRunView } from '../../src/automation/index.js';
import { MEMBER, lead, OWNER, person } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
let leadId: string;

/** Asks for a result; a callback needs a time in the future, or a second screen says so. */
const LOG = flow('Log', {
  processType: 'Flow', start: { connector: to('Get_Lead') },
  variables: [{ name: 'recordId', dataType: 'String', isInput: true }, { name: 'varStatus', dataType: 'String', isOutput: true }],
  choices: [
    { name: 'chCall', choiceText: 'Asked to be called back', dataType: 'String', value: lit('visit') },
    { name: 'chReached', choiceText: 'Reached <{!Get_Lead.Company}>', dataType: 'String', value: lit('reached') },
  ],
  dynamicChoiceSets: [
    { name: 'dStatus', dataType: 'Picklist', picklistObject: 'Lead', picklistField: 'Status' },
    { name: 'dUsers', dataType: 'String', object: 'User', displayField: 'Name', valueField: 'Id', sortField: 'Name', sortOrder: 'Asc', filters: [{ field: 'Email', operator: 'IsNull', value: lit(false) }] },
  ],
  formulas: [{ name: 'fBad', dataType: 'Boolean', expression: 'OR(ISBLANK({!When}), {!When} < NOW())' }],
  recordLookups: [{ name: 'Get_Lead', object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, filters: [{ field: 'Id', operator: 'EqualTo', value: ref('recordId') }], connector: to('Ask') }],
  screens: [
    { name: 'Ask', label: 'Log {!Get_Lead.Company}', connector: to('Is_Visit'), fields: [
      { name: 'Hdr', fieldType: 'DisplayText', fieldText: '<b>{!Get_Lead.Company}</b> on {!$Flow.CurrentDate}' },
      { name: 'Result', fieldType: 'RadioButtons', dataType: 'String', fieldText: 'Result', isRequired: true, choiceReferences: ['chCall', 'chReached'] },
      { name: 'When', fieldType: 'InputField', dataType: 'DateTime', fieldText: 'When', visibilityRule: { conditionLogic: 'and', conditions: [when('Result', 'EqualTo', { elementReference: 'chCall' })] } },
      { name: 'Opp', fieldType: 'InputField', dataType: 'Boolean', fieldText: 'Create an opportunity', isRequired: true, defaultValue: lit(true), visibilityRule: { conditions: [when('chReached', 'WasSelected', true)] } },
      { name: 'Email', fieldType: 'InputField', dataType: 'String', fieldText: 'E-mail', defaultValue: ref('Get_Lead.Email'), validationRule: { errorMessage: 'Not an address, {!Get_Lead.Company}.', formulaExpression: 'OR(ISBLANK({!Email}), CONTAINS({!Email}, "@"))' } },
      { name: 'Status', fieldType: 'DropdownBox', dataType: 'String', fieldText: 'Status', choiceReferences: ['dStatus'], defaultValue: ref('Get_Lead.Status') },
      { name: 'Owner', fieldType: 'DropdownBox', dataType: 'String', fieldText: 'Owner', choiceReferences: ['dUsers'] },
    ] },
    { name: 'Fix', connector: to('Ask'), fields: [{ name: 'Fix_Text', fieldType: 'DisplayText', fieldText: 'Pick a time in the future.' }] },
    { name: 'Done', allowBack: false, fields: [{ name: 'Done_Text', fieldType: 'DisplayText', fieldText: 'Saved. {!varStatus}' }] },
  ],
  decisions: [{ name: 'Is_Visit', defaultConnector: to('Keep'), rules: [{ name: 'Bad', conditionLogic: '1 AND 2', conditions: [when('Result', 'EqualTo', 'visit'), when('fBad', 'EqualTo', true)], connector: to('Fix') }] }],
  assignments: [{ name: 'Keep', assignmentItems: [set('varStatus', 'Contacted {!Opp}')], connector: to('Save') }],
  recordUpdates: [{ name: 'Save', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('recordId') }], connector: to('Done'), inputAssignments: [
    { field: 'Status', value: lit('Contacted') }, { field: 'Email', value: ref('Email') }, { field: 'Visit_At__c', value: ref('When') }] }],
});

beforeAll(async () => {
  p = await automation();
  await p.use(LOG);
  leadId = (await p.records.create(p.ctx(), 'Lead', lead('Tom & <Co>', { Email: 'tom@example.com' }))).id;
});
afterAll(() => p.db.close());

const begin = () => p.engine.screens.start(p.ctx(), 'Log', { recordId: leadId });
const names = (v: FlowRunView) => (v.screen!['fields'] as { name: string }[]).map((f) => f.name);

describe('a screen', () => {
  it('fills in texts, defaults and choices, and leaves out hidden components', async () => {
    const v = await begin();
    expect(v).toMatchObject({ finished: false, canGoBack: false, isLast: false, step: 1, values: { Result: null, Email: 'tom@example.com', Status: 'New' }, screen: { name: 'Ask', label: 'Log Tom & <Co>' } });
    expect(names(v)).toEqual(['Hdr', 'Result', 'Email', 'Status', 'Owner']);
    expect((v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText).toBe('<b>Tom &amp; &lt;Co&gt;</b> on 12/21/2026');
    expect(v.choices['Result']).toEqual([{ value: 'visit', label: 'Asked to be called back' }, { value: 'reached', label: 'Reached <Tom & <Co>>' }]);
    expect(v.choices['Status']!.map((c) => c.value)).toEqual(['New', 'Contacted', 'Visit planned', 'Won', 'STOP']);
    expect(v.choices['Owner']).toEqual([{ value: MEMBER, label: 'Carl Member' }, { value: OWNER, label: 'Olive Owner' }]);
  });

  it('shows and hides components for answers that are not final', async () => {
    const v = await begin();
    const reached = await p.engine.screens.refresh(p.ctx(), v.runId, { step: v.step, values: { Result: 'reached' } });
    expect(names(reached)).toContain('Opp');
    expect(reached).toMatchObject({ step: v.step, values: { Opp: true } });
    expect(names(await p.engine.screens.refresh(p.ctx(), v.runId, { values: { Result: 'visit' } }))).toEqual(['Hdr', 'Result', 'When', 'Email', 'Status', 'Owner']);
  });

  it('checks the answers on the server', async () => {
    const v = await begin();
    const wrong = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Email: 'nope', Status: 'Not a status' } });
    expect(wrong.errors.map((e) => [e.field, e.message])).toEqual([['Status', 'Select a valid choice.'], ['Result', 'Complete this field.'], ['Email', 'Not an address, Tom & <Co>.']]);
    expect(wrong.values['Email']).toBe('nope');
    expect((await p.engine.screens.next(p.ctx(), v.runId, { step: wrong.step, values: { Result: 'visit', When: 'soon', Email: '' } })).errors).toMatchObject([{ field: 'When', message: 'Enter a valid value.' }]);
  });
});

describe('a Lookup component', () => {
  const inputs = (more: Readonly<Record<string, ReturnType<typeof lit> | ReturnType<typeof ref>>>) => Object.entries(more).map(([name, value]) => ({ name, value }));
  const lookup = (objectApiName: string, fieldApiName: string, more: Parameters<typeof inputs>[0] = {}) => ({
    name: 'Find', fieldType: 'ComponentInstance', extensionName: 'flowruntime:lookup', storeOutputAutomatically: true, inputParameters: inputs({ label: lit('Lead'), objectApiName: lit(objectApiName), fieldApiName: lit(fieldApiName), ...more }),
  });
  const FIND = flow('Find_Lead', {
    processType: 'Flow', start: { connector: to('Ask') },
    variables: [{ name: 'recordId', dataType: 'String', isInput: true }, { name: 'varId', dataType: 'String', isOutput: true }],
    screens: [
      { name: 'Ask', connector: to('Get_It'), fields: [
        lookup('Opportunity', 'Lead__c', { recordId: ref('recordId'), required: lit(true) }),
        { name: 'Sure', fieldType: 'InputField', dataType: 'Boolean', fieldText: 'Sure', visibilityRule: { conditionLogic: 'and', conditions: [when('Find.recordId', 'IsNull', false)] } },
      ] },
      { name: 'Done', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: '{!Find.recordName}: {!Get_It.Status}' }] },
    ],
    recordLookups: [{ name: 'Get_It', object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, filters: [{ field: 'Id', operator: 'EqualTo', value: ref('Find.recordId') }], connector: to('Keep') }],
    assignments: [{ name: 'Keep', assignmentItems: [set('varId', ref('Find.recordId'))], connector: to('Done') }],
  });
  const open = (recordId: string | null) => p.engine.screens.start(p.ctx(), 'Find_Lead', { recordId });
  const next = (v: FlowRunView, values: object) => p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Find: values } as never });
  beforeAll(() => p.use(FIND));

  it('starts with the record it is given and gives back its id and its name', async () => {
    expect((await p.engine.validate(p.ctx(), FIND)).filter((x) => x.severity === 'error')).toEqual([]);
    const v = await open(leadId);
    const recordName = (await p.records.get(p.ctx(), 'Lead', leadId, ['Name']))!.values['Name'];
    expect(v.values['Find']).toMatchObject({ recordId: leadId, recordName, objectApiName: 'Opportunity', fieldApiName: 'Lead__c' });
    expect(names(v)).toEqual(['Find', 'Sure']);
    const other = await p.records.create(p.ctx(), 'Lead', { FirstName: 'Paula', LastName: 'Tester', Company: 'Example Tool Co' });
    const done = await next(v, { recordId: other.id, recordName: 'A name the browser made up' });
    expect((done.screen!['fields'] as { fieldText: string }[])[0]!.fieldText).toBe('Paula Tester: New');
    expect(await p.engine.screens.next(p.ctx(), v.runId, { step: done.step })).toMatchObject({ finished: true, outputs: { varId: other.id } });
  });

  it('asks for a record when it is required, and what depends on it stays hidden', async () => {
    const v = await open(null);
    expect(names(v)).toEqual(['Find']);
    expect((await next(v, { recordId: null })).errors).toMatchObject([{ field: 'Find', message: 'Complete this field.' }]);
  });

  it('refuses an id that is not a record of the field\'s object', async () => {
    const account = await p.records.create(p.ctx(), 'Account', { Name: 'Example Tool Co' });
    for (const recordId of [account.id, `${leadId.slice(0, 12)}ZZZ`, 'x\' OR 1=1', 7]) {
      const refused = await next(await open(null), { recordId });
      expect(refused.errors[0], String(recordId)).toMatchObject({ field: 'Find' });
      expect(refused.values['Find']).toMatchObject({ recordId: null });
    }
  });

  it('is checked before the automation is activated', async () => {
    const wrong = async (...at: Parameters<typeof lookup>) => (await p.engine.validate(p.ctx(), flow('Wrong', { processType: 'Flow', start: { connector: to('Ask') }, screens: [{ name: 'Ask', fields: [lookup(...at)] }] }))).filter((x) => x.severity === 'error').map((x) => x.message);
    expect(await wrong('', '')).toEqual(['Find: choose an object.']);
    expect(await wrong('Opportunity', '')).toEqual(['Find: choose a field.']);
    expect(await wrong('Nothing', 'Lead__c')).toEqual(['Find: the object Nothing doesn\'t exist.']);
    expect(await wrong('Opportunity', 'Name')).toEqual(['Find: Name is not a lookup field of Opportunity.']);
  });
});

describe('the option checkAnswers', () => {
  it('shows its error at the component, and nothing goes on', async () => {
    const asked: unknown[] = [];
    const own = await automation({
      checkAnswers(name, values) {
        asked.push([name, values]);
        return values['Email'] === 'no@example.com' ? [{ field: 'Email', code: 'NO', message: 'Not this one.' }] : [];
      },
    });
    try {
      await own.use(LOG);
      const { id } = await own.records.create(own.ctx(), 'Lead', lead('Asked Co'));
      const v = await own.engine.screens.start(own.ctx(), 'Log', { recordId: id });
      const refused = await own.engine.screens.next(own.ctx(), v.runId, { step: v.step, values: { Result: 'reached', Email: 'no@example.com' } });
      expect(refused).toMatchObject({ errors: [{ field: 'Email', message: 'Not this one.' }], screen: { name: 'Ask' }, values: { Email: 'no@example.com' }, failure: null });
      expect(asked).toEqual([['Log', { Result: 'reached', Opp: true, Email: 'no@example.com', Status: 'New', Owner: null }]]);
      expect((await own.engine.screens.next(own.ctx(), v.runId, { step: refused.step, values: { Email: 'yes@example.com' } })).screen!['name']).toBe('Done');
    } finally {
      await own.db.close();
    }
  });
});

describe('the options afterAnswers and onScreen', () => {
  it('get what was answered, and what is about to be shown, in the transaction of the click', async () => {
    const [told, shown]: [unknown[], unknown[]] = [[], []];
    let fails = true;
    const own = await automation({
      async onScreen(_ctx, flows, recordId, drawn) {
        shown.push([flows, recordId, drawn.screen['name']]);
        return { ...drawn, screen: { ...drawn.screen, label: 'Looked at' } };
      },
      async afterAnswers(_ctx, recordId, values) {
        told.push([recordId, values['Result']]);
        if (fails) throw new Error('Not now.');
      },
    });
    try {
      // It forgets its record after the first screen; the options still get the one it was started on.
      await own.use(flow('Log', { ...LOG.body, assignments: [{ name: 'Keep', assignmentItems: [set('recordId', '')], connector: to('Save') }] }));
      const { id } = await own.records.create(own.ctx(), 'Lead', lead('Told Co'));
      const v = await own.engine.screens.start(own.ctx(), 'Log', { recordId: id });
      const click = () => own.engine.screens.next(own.ctx(), v.runId, { step: v.step, values: { Result: 'reached', Email: 'yes@example.com' } });
      await expect(click()).rejects.toThrow('Not now.');
      fails = false;
      expect((await click()).screen).toMatchObject({ name: 'Done', label: 'Looked at' });
      expect(told).toEqual([[id, 'reached'], [id, 'reached']]);
      expect(shown).toEqual([[['Log'], id, v.screen!['name']], [['Log'], id, 'Done']]);
    } finally {
      await own.db.close();
    }
  });
});

describe('a run', () => {
  it('goes back with its answers kept, saves once and gives its outputs', async () => {
    let v = await begin();
    v = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Result: 'visit', When: '2026-12-20T15:00:00.000Z', Email: 'new@example.com' } });
    expect(v.screen!['name']).toBe('Fix');
    expect(v.canGoBack).toBe(true);
    v = await p.engine.screens.previous(p.ctx(), v.runId, { step: v.step });
    expect(v).toMatchObject({ canGoBack: false, values: { Result: 'visit', When: '2026-12-20T15:00:00.000Z', Email: 'new@example.com' } });
    const step = v.step;
    const answers = { step, values: { ...v.values, When: '2026-12-22T15:00:00.000Z' } } as never;
    v = await p.engine.screens.next(p.ctx(), v.runId, answers);
    expect(v).toMatchObject({ isLast: true, canGoBack: false, result: { changed: [{ object: 'Lead', id: leadId }] } });
    expect((v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText).toBe('Saved. Contacted ');
    // The same click again shows the same screen and saves nothing.
    expect((await p.engine.screens.next(p.ctx(), v.runId, answers)).step).toBe(v.step);
    v = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step });
    expect(v).toMatchObject({ finished: true, screen: null, outputs: { varStatus: 'Contacted ' } });
    await expect(p.engine.screens.next(p.ctx(), v.runId, {})).rejects.toThrow('has ended');
    expect((await p.records.get(p.ctx(), 'Lead', leadId))!.values).toMatchObject({ Status: 'Contacted', Email: 'new@example.com', Visit_At__c: '2026-12-22T15:00:00.000Z' });
  });

  it('clears what is hidden when it is sent', async () => {
    let v = await begin();
    v = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Result: 'reached', Opp: false, When: '2026-12-29T15:00:00.000Z', Email: '' } });
    expect((v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText).toBe('Saved. Contacted false');
    expect((await p.records.get(p.ctx(), 'Lead', leadId))!.values).toMatchObject({ Visit_At__c: null, Email: null });
  });

  it('belongs to one person, and one of two clicks at once counts', async () => {
    const v = await begin();
    await expect(p.engine.screens.next(p.ctx('page', person(MEMBER, 'member')), v.runId, {})).rejects.toThrow('has ended');
    const answers = { step: v.step, values: { Result: 'reached' } };
    const both = await Promise.all([p.engine.screens.next(p.ctx(), v.runId, answers), p.engine.screens.next(p.ctx(), v.runId, answers)]);
    expect(both.map((b) => b.screen!['name'])).toEqual(['Done', 'Done']);
  });

  it('stays where it was when a save is refused without a fault path', async () => {
    await p.use(flow('Log', { ...LOG.body, recordUpdates: [{ ...LOG.body.recordUpdates![0]!, inputAssignments: [{ field: 'Status', value: lit('Visit planned') }, { field: 'Visit_At__c', value: ref('When') }] }] }));
    const v = await begin();
    const failed = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Result: 'reached' } });
    expect(failed.failure).toContain('Pick a date and time for the visit.');
    expect(failed.errors[0]!.message).toMatch(/^This automation stopped because of an error: This error occurred when the automation tried to update records/);
    expect((await p.engine.screens.refresh(p.ctx(), v.runId, {})).screen!['name']).toBe('Ask');
    await p.engine.idle();
    expect(await p.engine.failures(p.ctx(), { flow: 'Log' })).toMatchObject([{ element: 'Save', kind: 'screen' }]);
    await p.use(LOG);
  });

  it('leaves nothing behind when a rehearsal fails', async () => {
    await p.use(flow('Log', { ...LOG.body, recordUpdates: [{ ...LOG.body.recordUpdates![0]!, inputAssignments: [{ field: 'Status', value: lit('Visit planned') }, { field: 'Visit_At__c', value: ref('When') }] }] }));
    const failures = async () => { await p.engine.idle(); return (await p.engine.failures(p.ctx(), { flow: 'Log' })).length; };
    const before = await failures();
    const v = await p.engine.screens.start(p.ctx(), 'Log', { recordId: leadId, debug: { rollback: true } });
    const failed = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Result: 'reached' } });
    expect(failed.failure).toContain('Pick a date and time for the visit.');
    expect(await failures()).toBe(before);
    await p.use(LOG);
  });

  it('changes nothing in a rehearsal, and tells each step', async () => {
    let v = await p.engine.screens.start(p.ctx(), 'Log', { recordId: leadId, debug: { rollback: true, runAs: person(MEMBER, 'member') } });
    v = await p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: { Result: 'reached', Email: 'trial@example.com' } });
    expect(v.screen!['name']).toBe('Done');
    expect(v.trace!.map((t) => [t['kind'], t['element']])).toEqual([
      ['Get Records', 'Get_Lead'], ['Result', 'Get_Lead'], ['Screen', 'Ask'], ['Screen', 'Ask'], ['Decision', 'Is_Visit'], ['Assignment', 'Keep'], ['Update Records', 'Save'], ['Screen', 'Done']]);
    expect((await p.records.get(p.ctx(), 'Lead', leadId))!.values['Email']).toBeNull();
  });
});
