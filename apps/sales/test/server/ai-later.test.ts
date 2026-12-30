import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FlowScreenView, WaitingRun } from '@sales-suite/platform/api';
import { inTransaction, NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { runJob } from '../../src/jobs/jobs.js';
import { serverWorld, type ServerWorld } from './world.js';

/**
 * What runs with nobody at the screen: an automation deletes only as long as the person's yes to it stands, and it stands until an
 * AI program changes anything. And what an AI program changes while a run waits.
 */
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 4 }); }, 180_000);
afterAll(() => world.close());

const D = '/builder/designs';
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
const by = (field: string, value: object) => ({ filterLogic: 'and', filters: [{ field, operator: 'EqualTo', value }] });
const text = (stringValue: string) => ({ stringValue });
const byHand = { processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } } };
const input = (name: string) => ({ name, dataType: 'String', isInput: true, isOutput: false, isCollection: false });
const deletes = (object: string, which: object) => ({ ...byHand, recordDeletes: [{ name: 'Step', label: 'Delete', object, ...which }] });
const onTask = (body: object) => ({ ...body, start: { ...byHand.start, object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create' } });
const keeps = (more: object = {}) => ({ ...byHand, start: { ...byHand.start, object: 'Account', triggerType: 'RecordBeforeDelete', recordTriggerType: 'Delete', ...more }, customErrors: [{ name: 'Step', label: 'Stop', customErrorMessages: [{ errorMessage: 'This one stays.', isFieldError: false }] }] });
const word = { ...byHand, assignments: [{ name: 'Step', label: 'Nothing', assignmentItems: [{ assignToReference: 'one', operator: 'Assign', value: text('a') }] }], variables: [input('one')] };

const made = (kind: string, name: string, body: object, who = person): Promise<any> => who('POST', D, { kind, name, label: name.split('.').at(-1)!.replaceAll('_', ' '), body });
const turn = (name: string, version: number | null, who = person): Promise<any> => who('POST', `${D}/flow/${name}/activate`, { version });
const flow = async (name: string, body: object): Promise<void> => { await made('flow', name, body); await turn(name, 1); };
/** The newest version with other content. */
const change = async (who: typeof person, kind: string, name: string, more: object): Promise<number> => {
  const now = await person('GET', `${D}/${kind}/${name}`);
  await who('PUT', `${D}/${kind}/${name}`, { label: now.label, body: { ...now.body, ...more }, baseVersion: now.version });
  return now.version + 1;
};
const field = (object: string, name: string, body: object, who = person): Promise<any> => who('POST', `/builder/fields/${object}`, { name, label: name.replace('__c', ''), body: { label: name.replace('__c', ''), ...body } });
const lookup = (to: string, deleteConstraint: string, name: string) => ({ type: 'Lookup', referenceTo: to, relationshipName: name, deleteConstraint });
const starts = (name: string, more: object): Promise<FlowScreenView> => person('POST', `/flows/${name}/start`, { recordId: null, ...more });
const lead = async (LastName: string): Promise<string> => (await person('POST', '/records/Lead', { values: { LastName, Company: 'Alder' } })).id;
const isThere = async (object: string, id: string): Promise<boolean> => (await world.call('GET', `/records/${object}/${id}`)).status === 200;
/** Switches off what the last test left running. */
beforeEach(async () => {
  for (const { name, activeVersion } of await person('GET', `${D}?kind=flow`)) if (activeVersion !== null && name !== 'Won_Opportunity_Follow_Up') await turn(name, null);
});
/** From here on the program asks, for an AI program has changed something. */
beforeAll(async () => { await made('flow', 'Of_The_Ai', word, ai); });

/** A change of an AI program that has nothing to do with any automation. */
let spots = 0;
const aiBuilds = (): Promise<unknown> => { spots += 1; return made('button', `Lead.Spot_${spots}`, { masterLabel: 'Spot', displayType: 'button', linkType: 'url', openType: 'replace', url: 'https://example.com/' }, ai); };
const bait = async (LastName = 'Bait'): Promise<string> => (await person('POST', '/records/Lead', { values: { LastName, Company: 'Bait Works' } })).id;
const baits = by('Company', text('Bait Works'));
const makes = (name: string, Name: string, next?: string) => ({ name, label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: text(Name) }], ...(next && { connector: { targetReference: next } }) });
const accounts = async (name: string): Promise<number> => (await person('POST', '/query', { object: 'Account', fields: ['Id'], filters: [{ field: 'Name', operator: 'equals', value: name }] })).records.length;
const task = (): Promise<unknown> => person('POST', '/records/Task', { values: { Subject: 'Tidy up' } });
const waiting = (): Promise<readonly WaitingRun[]> => person('GET', '/flows/waiting');
const answer = async ({ id, confirmed }: WaitingRun, goOn = true): Promise<readonly WaitingRun[]> => {
  const left = await person('POST', '/flows/waiting', { id, confirmed, goOn });
  await world.core.background.idle();
  return left;
};
const later = async (minutes: number): Promise<void> => { world.clock.now = new Date(world.clock.now.getTime() + minutes * 60_000); await runJob(world.core, 'scheduled-automations'); };

describe('an automation that deletes with nobody at the screen', () => {
  it('stops before the deletion once an AI program has changed anything, and goes on after one yes, which stands until the next change', async () => {
    await flow('Tidy_Up', { ...onTask({}), recordCreates: [makes('Step', 'Before', 'Gone'), makes('Last', 'After')], recordDeletes: [{ name: 'Gone', label: 'Delete', object: 'Lead', ...baits, connector: { targetReference: 'Last' } }] });
    const first = await bait();
    await task();
    expect([await isThere('Lead', first), await accounts('Before'), await accounts('After'), await waiting()], 'the person switched it on').toEqual([false, 1, 1, []]);

    await aiBuilds();
    const [one, two] = [await bait('"One"\nmore'), await bait('Two')];
    await task();
    expect([await isThere('Lead', one), await accounts('Before'), await accounts('After')], 'what comes before it is done').toEqual([true, 2, 1]);
    const [asked] = await waiting();
    expect(asked!.text.split('\n')).toEqual([
      'The automation "Tidy Up" has stopped before it deletes', '2 Leads: "\'One\' more", "Two"',
      'Your AI has changed something in this program, so you are asked first. Let it go on, now and from here on?',
    ]);
    // Another run waits by now: the person is asked about both, once.
    await task();
    const [both, ...none] = await answer(asked!);
    expect([none, await isThere('Lead', one)]).toEqual([[], true]);
    // An AI program changes something between the question and the yes.
    await aiBuilds();
    const [again] = await answer(both!);
    expect(await isThere('Lead', one)).toBe(true);
    for (const confirmed of [0, again!.confirmed + 1]) expect(await answer({ ...again!, confirmed })).toHaveLength(1);
    expect(await answer((await waiting())[0]!)).toEqual([]);
    expect([await isThere('Lead', one), await isThere('Lead', two), await accounts('Before'), await accounts('After')], 'the first steps ran once each').toEqual([false, false, 3, 3]);

    // The yes stands, whatever the person changes.
    await change(person, 'button', 'Lead.Spot_1', { description: 'By me' });
    await change(person, 'flow', 'Tidy_Up', { description: 'By me' });
    const next = await bait();
    await task();
    expect([await isThere('Lead', next), await waiting()]).toEqual([false, []]);
    await aiBuilds();
    const last = await bait();
    await task();
    expect([await isThere('Lead', last), (await waiting()).length]).toEqual([true, 1]);
    // No: it doesn't go on, and it is asked about again the next time.
    expect(await answer((await waiting())[0]!, false)).toEqual([]);
    await later(1);
    expect([await isThere('Lead', last), await accounts('After')]).toEqual([true, 4]);
    await task();
    expect(await answer((await waiting())[0]!)).toEqual([]);
    expect(await isThere('Lead', last)).toBe(false);
    // Switching it on is a yes as well.
    await aiBuilds();
    await turn('Tidy_Up', 2);
    const after = await bait();
    await task();
    expect([await isThere('Lead', after), await waiting()]).toEqual([false, []]);
  }, 60_000);

  it('doesn\'t stop where there is nothing to delete, and only the one that deletes stops', async () => {
    await flow('Finds_None', { ...onTask(deletes('Lead', by('LastName', text('Nobody')))) });
    await flow('Only_Makes', { ...onTask({}), recordCreates: [makes('Step', 'Beside')] });
    await flow('Part', { ...deletes('Lead', baits) });
    await flow('Calls', { ...onTask({}), subflows: [{ name: 'Step', label: 'Call', flowName: 'Part', connector: { targetReference: 'Then' } }], recordCreates: [makes('Then', 'After the call')] });
    await aiBuilds();
    const id = await bait();
    await task();
    const held = await waiting();
    expect([held.map((run) => run.text.split('\n')[0]), await accounts('Beside'), await accounts('After the call'), await isThere('Lead', id)]).toEqual([['The automation "Calls" has stopped before it deletes'], 1, 0, true]);
    // Another name for it in the meantime; the question and the run stay with it.
    await turn('Finds_None', null);
    await person('POST', `${D}/flow/Calls/rename`, { name: 'Calls_It', label: 'Calls it' });
    const [now] = await waiting();
    expect(now!.text).toContain('The automation "Calls it" has stopped');
    expect(await answer(now!)).toEqual([]);
    expect([await accounts('After the call'), await isThere('Lead', id)]).toEqual([1, false]);
  });

  it('stops on a schedule, on a later path and after a wait too, and in one that a deletion sets off', async () => {
    const along = deletes('Lead', baits);
    await flow('Nightly_Tidy', { ...along, start: { ...byHand.start, triggerType: 'Scheduled', schedule: { frequency: 'Daily', startDate: '2020-01-01', startTime: '01:00:00.000Z' } } });
    const path = { ...onTask(byHand).start, connector: undefined, scheduledPaths: [{ name: 'Soon', label: 'Soon', offsetNumber: 1, offsetUnit: 'Minutes', timeSource: 'RecordTriggerEvent', connector: { targetReference: 'Step' } }] };
    await flow('Path_Tidy', { ...along, start: path });
    const waits = { waits: [{ name: 'Wait', label: 'Wait', elementSubtype: 'WaitDuration', waitEvents: [{ name: 'Over', label: 'Over', offset: 1, offsetUnit: 'Minutes', connector: { targetReference: 'Step' } }] }] };
    await flow('Wait_Tidy', { ...along, ...waits, start: { ...path, scheduledPaths: [{ ...path.scheduledPaths[0]!, connector: { targetReference: 'Wait' } }] } });
    await flow('Delete_Tidy', { ...along, start: { ...byHand.start, object: 'Account', triggerType: 'RecordBeforeDelete', recordTriggerType: 'Delete' } });
    const stopped = async (): Promise<readonly string[]> => (await waiting()).map((run) => run.text.split('"')[1]!).sort();

    await later(1);
    await aiBuilds();
    const id = await bait();
    await task();
    await later(2);
    expect(await stopped()).toEqual(['Path Tidy']);
    await later(2);
    expect(await stopped()).toEqual(['Path Tidy', 'Wait Tidy']);
    const { id: account } = await person('POST', '/records/Account', { values: { Name: 'Goes by hand' } });
    await person('DELETE', `/records/Account/${account}`);
    expect(await isThere('Account', account), 'the person\'s own Delete').toBe(false);
    await later(24 * 60);
    expect(await stopped()).toEqual(['Delete Tidy', 'Nightly Tidy', 'Path Tidy', 'Wait Tidy']);
    expect(await isThere('Lead', id)).toBe(true);
    // A yes is for one automation.
    const first = (await waiting()).find((run) => run.text.includes('"Path Tidy"'));
    expect(await answer(first!)).toHaveLength(3);
    expect(await isThere('Lead', id)).toBe(false);
    // One that is deleted doesn't go on, and nobody is asked about it.
    for (const name of ['Wait_Tidy', 'Delete_Tidy']) { await turn(name, null); await person('DELETE', `${D}/flow/${name}`); }
    expect(await stopped()).toEqual(['Nightly Tidy']);
    expect(await answer((await waiting())[0]!, false)).toEqual([]);
  }, 60_000);

  it.skipIf(NO_TEST_POSTGRES)('stops also while a design is being changed: what it goes by could be another thing a moment later', async () => {
    await flow('At_Once', onTask(deletes('Lead', baits)));
    const id = await bait();
    await inTransaction(world.core.db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(4015501)');
      await task();
    });
    const [held] = await waiting();
    expect([held!.text, await isThere('Lead', id)]).toEqual([expect.stringContaining('"At Once"'), true]);
    expect(await answer(held!)).toEqual([]);
    expect(await isThere('Lead', id)).toBe(false);
  });

  it('stops one too that was stored without its id, before there were questions', async () => {
    const wait = { name: 'Wait', label: 'Wait', elementSubtype: 'WaitDuration', waitEvents: [{ name: 'Over', label: 'Over', offset: 1, offsetUnit: 'Minutes', connector: { targetReference: 'Step' } }] };
    await flow('Old_Wait', { ...deletes('Lead', baits), waits: [wait], start: { ...onTask(byHand).start, connector: undefined, scheduledPaths: [{ name: 'Soon', label: 'Soon', offsetNumber: 1, offsetUnit: 'Minutes', timeSource: 'RecordTriggerEvent', connector: { targetReference: 'Wait' } }] } });
    const id = await bait();
    await task();
    await later(2);
    const { rows } = await world.core.systemContext().db.query("UPDATE crm_flow_jobs SET state = state #- '{frames,0,design}' WHERE kind = 'wait' AND state->'frames'->0->>'flow' = 'Old_Wait' RETURNING id");
    expect(rows).toHaveLength(1);
    await aiBuilds();
    await later(2);
    const [held] = await waiting();
    expect([held!.text, await isThere('Lead', id)]).toEqual([expect.stringContaining('"Old Wait"'), true]);
    expect(await answer(held!)).toEqual([]);
    expect(await isThere('Lead', id)).toBe(false);
  });

  it('refuses the save where an error of its own after the deletion could no longer stop it', async () => {
    const own = { name: 'Then', label: 'Stop', customErrorMessages: [{ errorMessage: 'Not this one.', isFieldError: false }] };
    await flow('Stops_After', { ...onTask(deletes('Lead', baits)), recordDeletes: [{ name: 'Step', label: 'Delete', object: 'Lead', ...baits, faultConnector: { targetReference: 'Then' } }], customErrors: [own] });
    const id = await bait();
    await task();
    expect(await isThere('Lead', id)).toBe(false);
    await aiBuilds();
    const other = await bait();
    const answered = await world.call('POST', '/records/Task', { values: { Subject: 'Tidy up' } });
    expect([answered.status, JSON.stringify(answered.body)]).toEqual([400, expect.stringContaining('Switch it off and on again in the App Builder to say yes.')]);
    expect([await isThere('Lead', other), await waiting()]).toEqual([true, []]);
  });
});

describe('before the person\'s own next step', () => {
  it('what keeps a record goes by a formula, a field in it and a text, and they stay', async () => {
    await field('Account', 'Small__c', { type: 'Checkbox', formula: 'NumberOfEmployees < 5' });
    await field('Account', 'Stays__c', { type: 'Checkbox', formula: 'NOT(Small__c)' });
    const [word] = await person('GET', `${D}?kind=text`);
    await flow('Keep_By', keeps({ filterLogic: 'or', filters: [{ field: 'Stays__c', operator: 'EqualTo', value: { booleanValue: true } }, { field: 'Name', operator: 'EqualTo', value: { elementReference: `$Label.${word.name}` } }] }));
    const goesBy = (what: string): RegExp => new RegExp(`^The running automation "Keep By" keeps records from being deleted, and it goes by this ${what}\\.`);
    for (const name of ['Stays__c', 'Small__c']) {
      const { label, body, version } = await person('GET', `${D}/field/Account.${name}`);
      await refused(goesBy('field'), 'PUT', `${D}/field/Account.${name}`, { label, body: { ...body, formula: 'false' }, baseVersion: version });
    }
    await refused(goesBy('text'), 'PUT', `${D}/text/${word.name}`, { label: word.label, body: { ...word.body, value: 'Another word' }, baseVersion: word.version });
    await turn('Keep_By', null);
    await change(ai, 'field', 'Account.Small__c', { formula: 'false' });
  });

  it('an object that the person changed or uses is no longer the AI program\'s own', async () => {
    const why = /An AI program makes one like that only on an object that it made itself and that you haven't changed or used\./;
    const object = (name: string) => ({ name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { type: 'Text', label: 'Name' } });
    for (const name of ['Raft', 'Buoy', 'Dock']) await ai('POST', '/builder/objects', object(name));
    await change(person, 'object', 'Raft__c', { description: 'Ours' });
    await field('Contact', 'Buoy__c', lookup('Buoy__c', 'SetNull', 'Contacts'));
    for (const name of ['Raft', 'Buoy']) await refused(why, 'POST', `/builder/fields/${name}__c`, { name: 'Of__c', label: 'Of', body: { label: 'Of', ...lookup('Lead', 'Cascade', `${name}s`) } });
    await field('Dock__c', 'Of__c', lookup('Lead', 'Cascade', 'Docks'), ai);
  });
});

describe('a run that waits goes on in the automation that it was started in', () => {
  const all = { filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: text('Alder') }] };
  const makes = (name: string) => ({ name, label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: text('Went on') }] });
  const wentOn = async (): Promise<number> => (await person('POST', '/query', { object: 'Account', fields: ['Id'], filters: [{ field: 'Name', operator: 'equals', value: 'Went on' }] })).records.length;

  it('on a screen: not in another one that got its name since then', async () => {
    const screens = { processType: 'Flow', status: 'Active', start: byHand.start, screens: [{ name: 'Step', label: 'Ask', fields: [{ name: 'Word', fieldType: 'InputField', dataType: 'String', fieldText: 'Word' }], connector: { targetReference: 'Then' } }] };
    await flow('Ask', { ...screens, recordCreates: [makes('Then')], recordDeletes: [{ name: 'Not_Now', label: 'Never reached', object: 'Lead', ...by('LastName', text('Nobody')) }] });
    const id = await lead('Bystander');
    const { runId } = await starts('Ask', {});
    await ai('POST', `${D}/flow/Ask/rename`, { name: 'Asks', label: 'Asks' });
    await made('flow', 'Ask', { ...screens, recordDeletes: [{ name: 'Then', label: 'Delete', object: 'Lead', ...all }] }, ai);
    const before = await wentOn();
    expect(await person('POST', `/flows/runs/${runId}/next`, { values: { Word: 'a' } })).toMatchObject({ finished: true });
    expect([await isThere('Lead', id), await wentOn()]).toEqual([true, before + 1]);
  });

  it('for a time: not in another one that got its name since then', async () => {
    const waits = { ...onTask(byHand), waits: [{ name: 'Step', label: 'Wait', elementSubtype: 'WaitDuration', waitEvents: [{ name: 'Over', label: 'Over', offset: 1, offsetUnit: 'Minutes', connector: { targetReference: 'Then' } }] }] };
    const path = { ...onTask(byHand).start, connector: undefined, scheduledPaths: [{ name: 'Soon', label: 'Soon', offsetNumber: 1, offsetUnit: 'Minutes', timeSource: 'RecordTriggerEvent', connector: { targetReference: 'Step' } }] };
    await flow('Later_On', { ...waits, start: path, recordCreates: [makes('Then')] });
    const id = await lead('Bystander');
    await person('POST', '/records/Task', { values: { Subject: 'Start it' } });
    const later = async (minutes: number): Promise<void> => { world.clock.now = new Date(world.clock.now.getTime() + minutes * 60_000); await runJob(world.core, 'scheduled-automations'); };
    await later(2);
    await ai('POST', `${D}/flow/Later_On/rename`, { name: 'Later_Then', label: 'Later' });
    await made('flow', 'Later_On', { ...waits, start: path, recordDeletes: [{ name: 'Then', label: 'Delete', object: 'Lead', ...all }] }, ai);
    const before = await wentOn();
    await later(2);
    expect([await isThere('Lead', id), await wentOn()]).toEqual([true, before + 1]);
  });

  it('and one that starts by itself and deletes keeps its API name, by which the program knows when it ran last', async () => {
    await flow('Nightly', { ...deletes('Lead', by('LastName', text('Nobody'))), start: { ...byHand.start, triggerType: 'Scheduled', schedule: { frequency: 'Daily', startDate: '2020-01-01', startTime: '01:00:00.000Z' } } });
    await refused(/^The running automation "Nightly" would then run in another way/, 'POST', `${D}/flow/Nightly/rename`, { name: 'Every_Night', label: 'Nightly' });
    await ai('POST', `${D}/flow/Nightly/rename`, { label: 'Every night' });
  });
});
