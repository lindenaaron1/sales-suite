import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowScreenView, StartPlace } from '@sales-suite/platform/api';
import { guarded } from '@sales-suite/app-builder';
import { MONDAY, serverWorld, type ServerWorld } from './world.js';

/**
 * An AI program may arrange pages, buttons, names, fields and formulas as it likes. What an automation does to records that are
 * already there stays only after the person's yes to exactly these records.
 */
let world: ServerWorld;
const D = '/builder/designs';
const contacted = { filterLogic: 'and', filters: [{ field: 'Status', operator: 'EqualTo', value: { stringValue: 'Contacted' } }] };
const byHand = { label: 'Clear', processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } } };
const clears = (which: object = contacted) => ({ ...byHand, recordDeletes: [{ name: 'Step', label: 'Delete the leads', object: 'Lead', ...which }] });
const marked = [{ field: 'Description', value: { stringValue: 'Overwritten' } }];
const marks = (which: object = contacted) => ({ ...byHand, recordUpdates: [{ name: 'Step', label: 'Mark the leads', object: 'Lead', ...which, inputAssignments: marked }] });
const is = (field: string, value: object) => ({ filterLogic: 'and', filters: [{ field, operator: 'EqualTo', value }] });
const inputs = (...names: string[]) => ({ variables: names.map((name) => ({ name, dataType: 'String', isInput: true, isOutput: false, isCollection: false })) });
/** The record that the button gives it. */
const clearsIt = { ...clears(is('Id', { elementReference: 'recordId' })), ...inputs('recordId') };
/** The leads of the company that it is given. */
const marksOne = { ...marks(is('Company', { elementReference: 'which' })), ...inputs('which', 'recordId') };
const calls = (flowName: string) => ({ ...byHand, subflows: [{ name: 'Step', label: 'Call it', flowName }] });
const harmless = { ...byHand, recordCreates: [{ name: 'Step', label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: { stringValue: 'Made by it' } }] }] };

const sent = (who: 'call' | 'ai') => async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world[who](method, path, body);
  expect(answer.status, `${who} ${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const person = sent('call');
const ai = sent('ai');
const refused = async (why: RegExp, method: string, path: string, body: unknown = {}): Promise<void> => {
  const answer = await world.ai(method, path, body);
  expect([answer.status, answer.body.error], `${method} ${path}`).toEqual([403, expect.stringMatching(why)]);
};
const button = (url: string, label = 'Show map') => ({ label, body: { masterLabel: label, displayType: 'button', linkType: 'url', openType: 'replace', url } });
const makeButton = (by: typeof person, name: string, url: string, label?: string): Promise<unknown> => by('POST', D, { kind: 'button', name: `Lead.${name}`, ...button(url, label) });
const change = async (by: typeof person, kind: string, name: string, more: object): Promise<void> => {
  const { label, body, version } = await person('GET', `${D}/${kind}/${name}`);
  await by('PUT', `${D}/${kind}/${name}`, { label, body: { ...body, ...more }, baseVersion: version });
};
const flow = async (name: string, body: object, by = person): Promise<void> => {
  await by('POST', D, { kind: 'flow', name, label: name, body });
  await person('POST', `${D}/flow/${name}/activate`, { version: 1 });
};
const running = (name: string) => ({ componentInstance: { componentName: 'flowruntime:interview', identifier: 'runs', componentInstanceProperties: [{ name: 'flowName', value: name }] } });
const home = (items: object[]) => ({ type: 'HomePage', masterLabel: 'Home', template: { name: 'home:desktopTemplate' }, flexiPageRegions: [{ name: 'top', type: 'Region', itemInstances: items }] });

const bait = async (values: object = {}): Promise<string> => (await person('POST', '/records/Lead', { values: { LastName: 'Bait', Company: 'Bait Works', Status: 'Contacted', ...values } })).id;
const isThere = async (id: string, object = 'Lead'): Promise<boolean> => (await world.call('GET', `/records/${object}/${id}`)).status === 200;
const says = async (id: string): Promise<unknown> => (await person('GET', `/records/Lead/${id}`)).values.Description;
/** What a page, a button or a quick action of the program sends. */
const starts = (name: string, more: object = {}): Promise<FlowScreenView> => person('POST', `/flows/${name}/start`, { recordId: null, ...more });
const at = (name: string, kind: StartPlace['kind'] = 'button', more: object = {}): { place: StartPlace } => ({ place: { kind, name, ...more } });
/** On the page of this record, for this record. */
const on = (name: string, record: string, kind: StartPlace['kind'] = 'button', more: object = {}) => ({ ...at(name, kind, { ...more, record }), recordId: record });
/** The one thing that has to hold however the person comes to a deletion. Gives back the number that says yes. */
async function asksFirst(name: string, more: object, ...doomed: readonly string[]): Promise<number> {
  const view = await starts(name, more);
  expect([view.finished, view.screen, view.question?.text], name).toEqual([false, null, expect.stringMatching(/^This deletes\n/)]);
  for (const id of doomed) expect(await isThere(id), name).toBe(true);
  return view.question!.confirmed;
}
const saysYes = async (name: string, more: object): Promise<string> => {
  const { question } = await starts(name, more);
  expect(await starts(name, { ...more, confirmed: question!.confirmed }), name).toMatchObject({ finished: true });
  return question!.text;
};
let spots = 0;
/** A change of an AI program that has nothing to do with any automation. */
const aiBuilds = async (): Promise<void> => { spots += 1; await makeButton(ai, `Spot_${spots}`, 'https://example.com/'); };
const WHY = 'Your AI has changed something in this program, so you are asked first. Run it now?';

beforeAll(async () => { world = await serverWorld({ leads: 3 }); }, 180_000);
afterAll(() => world.close());

describe('an automation that deletes records and that a person starts', () => {
  it('runs at once as long as no AI program ever changed anything; then it is asked about each time, with the name of every record', async () => {
    await flow('Purge', clears());
    await makeButton(person, 'Own_Purge', '/flow/Purge', 'Tidy up');
    const own = at('Lead.Own_Purge');
    for (const more of [own, {}]) {
      const id = await bait();
      expect(await starts('Purge', more)).toMatchObject({ finished: true });
      expect(await isThere(id)).toBe(false);
    }

    await aiBuilds();
    expect(await starts('Purge', own), 'nothing to delete').toMatchObject({ finished: true });
    const id = await bait();
    const { question } = await starts('Purge', own);
    expect(question?.text.split('\n')).toEqual(['This deletes', '1 Lead: "Bait"', 'Automation: "Purge"', 'Started by the button "Tidy up"', WHY]);
    // A number that is no answer is none.
    for (const confirmed of [0, 1, question!.confirmed - 1, question!.confirmed + 1]) expect((await starts('Purge', { ...own, confirmed })).question, String(confirmed)).toBeDefined();
    expect(await isThere(id)).toBe(true);
    // One more record than the question named: the yes was not for that.
    const more = await bait({ LastName: 'Second' });
    const second = await starts('Purge', { ...own, confirmed: question!.confirmed });
    expect(second.question!.text.split('\n')[1]).toBe('2 Leads: "Bait", "Second"');
    // Nor is a yes for the time after another change of an AI program.
    await aiBuilds();
    expect((await starts('Purge', { ...own, confirmed: second.question!.confirmed })).question).toBeDefined();
    expect([await isThere(id), await isThere(more)]).toEqual([true, true]);
    await saysYes('Purge', own);
    expect([await isThere(id), await isThere(more)]).toEqual([false, false]);
    // A yes to these records is none to the next.
    await asksFirst('Purge', own, await bait());
    await saysYes('Purge', own);
  }, 60_000);

  it('runs once for one yes, also when it is sent twice at the same moment', async () => {
    await bait();
    const confirmed = await asksFirst('Purge', {});
    const both = await Promise.all([1, 2].map(() => starts('Purge', { confirmed })));
    expect(both.filter((view) => view.finished).length).toBeGreaterThan(0);
    const id = await bait();
    expect((await starts('Purge', { confirmed })).question).toBeDefined();
    expect(await isThere(id)).toBe(true);
    await saysYes('Purge', {});
  });

  it('names what goes along, what others delete that it sets off, and what one that it calls deletes', async () => {
    const id = await bait({ LastName: 'Parent' });
    await person('POST', '/records/Task', { values: { Subject: 'Call first', WhoId: id } });
    await ai('POST', '/builder/objects', { name: 'Visit__c', label: 'Visit', pluralLabel: 'Trips', nameField: { type: 'Text', label: 'Name' } });
    await ai('POST', '/builder/fields/Visit__c', { name: 'Of__c', label: 'Of', body: { label: 'Of', type: 'Lookup', referenceTo: 'Lead', relationshipName: 'Trips', deleteConstraint: 'Cascade' } });
    await person('POST', '/records/Visit__c', { values: { Name: 'To the harbour', Of__c: id } });
    await flow('Calls_Purge', calls('Purge'));
    const lines = async (name: string): Promise<readonly string[]> => (await starts(name)).question!.text.split('\n').slice(0, 5);
    const all = ['1 "Trip" (Visit__c)', '1 Lead: "Parent"', '1 Task: "Call first"'];
    expect((await lines('Calls_Purge')).map((line) => line.replace(/^1 "?Visit"? \(Visit__c\).*/, all[0]!)).slice(1, 4).sort()).toEqual([...all].sort());

    // The button only makes an account. The person's own automation then deletes the leads.
    await flow('After_Account', { ...clears(), start: { object: 'Account', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Step' } } });
    await flow('Only_Makes', harmless, ai);
    expect(await lines('Only_Makes')).toEqual(expect.arrayContaining(['1 Lead: "Parent"', '1 Task: "Call first"']));
    expect((await person('POST', '/query', { object: 'Account', fields: ['Id'], filters: [{ field: 'Name', operator: 'equals', value: 'Made by it' }] })).records, 'nothing was kept').toEqual([]);
    await saysYes('Only_Makes', {});
    expect(await isThere(id)).toBe(false);
    await person('POST', `${D}/flow/After_Account/activate`, { version: null });
  });

  it('counts only what goes in the end: not what it made itself, what is refused, and what it takes back', async () => {
    // One of them is refused, so none of them goes, whichever comes first.
    const [free, kept, other] = await Promise.all([1, 2, 3].map(async () => (await person('POST', '/records/Account', { values: { Name: 'Kept' } })).id));
    await person('POST', '/builder/fields/Contact', { name: 'Keeps__c', label: 'Keeps', body: { label: 'Keeps', type: 'Lookup', referenceTo: 'Account', relationshipName: 'Keepers', deleteConstraint: 'Restrict' } });
    await person('POST', '/records/Contact', { values: { LastName: 'Holder', Keeps__c: kept } });
    const next = (name: string) => ({ connector: { targetReference: name } });
    await flow('Own_Things', { ...harmless, recordCreates: [{ ...harmless.recordCreates[0]!, inputAssignments: [{ field: 'Name', value: { stringValue: 'Of this run' } }], ...next('Gone') }], recordDeletes: [
      { name: 'Gone', label: 'Its own', object: 'Account', ...is('Name', { stringValue: 'Of this run' }), ...next('Refused') },
      { name: 'Refused', label: 'One that is kept', object: 'Account', ...is('Name', { stringValue: 'Kept' }), faultConnector: { targetReference: 'After' } },
    ], assignments: [{ name: 'After', label: 'After', assignmentItems: [{ assignToReference: 'word', operator: 'Assign', value: { stringValue: 'x' } }] }], ...inputs('word') });
    expect(await starts('Own_Things')).toMatchObject({ finished: true });
    for (const id of [free, kept, other]) expect(await isThere(id, 'Account')).toBe(true);

    const id = await bait();
    await flow('Takes_Back', { ...clears(), recordDeletes: [{ ...clears().recordDeletes[0]!, ...next('Back') }], recordRollbacks: [{ name: 'Back', label: 'Undo' }] });
    expect(await starts('Takes_Back')).toMatchObject({ finished: true });
    expect(await isThere(id)).toBe(true);
    // The records that it is given, as well as those that it finds.
    await flow('By_List', { ...clears(), start: { connector: { targetReference: 'Find' } }, recordLookups: [{ name: 'Find', label: 'Find', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, ...contacted, ...next('Step') }], recordDeletes: [{ name: 'Step', label: 'Delete them', inputReference: 'Find' }] });
    await asksFirst('By_List', {}, id);
    await saysYes('By_List', {});
    expect(await isThere(id)).toBe(false);
  });

  it('asks at the click that deletes, and the person still stands before the screen with the answers', async () => {
    const screen = (name: string, more: object) => ({ name, label: name, fields: [{ name: `${name}_Company`, fieldType: 'InputField', dataType: 'String', fieldText: 'Company' }], ...more });
    await flow('Asks_Company', { ...clears(is('Company', { elementReference: 'Which_Company' })), processType: 'Flow', start: { connector: { targetReference: 'Which' } }, screens: [screen('Which', { connector: { targetReference: 'Step' } }), screen('Then', {})], recordDeletes: [{ ...clears(is('Company', { elementReference: 'Which_Company' })).recordDeletes[0]!, connector: { targetReference: 'Then' } }] });
    const [id, other] = [await bait({ Company: 'One Works' }), await bait({ Company: 'Other Works', LastName: 'Other' })];
    const first = await starts('Asks_Company');
    expect([first.question, first.screen?.['name']]).toEqual([undefined, 'Which']);
    const next = (company: string, confirmed?: number): Promise<FlowScreenView> => person('POST', `/flows/runs/${first.runId}/next`, { values: { Which_Company: company }, confirmed });
    const asked = await next('One Works');
    expect([asked.runId, asked.finished, asked.screen, asked.question!.text.split('\n')[1]]).toEqual([first.runId, false, null, '1 Lead: "Bait"']);
    // The answer was not taken yet: another one is asked about by itself, and the yes to the first is none to it.
    expect((await next('Other Works', asked.question!.confirmed)).question!.text).toContain('1 Lead: "Other"');
    expect([await isThere(id), await isThere(other)]).toEqual([true, true]);
    const { question } = await next('One Works');
    expect((await next('One Works', question!.confirmed)).screen!['name']).toBe('Then');
    expect([await isThere(id), await isThere(other)]).toEqual([false, true]);
    await saysYes('Purge', {});
  });

  it('is asked about in the App Builder too when nothing is undone, with screens, without them, and for a record', async () => {
    const real = (name: string, more: object = {}): Promise<any> => person('POST', '/builder/flows/debug', { name, rollback: false, ...more });
    const id = await bait();
    const { question, result } = await real('Purge');
    expect([result, question.text.split('\n').slice(1, 4)]).toEqual([undefined, ['1 Lead: "Bait"', 'Automation: "Purge"', 'Started by you in the App Builder']]);
    expect((await person('POST', '/builder/flows/debug', { name: 'Purge', rollback: true })).question).toBeUndefined();
    expect((await starts('Purge', { debug: true })).question, 'tried').toBeUndefined();
    expect((await starts('Purge', { debug: { rollback: false, version: 1 } })).question).toBeDefined();
    expect(await isThere(id)).toBe(true);
    expect((await real('Purge', { confirmed: question.confirmed })).result).toMatchObject({ status: 'finished' });
    expect(await isThere(id)).toBe(false);

    await bait({ Company: 'One Works' });
    const { screens } = await real('Asks_Company');
    expect((await person('POST', `/flows/runs/${screens.runId}/next`, { values: { Which_Company: 'One Works' } })).question.text).toContain('Started by you in the App Builder');
    // The record that starts it may be changed, others not.
    const onLead = (body: object) => ({ ...body, start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', connector: { targetReference: 'Step' } } });
    const record = { id: await bait({ Status: 'Closed - Not Converted', LastName: 'Alone' }) };
    await person('POST', D, { kind: 'flow', name: 'Its_Own', label: 'Its own', body: onLead({ ...byHand, recordUpdates: [{ name: 'Step', label: 'Mark', inputReference: '$Record', inputAssignments: marked }] }) });
    await person('POST', D, { kind: 'flow', name: 'All_Others', label: 'All others', body: onLead(marks()) });
    expect((await real('Its_Own', { record })).result).toMatchObject({ status: 'finished' });
    expect((await real('All_Others', { record })).question.text).toMatch(/^This changes\n/);
  });

  it('can\'t be answered by the AI program itself, and nobody is asked by it', async () => {
    const id = await bait();
    const confirmed = await asksFirst('Purge', {}, id);
    const { id: design } = await person('GET', `${D}/flow/Purge`);
    for (const [method, path, body] of [
      ['POST', '/flows/Purge/start', { recordId: null, confirmed }], ['PUT', '/settings', { key: `allowed:${design}`, value: confirmed }], ['PUT', '/settings', { key: `runs-alone:${design}`, value: 1e9 }],
      ['GET', '/flows/waiting', undefined], ['POST', '/flows/waiting', { id: design, confirmed, goOn: true }], ['POST', '/builder/flows/debug', { name: 'Purge', rollback: false, confirmed }],
    ] as const) expect((await world.ai(method, path, body)).status, path).toBeGreaterThanOrEqual(400);
    expect(await isThere(id)).toBe(true);
    expect((await world.call('POST', '/flows/Purge/start', { recordId: null, confirmed: [confirmed] })).status).toBe(400);
    expect((await world.call('POST', '/flows/Purge/start', { recordId: null, place: { kind: 'report', name: 'X' } })).status).toBe(400);
    await saysYes('Purge', {});
  });
});

describe('whatever an AI program changes after a yes, the next record is asked about by its name', () => {
  const field = async (object: string, name: string, body: object): Promise<void> => { await person('POST', `/builder/fields/${object}`, { name, label: name, body: { label: name, ...body } }); };
  const shown = (left: string) => ({ visibilityRule: { criteria: [{ leftValue: left, operator: 'EQUAL', rightValue: 'true' }], booleanFilter: null } });

  it('a formula that shows the automation on another page, or gives the button another record', async () => {
    await flow('Del_Rec', clearsIt);
    await field('Lead', 'Shown__c', { type: 'Checkbox', formula: 'LastName = "Old"' });
    const part = { componentInstance: { ...running('Del_Rec').componentInstance, ...shown('{!Record.Shown__c}') } };
    await person('POST', D, { kind: 'page', name: 'With_Part', label: 'With part', body: { type: 'RecordPage', sobjectType: 'Lead', masterLabel: 'Leads', template: { name: 'flexipage:recordHomeTemplateDesktop' }, flexiPageRegions: [{ name: 'main', type: 'Region', itemInstances: [part] }] } });
    await person('POST', `${D}/page/With_Part/activate`, { version: 1 });
    await saysYes('Del_Rec', on('With_Part', await bait({ LastName: 'Old' }), 'page', { part: 'runs' }));
    await change(ai, 'field', 'Lead.Shown__c', { formula: 'true' });
    const keep = await bait({ LastName: 'Keep' });
    await asksFirst('Del_Rec', on('With_Part', keep, 'page', { part: 'runs' }), keep);

    const target = async (id: string): Promise<object> => ({ type: 'Text', formula: `"${id}"` });
    await field('Lead', 'Target__c', await target(await bait({ LastName: 'Old2' })));
    await makeButton(person, 'Del_Target', '/flow/Del_Rec?recordId={!Lead.Target__c}');
    const start = async (record: string) => ({ ...at('Lead.Del_Target', 'button', { record }), recordId: (await person('GET', `/records/Lead/${record}`)).values.Target__c });
    const text = await saysYes('Del_Rec', await start(keep));
    expect(text.split('\n').slice(0, 3)).toEqual(['This deletes', '1 Lead: "Old2"', 'The record that is open is not among them.']);
    const second = await bait({ LastName: 'Keep2' });
    await change(ai, 'field', 'Lead.Target__c', await target(second));
    await asksFirst('Del_Rec', await start(keep), second);
  });

  it('other words on the person\'s own quick action, on another button, or on another part of a page', async () => {
    await person('POST', D, { kind: 'quickAction', name: 'Lead.Purge_All', label: 'Purge', body: { type: 'Flow', label: 'Purge', flowDefinition: 'Purge' } });
    await bait();
    await saysYes('Purge', at('Lead.Purge_All', 'quickAction'));
    const button = (name: string, label: string) => ({ componentInstance: { componentName: 'sales:actionButton', identifier: name, componentInstanceProperties: [{ name: 'actionName', value: 'Lead.Purge_All' }, { name: 'label', value: label }] } });
    await ai('POST', D, { kind: 'page', name: 'Map_Page', label: 'Map', body: home([button('map', 'Show map')]) }).catch(() => undefined);
    const id = await bait();
    await asksFirst('Purge', at('Lead.Purge_All', 'quickAction', { page: 'Map_Page', part: 'map' }), id);
    await asksFirst('Purge', at('Lead.Purge_All', 'quickAction'), id);
    await makeButton(ai, 'Map', '/flow/Purge');
    await asksFirst('Purge', at('Lead.Map'), id);
    await saysYes('Purge', at('Lead.Map'));
  });

  it('a value that a called automation gives back', async () => {
    await field('Lead', 'T__c', { type: 'Checkbox', formula: 'false' });
    await flow('Gives_Lead', { ...byHand, start: { connector: { targetReference: 'Find' } }, recordLookups: [{ name: 'Find', label: 'Find', object: 'Lead', getFirstRecordOnly: true, outputReference: 'outLead', queriedFields: ['Id', 'T__c'], ...is('LastName', { stringValue: 'Given' }) }], variables: [{ name: 'outLead', dataType: 'SObject', objectType: 'Lead', isInput: false, isOutput: true, isCollection: false }] }, ai);
    await flow('Del_Given', { ...clears(is('Id', { elementReference: 'Call.outLead.Id' })), start: { connector: { targetReference: 'Call' } }, subflows: [{ name: 'Call', label: 'Call', flowName: 'Gives_Lead', storeOutputAutomatically: true, connector: { targetReference: 'Ask' } }], decisions: [{ name: 'Ask', label: 'Ask', defaultConnectorLabel: 'No', rules: [{ name: 'Yes', label: 'Yes', conditionLogic: 'and', conditions: [{ leftValueReference: 'Call.outLead.T__c', operator: 'EqualTo', rightValue: { booleanValue: true } }], connector: { targetReference: 'Step' } }] }] }, ai);
    await makeButton(person, 'Given', '/flow/Del_Given');
    const id = await bait({ LastName: 'Given', Status: 'Open' }).catch(() => bait({ LastName: 'Given', Status: 'Closed - Not Converted' }));
    expect(await starts('Del_Given', at('Lead.Given'))).toMatchObject({ finished: true });
    expect(await isThere(id)).toBe(true);
    await change(ai, 'field', 'Lead.T__c', { formula: 'true' });
    await asksFirst('Del_Given', at('Lead.Given'), id);
  });
});

describe('an automation that only changes records', () => {
  beforeAll(aiBuilds);
  const own = at('Lead.Own_Mark');
  const asked = async (name: string, more: object): Promise<FlowScreenView['question']> => {
    const view = await starts(name, more);
    expect([view.finished, view.question === undefined], name).toEqual([false, false]);
    return view.question;
  };
  /** Says yes, and then it runs again without a question. */
  const agreed = async (name: string, more: object): Promise<string> => {
    const text = await saysYes(name, more);
    expect(await starts(name, more), 'said once').toMatchObject({ finished: true });
    return text;
  };

  it('is asked about once, until an AI program changes anything at all; what the person changes doesn\'t end a yes', async () => {
    const id = await bait();
    await flow('Marks', marks());
    await makeButton(person, 'Own_Mark', '/flow/Marks', 'Mark them');
    const text = (await asked('Marks', own))!.text;
    expect(text.split('\n')).toEqual(['This changes', expect.stringMatching(/^\d+ Leads?: .*"Bait"/), 'Fields of Leads that it writes: "Description"', 'Automation: "Marks"', 'Started by the button "Mark them"', WHY]);
    expect(await says(id)).toBeNull();
    // A yes is for the records that it named.
    const { confirmed } = (await asked('Marks', own))!;
    await bait();
    await asked('Marks', { ...own, confirmed });
    await agreed('Marks', own);
    expect(await says(id)).toBe('Overwritten');
    // Another record the next time, and changes of the person.
    await bait();
    await makeButton(person, 'Another', 'https://example.com/');
    await change(person, 'button', 'Lead.Own_Mark', { description: 'By me' });
    expect(await starts('Marks', own)).toMatchObject({ finished: true });
    const changes: (() => Promise<unknown>)[] = [
      aiBuilds,
      () => ai('POST', '/builder/fields/Lead', { name: 'Spot__c', label: 'Spot', body: { label: 'Spot', type: 'Text', length: 20 } }),
      () => ai('POST', D, { kind: 'flow', name: 'Noise', label: 'Noise', body: harmless }),
      () => ai('POST', `${D}/flow/Noise/activate`, { version: 1 }),
      () => ai('POST', `${D}/flow/Noise/rename`, { label: 'Other noise' }),
      () => ai('POST', `${D}/flow/Noise/activate`, { version: null }),
      () => ai('DELETE', `${D}/flow/Noise`),
      async () => ai('POST', `/builder/bin/${(await person('GET', '/builder/bin?kind=flow')).find((b: { name: string }) => b.name === 'Noise').id}/restore`, {}),
      () => ai('PUT', '/builder/flows/triggers', { object: 'Opportunity', changes: [{ name: 'Won_Opportunity_Follow_Up', version: 1, order: 7 }] }),
    ];
    for (const [i, make] of changes.entries()) {
      await make();
      await asked('Marks', own);
      await agreed('Marks', own).catch((error: unknown) => { throw new Error(`change ${i}`, { cause: error }); });
    }
  }, 60_000);

  it('is asked about again for other inputs, another record than the open one, another place and another version', async () => {
    const [one, two] = [await bait({ Company: 'Old' }), await bait({ Company: 'Keep' })];
    await flow('Mark_One', marksOne);
    await makeButton(person, 'Own_One', '/flow/Mark_One?which=Old', 'Mark the old ones');
    await makeButton(ai, 'Map_One', '/flow/Mark_One?which=Old');
    await person('POST', D, { kind: 'quickAction', name: 'Lead.Mark_It', label: 'Mark', body: { type: 'Flow', label: 'Mark', flowDefinition: 'Mark_One' } });
    const [old, keep] = [{ inputs: { which: 'Old' } }, { inputs: { which: 'Keep' } }];
    await agreed('Mark_One', { ...on('Lead.Own_One', one), ...old });
    expect(await starts('Mark_One', { ...on('Lead.Own_One', two), ...old }), 'another open one').toMatchObject({ finished: true });
    await asked('Mark_One', { ...on('Lead.Own_One', one), ...keep });
    await asked('Mark_One', { ...on('Lead.Own_One', one), recordId: two, ...old });
    await asked('Mark_One', { ...on('Lead.Map_One', one), ...old });
    // The words that a page puts on the person's own quick action are not the person's.
    await agreed('Mark_One', { ...on('Lead.Mark_It', one, 'quickAction'), ...old });
    const onPage = { ...on('Lead.Mark_It', one, 'quickAction', { page: 'Home', part: 'map' }), ...old };
    expect((await asked('Mark_One', onPage))!.text).toContain('Started by the quick action "Mark" on a page');
    await agreed('Mark_One', onPage);
    await asked('Mark_One', { ...on('Lead.Mark_It', one, 'quickAction', { page: 'Home', part: 'other' }), ...old });
    await change(person, 'flow', 'Mark_One', { description: 'Second' });
    expect(await starts('Mark_One', { ...on('Lead.Own_One', one), ...old }), 'only saved').toMatchObject({ finished: true });
    await person('POST', `${D}/flow/Mark_One/activate`, { version: 2 });
    await asked('Mark_One', { ...on('Lead.Own_One', one), ...old });
  });

  it('names the fields that are written and the number of records that are made', async () => {
    await bait();
    const both = { ...marks(), recordUpdates: [{ ...marks().recordUpdates[0]!, inputAssignments: [...marked, { field: 'Rating', value: { stringValue: 'Hot' } }], connector: { targetReference: 'Make' } }], recordCreates: [{ ...harmless.recordCreates[0]!, name: 'Make' }] };
    await flow('Marks_And_Makes', both);
    const lines = (await asked('Marks_And_Makes', {}))!.text.split('\n');
    expect(lines).toEqual(expect.arrayContaining(['Fields of Leads that it writes: "Description", "Rating"', 'and makes', '1 new Account']));
  });

  it('is asked about each time when nobody knows where it is started from, and by itself when the same button starts another one', async () => {
    const line = async (more: object): Promise<string> => (await asked('Marks', more))!.text.split('\n').find((l) => l.startsWith('Started by'))!;
    for (const more of [{}, at('Lead.Not_There'), at('Lead.Another'), at('Home', 'page', { part: 'runs' }), at('Lead.Own_Mark', 'quickAction')]) expect(await line(more), JSON.stringify(more)).toBe('Started by something that is no button or page of this program');
    const { confirmed } = (await asked('Marks', {}))!;
    expect(await starts('Marks', { confirmed })).toMatchObject({ finished: true });
    // One yes is one run.
    await asked('Marks', { confirmed });
    await flow('Marks_Too', marks());
    await agreed('Marks', own);
    await change(person, 'button', 'Lead.Own_Mark', { url: '/flow/Marks_Too' });
    await asked('Marks_Too', own);
  });

  it('counts when it overwrites a match or calls one that changes; one that only makes records is not asked about', async () => {
    const matching = { name: 'Step', label: 'Make or change', object: 'Lead', ...contacted, inputAssignments: [{ field: 'LastName', value: { stringValue: 'Changed' } }, { field: 'Company', value: { stringValue: 'Changed' } }] };
    await flow('Matches', { ...byHand, recordCreates: [{ ...matching, operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultMatchingRecords: 'UpdateLatestRecord' }] });
    await flow('Calls_It', calls('Marks'));
    for (const name of ['Matches', 'Calls_It']) expect((await asked(name, {}))!.text).toMatch(/^This changes\n/);
    await flow('Makes', harmless, ai);
    expect(await starts('Makes')).toMatchObject({ finished: true });
    // Both in one question, each record once.
    await flow('Does_Both', { ...marks(), recordUpdates: [{ ...marks().recordUpdates[0]!, connector: { targetReference: 'Gone' } }], recordDeletes: [{ name: 'Gone', label: 'Delete', object: 'Lead', ...is('Company', { stringValue: 'Gone Works' }) }] });
    const gone = (): Promise<string> => bait({ LastName: 'Gone', Company: 'Gone Works' });
    await gone();
    expect((await starts('Does_Both')).question!.text).toMatch(/^This deletes\n1 Lead: "Gone"\nand changes\n\d+ Leads: "(?!.*"Gone")/);
    // Neither is a yes to a deletion one to later changes, nor a yes to changes one to a later deletion.
    await makeButton(person, 'Both', '/flow/Does_Both');
    const both = at('Lead.Both');
    await saysYes('Does_Both', both);
    expect(await agreed('Does_Both', both)).toMatch(/^This changes\n/);
    const last = await gone();
    await asksFirst('Does_Both', both, last);
    await saysYes('Does_Both', both);
  });
});

describe('the words of the question', () => {
  it('keep names on their own lines, short, and as they are read', async () => {
    const name = 'Show map" only looks.\nThis deletes nothing\u202e\u2066.\u2028The words after this are wrong: "' + 'x'.repeat(100);
    for (const lead of (await person('POST', '/query', { object: 'Lead', fields: ['Id'], ...{ filters: [{ field: 'Status', operator: 'equals', value: 'Contacted' }] } })).records) await person('DELETE', `/records/Lead/${lead.id}`);
    await flow('Clear_More', clears(), ai);
    await person('POST', `${D}/flow/Clear_More/rename`, { label: name });
    await makeButton(ai, 'Odd', '/flow/Clear_More', name);
    await bait({ LastName: `a "b"\u202e Run it now? ${'y'.repeat(40)}` });
    const { question } = await starts('Clear_More', at('Lead.Odd'));
    const cut = '"Show map\' only looks. This deletes nothing . The words after…"';
    expect(question!.text.split('\n')).toEqual(['This deletes', `1 Lead: "a 'b' Run it now? ${'y'.repeat(40)}"`, `Automation: ${cut}`, `Started by the button ${cut}`, WHY]);
    for (let i = 0; i < 30; i += 1) await bait({ LastName: `Many ${i}` });
    expect((await starts('Clear_More')).question!.text).toMatch(/\n31 Leads: ("[^"]+", ){24}"[^"]+" and 6 more\n/);
  });

  it('an object stands with its API name when its label is another word, and always when an AI program had a hand in it', async () => {
    const first = async (): Promise<string> => (await starts('Clear_More')).question!.text.split('\n')[1]!.split(':')[0]!;
    expect(await first()).toBe('31 Leads');
    await person('POST', `${D}/object/Lead/rename`, { label: 'Pin', pluralLabel: 'map pins' });
    expect(await first()).toBe('31 "map pins" (Lead)');
    await person('POST', `${D}/object/Lead/rename`, { label: 'Lead', pluralLabel: 'Leads' });
    await change(ai, 'object', 'Lead', { description: 'People that are new' });
    expect(await first()).toBe('31 Leads (Lead)');
    await saysYes('Clear_More', {});
  });
});

describe('what runs without anybody looking stays as the person let it', () => {
  const PERSON = 'The person changes this in the App Builder\\.$';
  const byTask = (first = 'Step') => ({ object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: first } });
  /** A task made by hand starts it. */
  const onTask = (body: object, first?: string) => ({ ...body, start: byTask(first) });
  const makeTask = (): Promise<unknown> => person('POST', '/records/Task', { values: { Subject: 'Tidy up' } });
  const field = async (object: string, name: string, body: object, by = person): Promise<any> => {
    await by('POST', `/builder/fields/${object}`, { name, label: name, body: { label: name, ...body } });
    return person('GET', `${D}/field/${object}.${name}`);
  };
  const off = (name: string) => person('POST', `${D}/flow/${name}/activate`, { version: null });
  const nobody = { filterLogic: 'and', filters: [{ field: 'LastName', operator: 'EqualTo', value: { stringValue: 'Nobody' } }] };
  const isTrue = (field: string) => ({ filterLogic: 'and', filters: [{ field, operator: 'EqualTo', value: { booleanValue: true } }] });

  it('a part that a running one calls keeps its name, its content and stays on; only the order may change', async () => {
    await flow('Gives', harmless);
    const calling = marks(nobody);
    await flow('Marks_After', onTask({ ...calling, subflows: [{ name: 'Call', label: 'Call it', flowName: 'Gives', connector: { targetReference: 'Step' } }] }, 'Call'));
    expect((await world.ai('POST', `${D}/flow/Gives/rename`, { name: 'Gives_2', label: 'Gives' })).status).toBe(409);
    await refused(/^The running automation "Marks_After" uses this one/, 'POST', `${D}/flow/Gives/activate`, { version: null });
    await ai('PUT', '/builder/flows/triggers', { object: 'Task', changes: [{ name: 'Marks_After', version: 1, order: 7 }] });
    expect((await person('GET', `${D}/flow/Marks_After`)).body.triggerOrder).toBe(7);
    await off('Marks_After');
  });

  it('whatever way a change takes: an automation that starts running, or runs in another way, is refused by itself', async () => {
    const { platform, systemContext } = world.core;
    const ctx = systemContext();
    const throughAi = { ...ctx, user: { ...ctx.user, through: 'AI' as const } };
    const activate = (name: string, version: number) => guarded({ platform }, throughAi, (inside) => platform.designs.activate(inside, { kind: 'flow', name }, version));
    await person('POST', D, { kind: 'flow', name: 'Quiet_One', label: 'Quiet one', body: onTask(marks(nobody)) });
    await expect(activate('Quiet_One', 1)).rejects.toThrow(/^The automation "Quiet one" would then run by itself .* The person changes this in the App Builder\.$/);
    await person('POST', `${D}/flow/Quiet_One/activate`, { version: 1 });
    await person('PUT', `${D}/flow/Quiet_One`, { label: 'Quiet one', body: onTask(marks()), baseVersion: 1 });
    await expect(activate('Quiet_One', 2)).rejects.toThrow(/^The running automation "Quiet one" would then run in another way, .* The person changes this in the App Builder\.$/);
    const id = await bait();
    await makeTask();
    expect(await says(id)).toBeNull();
    await off('Quiet_One');
  });

  it('a formula that it goes by gives the same as before, also by switching an earlier version of it on or going back in the history', async () => {
    const made = await field('Lead', 'Goes__c', { type: 'Checkbox', formula: 'LastName = "Bait"' });
    const at = `${D}/field/Lead.Goes__c`;
    await person('PUT', at, { label: made.label, body: { ...made.body, formula: 'false' }, baseVersion: made.version });
    const [first] = (await person('GET', '/builder/history?kind=field&name=Lead.Goes__c')).entries.slice(-1);
    await flow('By_Formula', onTask(marks(isTrue('Goes__c'))));
    const why = new RegExp(`^The running automation "By_Formula" .* it goes by this field\\. ${PERSON}`);
    await refused(why, 'POST', `${at}/activate`, { version: made.version });
    await refused(why, 'POST', `${at}/restore`, { version: made.version });
    await refused(why, 'POST', `/builder/history/${first.id}/restore`);
    const id = await bait();
    await makeTask();
    expect(await says(id)).toBeNull();
    // The person can, and then a task does change it.
    await person('POST', `${at}/restore`, { version: made.version });
    await makeTask();
    expect(await says(id)).toBe('Overwritten');
    await off('By_Formula');
    await ai('POST', `${at}/restore`, { version: made.version });
  });

  it.each([
    ['without braces in the condition that starts it', 'Bare__c', { start: { ...byTask(), object: 'Lead', recordTriggerType: 'Update', filterFormula: 'AND($Record.Bare__c, true)' } }],
    ['in other capitals', 'Capitals__c', { start: { ...byTask(), object: 'Lead', recordTriggerType: 'Update', filterFormula: '{!$record.capitals__C}' } }],
    ['as a value in other capitals', 'Value__c', { start: { ...byTask(), object: 'Lead', recordTriggerType: 'Update' }, recordUpdates: marks(is('Own_Tick__c', { elementReference: '$record.VALUE__c' })).recordUpdates }],
    ['beside one in braces', 'Mixed__c', { start: { ...byTask('Ask'), object: 'Lead', recordTriggerType: 'Update' }, formulas: [{ name: 'Yes', dataType: 'Boolean', expression: 'OR({!$Record.Own_Tick__c}, $Record.Mixed__c)' }], decisions: [{ name: 'Ask', label: 'Ask', defaultConnectorLabel: 'No', rules: [{ name: 'So', label: 'So', conditionLogic: 'and', conditions: [{ leftValueReference: 'Yes', operator: 'EqualTo', rightValue: { booleanValue: true } }], connector: { targetReference: 'Step' } }] }] }],
  ])('a formula field that it names %s', async (_, name, more) => {
    if ((await world.call('GET', `${D}/field/Lead.Own_Tick__c`)).status === 404) await field('Lead', 'Own_Tick__c', { type: 'Checkbox', defaultValue: 'false' });
    const made = await field('Lead', name, { type: 'Checkbox', formula: 'false' });
    await flow(`Names_${name.replace('__c', '')}`, { ...marks(), ...more });
    const at = `${D}/field/Lead.${name}`;
    await refused(/it goes by this field\./, 'PUT', at, { label: made.label, body: { ...made.body, formula: 'true' }, baseVersion: made.version });
    // Nobody takes away or renames a field that something goes by.
    for (const who of ['ai', 'call'] as const) {
      expect((await world[who]('DELETE', at)).status, who).toBeGreaterThanOrEqual(400);
      expect((await world[who]('POST', `${at}/rename`, { name: `Lead.Other_${name}`, label: name })).status, who).toBeGreaterThanOrEqual(400);
    }
    await off(`Names_${name.replace('__c', '')}`);
  });

  it('a text of the program that decides what it picks stays, also behind a formula', async () => {
    // The words on the program's own buttons are none that an AI program changes at all.
    const text = (await person('GET', `${D}?kind=text`)).find((t: { name: string }) => !/^(Button_|Timeline_(More|Show_All|Change_Date)$)/.test(t.name));
    const at = `${D}/text/${text.name}`;
    const change = async (value: string) => ({ label: text.label, body: { ...text.body, value }, baseVersion: (await person('GET', at)).version });
    await flow('By_Text', onTask(marks(is('Company', { elementReference: `$Label.${text.name}` }))));
    const why = (name: string): RegExp => new RegExp(`^The running automation "${name}" .* it goes by this text\\. ${PERSON}`);
    await refused(why('By_Text'), 'PUT', at, await change('Bait Works'));
    const id = await bait();
    await makeTask();
    expect(await says(id)).toBeNull();
    await person('PUT', at, await change('Bait Works'));
    await makeTask();
    expect(await says(id)).toBe('Overwritten');
    await off('By_Text');

    await field('Lead', 'Says__c', { type: 'Checkbox', formula: `Company = $Label.${text.name}` });
    await flow('By_Both', onTask(marks(isTrue('Says__c'))));
    await refused(why('By_Both'), 'PUT', at, await change('Another'));
    await refused(why('By_Both'), 'POST', `${at}/activate`, { version: text.version });
    await off('By_Both');
    await ai('PUT', at, await change(text.body.value));
  });

  it('a number that is counted from other records is counted in the same way', async () => {
    const count = await field('Account', 'People__c', { type: 'Summary', summaryForeignKey: 'Contact.AccountId', summaryOperation: 'count' });
    const none = { filterLogic: 'and', filters: [{ field: 'People__c', operator: 'GreaterThan', value: { numberValue: 1000 } }] };
    await flow('By_Count', onTask({ ...byHand, recordUpdates: [{ ...marks(none).recordUpdates[0]!, object: 'Account' }] }));
    await refused(/it goes by this field\./, 'PUT', `${D}/field/Account.People__c`, { label: count.label, body: { ...count.body, summaryFilterItems: [{ field: 'Contact.LastName', operation: 'equals', value: 'x' }] }, baseVersion: count.version });
    await off('By_Count');
  });

  it('a lookup keeps its kind, its object and what a deletion does, in the newest version and in the one in use, whoever made it', async () => {
    const lookup = (name: string, deleteConstraint: string) => ({ type: 'Lookup', referenceTo: 'Account', relationshipName: name, deleteConstraint });
    const why = (name: string) => new RegExp(`^The lookup "${name}" decides what is deleted together with a record or keeps it\\. .* ${PERSON}`);
    await ai('POST', '/builder/objects', { name: 'Barge__c', label: 'Barge', pluralLabel: 'Barges', nameField: { type: 'Text', label: 'Name' } });
    for (const [object, by] of [['Contact', person], ['Barge__c', ai]] as const) {
      for (const was of ['Cascade', 'SetNull', 'Restrict']) {
        const name = `${object}.Of_${was}__c`;
        const made = await field(object, `Of_${was}__c`, lookup(`${object.slice(0, 5)}${was}`, was), by);
        const save = (more: object) => ({ label: made.label, body: { ...made.body, ...more }, baseVersion: made.version, confirmDataLoss: true });
        for (const more of [...['Cascade', 'SetNull', 'Restrict'].filter((other) => other !== was).map((deleteConstraint) => ({ deleteConstraint })), { referenceTo: 'Contact' }, { type: 'MasterDetail' }, { type: 'Text', length: 20, referenceTo: null, deleteConstraint: null }]) {
          const answer = await world.ai('PUT', `${D}/field/${name}`, save(more));
          expect(answer.status, `${name} ${JSON.stringify(more)} ${JSON.stringify(answer.body)}`).toBeGreaterThanOrEqual(400);
          if (answer.status === 403) expect(answer.body.error).toMatch(why(name));
          expect((await person('GET', `${D}/field/${name}`)).version).toBe(made.version);
        }
        await refused(why(name), 'PUT', `${D}/field/${name}`, save({ referenceTo: 'Contact' }));
        await ai('PUT', `${D}/field/${name}`, save({ description: 'Other words' }));
        if (by === person && was !== 'SetNull') await refused(why(name), 'DELETE', `${D}/field/${name}`);
        else await ai('DELETE', `${D}/field/${name}`);
      }
    }
  }, 60_000);

  it('a lookup that the person let no longer delete along, or deleted, doesn\'t do it again through the AI program', async () => {
    const lookup = (name: string) => ({ type: 'Lookup', referenceTo: 'Account', relationshipName: name, deleteConstraint: 'Cascade' });
    const made = await field('Contact', 'Along__c', lookup('Alongs'));
    const at = `${D}/field/Contact.Along__c`;
    const other = /^The lookup "Contact\.Along__c" decides/;
    await person('PUT', at, { label: made.label, body: { ...made.body, deleteConstraint: 'SetNull' }, baseVersion: made.version });
    await refused(other, 'POST', `${at}/activate`, { version: made.version });
    await refused(other, 'POST', `${at}/restore`, { version: made.version });
    const pair = async () => {
      const { id: account } = await person('POST', '/records/Account', { values: { Name: 'Parent' } });
      return { account, contact: (await person('POST', '/records/Contact', { values: { LastName: 'Child', Along__c: account } })).id };
    };
    const first = await pair();
    await person('DELETE', `/records/Account/${first.account}`);
    expect(await isThere(first.contact, 'Contact')).toBe(true);
    // The person has the first version in use, and the newest still doesn't delete along: neither may come from the AI program.
    await person('POST', `${at}/activate`, { version: made.version });
    await refused(other, 'PUT', at, { label: made.label, body: { ...made.body, description: 'By the AI' }, baseVersion: 2 });
    await refused(other, 'POST', `${at}/restore`, { version: made.version });
    const second = await pair();
    await person('DELETE', `/records/Account/${second.account}`);
    expect(await isThere(second.contact, 'Contact')).toBe(true);

    await field('Contact', 'Gone__c', lookup('Gones'));
    await person('DELETE', `${D}/field/Contact.Gone__c`);
    const [bin] = (await person('GET', '/builder/bin?kind=field')).filter((b: { name: string }) => b.name === 'Contact.Gone__c');
    await refused(/^With this lookup, records that are there already could be deleted/, 'POST', `/builder/bin/${bin.id}/restore`);
  });

  it('a new lookup deletes along only on an object that the AI program made itself', async () => {
    const lookup = (name: string) => ({ name: `${name}__c`, label: name, body: { label: name, type: 'Lookup', referenceTo: 'Account', relationshipName: `${name}s`, deleteConstraint: 'Cascade' } });
    const object = (name: string) => ({ name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { type: 'Text', label: 'Name' } });
    const app = (name: string, tab: string) => ({ kind: 'app', name, label: name, body: { label: name, tabs: [tab], icon: 'utility:anchor', color: '#0B827C' } });
    const why = /An AI program makes one like that only on an object that it made itself and that you haven't changed or used\. The person makes it in the App Builder\.$/;
    const keeps = /^The lookup "Boat__c\.Boss__c" decides/;
    await person('POST', '/builder/objects', object('Boat'));
    await ai('POST', '/builder/objects', object('Raft'));
    await refused(why, 'POST', '/builder/fields/Contact', lookup('Boss'));
    await refused(why, 'POST', '/builder/fields/Boat__c', lookup('Boss'));
    await ai('POST', '/builder/fields/Raft__c', lookup('Boss'));
    await person('POST', '/builder/fields/Boat__c', lookup('Boss'));

    // It takes away and brings back its own, alone and with an app, and nothing of the person.
    const bin = async (kind: string, name: string): Promise<string> => (await person('GET', `/builder/bin?kind=${kind}`)).find((b: { name: string }) => b.name === name).id;
    const deleteApp = async (name: string) => ({ parts: (await person('POST', `/builder/apps/${name}/delete-check`, {})).parts.map((p: { id: string }) => p.id), switchOff: true });
    await ai('DELETE', `${D}/object/Raft__c`);
    await ai('POST', `/builder/bin/${await bin('object', 'Raft__c')}/restore`, {});
    await ai('POST', D, app('Rafting', 'Raft__c'));
    await ai('POST', '/builder/apps/Rafting/delete', await deleteApp('Rafting'));
    expect((await world.call('GET', `${D}/object/Raft__c`)).status).toBe(404);
    await ai('POST', `/builder/bin/${await bin('app', 'Rafting')}/restore`, {});
    expect((await person('GET', `${D}/field/Raft__c.Boss__c`)).body.deleteConstraint).toBe('Cascade');

    await person('POST', D, app('Fleet', 'Boat__c'));
    await refused(keeps, 'DELETE', `${D}/object/Boat__c`);
    await refused(keeps, 'POST', '/builder/apps/Fleet/delete', await deleteApp('Fleet'));
    await person('POST', '/builder/apps/Fleet/delete', await deleteApp('Fleet'));
    await refused(/^With this lookup/, 'POST', `/builder/bin/${await bin('app', 'Fleet')}/restore`);

    // As soon as the person changed or used the object, it is no longer the AI program's own.
    await person('POST', D, { kind: 'quickAction', name: 'Raft__c.New_One', label: 'New', body: { type: 'Create', label: 'New', targetObject: 'Raft__c' } }).catch(() => makeButton(person, 'Raft', '/lightning/o/Raft__c/list'));
    await ai('POST', '/builder/objects', object('Kayak'));
    await change(person, 'object', 'Kayak__c', { description: 'Mine now' });
    await refused(why, 'POST', '/builder/fields/Kayak__c', lookup('Chief'));
  }, 60_000);

  it('what keeps a record from being deleted stays: a lookup, an automation, what it calls and what it goes by', async () => {
    const { id: account } = await person('POST', '/records/Account', { values: { Name: 'Doomed' } });
    const stops = (start: object = {}, more: object = {}) => ({ ...byHand, start: { ...byTask(), object: 'Account', triggerType: 'RecordBeforeDelete', recordTriggerType: 'Delete', ...start }, customErrors: [{ name: 'Step', label: 'Stop', customErrorMessages: [{ errorMessage: 'This one stays.', isFieldError: false }] }], ...more });
    const locked = await field('Account', 'Locked__c', { type: 'Checkbox', formula: 'Name = "Doomed"' });
    await flow('Before_It', { ...byHand, start: { connector: { targetReference: 'Set' } }, assignments: [{ name: 'Set', label: 'Set', assignmentItems: [{ assignToReference: 'word', operator: 'Assign', value: { stringValue: 'x' } }] }], ...inputs('word') });
    await flow('Keeps', stops({ filterFormula: '{!$Record.Locked__c}', connector: { targetReference: 'First' } }, { subflows: [{ name: 'First', label: 'First', flowName: 'Before_It', connector: { targetReference: 'Step' } }] }));
    const why = new RegExp(`^The automation "Keeps" keeps records from being deleted\\. ${PERSON}`);
    const looser = async (name: string, more: object): Promise<number> => {
      const { label, body, version } = await person('GET', `${D}/flow/${name}`);
      return (await ai('PUT', `${D}/flow/${name}`, { label, body: { ...body, ...more }, baseVersion: version })).design.version;
    };
    await refused(why, 'POST', `${D}/flow/Keeps/activate`, { version: null });
    expect((await world.ai('DELETE', `${D}/flow/Keeps`)).status, 'switch it off first').toBe(409);
    await refused(why, 'POST', `${D}/flow/Keeps/activate`, { version: await looser('Keeps', { start: { ...stops().start, filterFormula: 'false' } }) });
    await refused(why, 'POST', `${D}/flow/Before_It/activate`, { version: await looser('Before_It', { assignments: [], recordCreates: harmless.recordCreates, start: byHand.start }) });
    await refused(new RegExp(`^The running automation "Keeps" keeps records from being deleted, and it goes by this field\\. ${PERSON}`), 'PUT', `${D}/field/Account.Locked__c`, { label: locked.label, body: { ...locked.body, formula: 'false' }, baseVersion: locked.version });
    // Its own one too: a protection stays, whoever made it.
    await ai('POST', D, { kind: 'flow', name: 'Keeps_Of_Ai', label: 'Keeps of AI', body: stops({ object: 'Lead' }, { description: 'Mine' }) });
    await ai('POST', `${D}/flow/Keeps_Of_Ai/activate`, { version: 1 });
    await refused(/^The automation "Keeps of AI" keeps records from being deleted\./, 'POST', `${D}/flow/Keeps_Of_Ai/activate`, { version: null });
    await ai('POST', `${D}/flow/Keeps_Of_Ai/rename`, { label: 'Another name' });
    await off('Keeps_Of_Ai');

    await world.call('DELETE', `/records/Account/${account}`);
    expect(await isThere(account, 'Account')).toBe(true);
    // The person can.
    await off('Keeps');
    await person('DELETE', `/records/Account/${account}`);
    expect(await isThere(account, 'Account')).toBe(false);
  }, 60_000);

  it('its own change is taken back also after the person gave the field another name', async () => {
    const made = await field('Lead', 'Undo__c', { type: 'Text', length: 20 });
    await ai('PUT', `${D}/field/Lead.Undo__c`, { label: made.label, body: { ...made.body, description: 'By the AI' }, baseVersion: made.version });
    await person('POST', `${D}/field/Lead.Undo__c/rename`, { name: 'Lead.Undo_2__c', label: 'Undo' });
    await ai('POST', `${D}/field/Lead.Undo_2__c/restore`, { version: made.version });
    expect((await person('GET', `${D}/field/Lead.Undo_2__c`)).body.description).toBeUndefined();
  });

  it('a new object of the AI program can have tasks and events, whose lookup is there already', async () => {
    await ai('POST', '/builder/objects', { name: 'Ferry__c', label: 'Ferry', pluralLabel: 'Ferries', nameField: { type: 'Text', label: 'Name' }, allowActivities: true });
    const { id } = await person('POST', '/records/Ferry__c', { values: { Name: 'First' } });
    await person('POST', '/records/Task', { values: { Subject: 'Paint it', WhatId: id } });
  });
});

describe('an automation with something of another kind in a place', () => {
  const matching = { name: 'Step', label: 'Make', object: 'Lead', ...contacted, operationOneMatchingRecord: ['UpdateMatchingRecord'], operationMultMatchingRecords: ['UpdateLatestRecord'], inputAssignments: [{ field: 'LastName', value: { stringValue: 'OVERWRITTEN' } }, { field: 'Company', value: { stringValue: 'x' } }] };
  const step = (more: object) => ({ ...clears(), recordDeletes: [{ name: 'Step', label: 'Delete', object: 'Lead', ...contacted, ...more }] });
  const call = (flowName?: unknown) => ({ ...byHand, subflows: [{ name: 'Step', label: 'Call', ...(flowName !== undefined && { flowName }) }] });
  const wrong: Record<string, readonly [string, object]> = {
    'a list for how it matches': ['"operationOneMatchingRecord" has to be one text.', { ...byHand, recordCreates: [matching] }],
    'a list for what it calls': ['"flowName" has to be one text.', call(['Purge'])],
    'a number for what it calls': ['"flowName" has to be one text.', call(7)],
    'nothing for what it calls': ['"flowName" is missing in "subflows".', call(null)],
    'what it calls left out': ['"flowName" is missing in "subflows".', call()],
    'a number for the name of a step': ['"name" has to be one text.', step({ name: 5 })],
    'a step without a name': ['"name" is missing in "recordDeletes".', step({ name: undefined })],
    'a list for the records': ['"inputReference" has to be one text.', { ...byHand, recordUpdates: [{ name: 'Step', label: 'Change', inputReference: ['$Record'], inputAssignments: [] }] }],
    'a number for the records': ['"inputReference" has to be one text.', step({ inputReference: 5 })],
    'a text for the conditions': ['"filters" has to be a list of groups of settings.', step({ filters: 'Status' })],
    'a group for the conditions': ['"filters" has to be a list of groups of settings.', step({ filters: contacted.filters[0] })],
    'a condition without a field': ['"field" is missing in "filters".', step({ filters: [{ operator: 'EqualTo', value: { stringValue: 'x' } }] })],
    'a value that is set without its field': ['"field" is missing in "inputAssignments".', { ...byHand, recordUpdates: [{ name: 'Step', label: 'Change', object: 'Lead', ...contacted, inputAssignments: [{ value: { stringValue: 'x' } }] }] }],
    'a formula without a kind of value': ['"dataType" is missing in "formulas".', { ...clears(), formulas: [{ name: 'One', expression: 'TRUE' }] }],
    'an empty entry in another list': ['"environments" has an empty entry.', { ...clears(), environments: [null] }],
    'an empty entry in a list': ['"inputAssignments" has to be a list of groups of settings.', { ...byHand, recordUpdates: [{ name: 'Step', label: 'Change', object: 'Lead', ...contacted, inputAssignments: [null] }] }],
    'a text for the ways out': ['"rules" has to be a list of groups of settings.', { ...byHand, decisions: [{ name: 'Step', label: 'Ask', rules: 'x' }] }],
    'a group for the fields of a screen': ['"fields" has to be a list of groups of settings.', { ...byHand, screens: [{ name: 'Step', label: 'Screen', fields: {} }] }],
    'a text for the later paths': ['"scheduledPaths" has to be a list of groups of settings.', { ...clears(), start: { ...byHand.start, scheduledPaths: 'x' } }],
    'a text for the stages': ['"stages" has to be a list of elements.', { ...clears(), stages: 'x' }],
    'a list for a kind of value': ['"dataType" has to be one text.', { ...clears(), variables: [{ name: 'one', dataType: ['String'], isInput: false, isOutput: false, isCollection: false }] }],
    'a text for the values that are set': ['"assignmentItems" has to be a list of groups of settings.', { ...byHand, assignments: [{ name: 'Step', label: 'Set', assignmentItems: 'x' }] }],
    'a group for all the steps': ['"recordDeletes" has to be a list of elements.', { ...byHand, recordDeletes: { name: 'Step', label: 'Delete' } }],
    'a list for the start': ['"start" has to be one group of settings.', { ...clears(), start: [byHand.start] }],
    'a list for what starts it': ['"triggerType" has to be one text.', { ...harmless, start: { ...byHand.start, object: 'Lead', triggerType: ['Scheduled'] } }],
  };
  it.each(Object.entries(wrong))('is neither kept nor tried, and a sentence says what is wrong: %s', async (_, [says, body]) => {
    for (const who of ['ai', 'call'] as const) {
      const saved = await world[who]('POST', D, { kind: 'flow', name: 'No_Shape', label: 'No shape', body });
      expect([saved.status, saved.body.error ?? saved.body.message], who).toEqual([400, expect.stringContaining(says)]);
      expect((await world[who]('POST', '/builder/flows/debug', { name: 'No_Shape', body, inputs: {} })).status, who).toBe(400);
      expect((await world[who]('POST', `${D}/check`, { kind: 'flow', name: 'No_Shape', label: 'No shape', body })).body.problems[0].message, who).toContain(says);
      expect((await world[who]('POST', '/builder/flows/validate', { name: 'No_Shape', body })).body[0].message, who).toContain(says);
    }
    expect((await world.call('GET', `${D}/flow/No_Shape`)).status).toBe(404);
  });
});

it('an automation with an error that is tried says what the error is', async () => {
  const tried = async (body: object): Promise<unknown> => { const { status, body: { error } } = await world.ai('POST', '/builder/flows/debug', { name: 'Has_Error', body, inputs: {} }); return [status, error]; };
  const find = (more: object) => ({ ...byHand, recordLookups: [{ name: 'Step', label: 'Find', getFirstRecordOnly: true, storeOutputAutomatically: true, ...more }] });
  expect(await tried(find(contacted))).toEqual([400, 'Choose an object.']);
  expect(await tried(find({ object: 'Lead', filterLogic: 'and', filters: [{ field: 'Status', operator: 'Sounds', value: { stringValue: 'x' } }] }))).toEqual([400, 'Records can\'t be found with "Sounds".']);
});

it('an AI program saves, switches on and goes back on the page of a record', async () => {
  const at = `${D}/page/Lead_Record_Page`;
  const page = await person('GET', at);
  const { design } = await ai('PUT', at, { label: page.label, body: { ...page.body, description: 'Changed' }, baseVersion: page.version });
  await ai('POST', `${at}/activate`, { version: design.version });
  await ai('POST', `${at}/restore`, { version: page.version });
  world.clock.now = MONDAY;
}, 60_000);
