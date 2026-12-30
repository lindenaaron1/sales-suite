import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowScreenView, WaitingRun } from '@sales-suite/platform/api';
import { runJob } from '../../src/jobs/jobs.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { makeAiKey } from '../../src/server/team/ai-keys.js';
import { PORT } from '../server/world.js';
import { teamWorld, type As, type Person, type TeamWorld } from './world.js';

/** What a team changes about the questions before an automation deletes, and about what an AI program may change. */
let world: TeamWorld;
let ada: As, ma: As, a1: As, a2: As;
const D = '/builder/designs';
const by = (field: string, stringValue: string) => ({ filterLogic: 'and', filters: [{ field, operator: 'EqualTo', value: { stringValue } }] });
const byHand = { processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: { targetReference: 'Step' } } };
const onTask = { ...byHand.start, object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create' };
const deletes = (object: string, which: object, more: object = {}) => ({ ...byHand, recordDeletes: [{ name: 'Step', label: 'Delete', object, ...which }], ...more });
const flow = async (name: string, body: object): Promise<void> => {
  await ada.good('POST', D, { kind: 'flow', name, label: name.replaceAll('_', ' '), body });
  await ada.good('POST', `${D}/flow/${name}/activate`, { version: 1 });
};
let spots = 0;
/** A change of an AI program that has nothing to do with any automation. */
const aiBuilds = async (whose: As = ada): Promise<void> => {
  spots += 1;
  const made = await whose.ai('POST', D, { kind: 'button', name: `Lead.Spot_${spots}`, label: 'Spot', body: { masterLabel: 'Spot', displayType: 'button', linkType: 'url', openType: 'replace', url: 'https://example.com/' } });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
};
const starts = (who: As, name: string, more: object = {}): Promise<FlowScreenView> => who.good('POST', `/flows/${name}/start`, { recordId: null, ...more });
const isThere = async (object: string, id: string): Promise<boolean> => (await ada.call('GET', `/records/${object}/${id}`)).status === 200;
const lead = (LastName: string, owner: Person, Company = 'Bait Works'): Promise<string> => world.make('Lead', { LastName, Company, Status: 'Open - Not Contacted' }, owner);
const linesOf = ({ question }: FlowScreenView): readonly string[] => question!.text.split('\n');

beforeAll(async () => {
  world = await teamWorld();
  [ada, ma, a1, a2] = (['ada', 'ma', 'a1', 'a2'] as const).map((who) => world.as(who)) as [As, As, As, As];
  await flow('Clear_Leads', deletes('Lead', by('Company', 'Bait Works')));
  await flow('Clear_Tasks', deletes('Task', by('Subject', 'Call the harbour')));
  await aiBuilds();
}, 180_000);
afterAll(() => world.close());

describe('the question at the screen', () => {
  it('names the records that the person can open, and only counts the others', async () => {
    const account = await world.make('Account', { Name: 'Open to all' }, 'a1');
    // Whoever deletes the task sets off an automation of the program, which reaches everything.
    await flow('After_Task', { ...deletes('Lead', by('Company', 'Hidden Works')), start: { ...onTask, triggerType: 'RecordBeforeDelete', recordTriggerType: 'Delete' } });
    const own = await lead('Own', 'a1', 'Hidden Works');
    const hidden = [await lead('Secret One', 'b1', 'Hidden Works'), await lead('Secret Two', 'b2', 'Hidden Works')];
    const task = await world.make('Task', { Subject: 'Call the harbour', WhatId: account }, 'a1');

    const asked = await starts(a1, 'Clear_Tasks');
    const lines = linesOf(asked);
    expect(lines.slice(0, 4).sort()).toEqual(['1 Lead: "Own"', '1 Task: "Call the harbour"', '2 records that you can\'t open', 'This deletes']);
    for (const secret of ['Secret', ...hidden]) expect(JSON.stringify(asked)).not.toContain(secret);
    expect([await isThere('Task', task), await isThere('Lead', hidden[0]!)]).toEqual([true, true]);
    // An admin opens them all.
    expect(linesOf(await starts(ada, 'Clear_Tasks')).slice(0, 3).sort()).toEqual(['1 Task: "Call the harbour"', '3 Leads: "Own", "Secret One", "Secret Two"', 'This deletes']);

    // The yes still stands for exactly these records: with one hidden record more it is asked again.
    hidden.push(await lead('Secret Three', 'b1', 'Hidden Works'));
    const again = await starts(a1, 'Clear_Tasks', { confirmed: asked.question!.confirmed });
    expect(linesOf(again)).toContain('3 records that you can\'t open');
    expect(await starts(a1, 'Clear_Tasks', { confirmed: again.question!.confirmed })).toMatchObject({ finished: true });
    for (const id of [own, ...hidden]) expect(await isThere('Lead', id)).toBe(false);
    await ada.good('POST', `${D}/flow/After_Task/activate`, { version: null });
  }, 60_000);

  it('doesn\'t tell whether a record is among them whose id a person only names', async () => {
    await ada.good('POST', D, { kind: 'button', name: 'Lead.Clear', label: 'Clear', body: { masterLabel: 'Clear', displayType: 'button', linkType: 'url', openType: 'replace', url: '/flow/Clear_Tasks' } });
    const mine = await lead('Mine', 'a1', 'Elsewhere');
    const theirs = await lead('Theirs', 'b1', 'Elsewhere');
    await world.make('Task', { Subject: 'Call the harbour' }, 'a1');
    const NOT_AMONG = 'The record that is open is not among them.';
    const from = (record: string) => starts(a1, 'Clear_Tasks', { place: { kind: 'button', name: 'Lead.Clear', record } });
    expect(linesOf(await from(mine))).toContain(NOT_AMONG);
    expect(linesOf(await from(theirs))).not.toContain(NOT_AMONG);
  });

  it('only counts a field that is hidden from the person, and new records of an object that they don\'t see', async () => {
    await ada.good('POST', '/builder/fields/Account', { name: 'Quiet__c', label: 'Quiet', body: { label: 'Quiet', type: 'Text', length: 20, access: { rep: 'hidden' } } });
    const { objects, others, program } = (await ada.good('GET', '/team/roles')).roles.find((r: { id: string }) => r.id === 'rep');
    await ada.good('PUT', '/team/roles/rep', { objects: { ...objects, Campaign: { see: false } }, others, program });
    await world.make('Account', { Name: 'To write' }, 'a1');
    await flow('Writes_Quiet', {
      ...byHand, recordUpdates: [{ name: 'Step', label: 'Write', object: 'Account', ...by('Name', 'To write'), inputAssignments: [{ field: 'Quiet__c', value: { stringValue: 'x' } }, { field: 'Description', value: { stringValue: 'y' } }] }],
    });
    // An automation that the save sets off reaches everything.
    await flow('Makes_Campaign', {
      ...byHand, start: { ...byHand.start, object: 'Account', triggerType: 'RecordAfterSave', recordTriggerType: 'Update' },
      recordCreates: [{ name: 'Step', label: 'Make', object: 'Campaign', inputAssignments: [{ field: 'Name', value: { stringValue: 'New' } }] }],
    });
    const first = await starts(a1, 'Writes_Quiet');
    expect(first.question, JSON.stringify(first)).toBeDefined();
    const asked = linesOf(first);
    expect(asked).toEqual(expect.arrayContaining(['Fields of Accounts that it writes: "Description", 1 that you can\'t see', '1 new record that you can\'t open']));
    expect(asked.join()).not.toMatch(/"Quiet"|Campaign/);
    expect(linesOf(await starts(ada, 'Writes_Quiet'))).toEqual(expect.arrayContaining(['Fields of Accounts that it writes: "Description", "Quiet"', '1 new Campaign']));
    await ada.good('PUT', '/team/roles/rep', { objects, others, program });
    await ada.good('POST', `${D}/flow/Makes_Campaign/activate`, { version: null });
  });

  it('is answered by the one who was asked: the yes of somebody else is none, for deletions and for changes', async () => {
    const task = await world.make('Task', { Subject: 'Call the harbour' }, 'a1');
    const asked = await starts(ma, 'Clear_Tasks');
    expect((await starts(a1, 'Clear_Tasks', { confirmed: asked.question!.confirmed })).question).toBeDefined();
    expect((await starts(ada, 'Clear_Tasks', { confirmed: asked.question!.confirmed })).question).toBeDefined();
    expect(await isThere('Task', task)).toBe(true);
    expect(await starts(ma, 'Clear_Tasks', { confirmed: asked.question!.confirmed })).toMatchObject({ finished: true });

    await flow('Mark_Accounts', { ...byHand, recordUpdates: [{ name: 'Step', label: 'Mark', object: 'Account', ...by('Name', 'To mark'), inputAssignments: [{ field: 'Description', value: { stringValue: 'Marked' } }] }] });
    await ada.good('POST', D, { kind: 'button', name: 'Lead.Mark', label: 'Mark', body: { masterLabel: 'Mark', displayType: 'button', linkType: 'url', openType: 'replace', url: '/flow/Mark_Accounts' } });
    await world.make('Account', { Name: 'To mark' }, 'a1');
    const place = { place: { kind: 'button', name: 'Lead.Mark' } };
    const { question } = await starts(ma, 'Mark_Accounts', place);
    expect(question!.text).toContain('Fields of Accounts that it writes: "Description"');
    await starts(ma, 'Mark_Accounts', { ...place, confirmed: question!.confirmed });
    expect(await starts(ma, 'Mark_Accounts', place), 'the same person is not asked again').toMatchObject({ finished: true });
    expect((await starts(a1, 'Mark_Accounts', place)).question, 'somebody else is').toBeDefined();
  });
});

describe('what runs with nobody at the screen', () => {
  const waiting = (who: As = ada): Promise<readonly WaitingRun[]> => who.good('GET', '/flows/waiting');

  it('waits for an admin, and nobody else sees it, answers it or says yes to it in another way', async () => {
    await ada.good('PUT', '/team/roles/manager', { objects: {}, others: { see: true, create: true, edit: true, delete: true, import: true, export: true }, program: { builder: true, reports: true, transfer: true } });
    await flow('Tidy', { ...deletes('Lead', by('Company', 'Bait Works')), start: onTask });
    await aiBuilds();
    const doomed = await lead('Doomed', 'b1');
    const { id: flowId } = await ada.good('GET', `${D}/flow/Tidy`);
    const add = (): Promise<unknown> => a1.good('POST', '/records/Task', { values: { Subject: 'Set it off' } });
    await add();
    expect(await isThere('Lead', doomed)).toBe(true);
    const [held] = await waiting();
    expect(held!.text).toContain('1 Lead: "Doomed"');

    // Neither a rep nor somebody who may build.
    for (const who of [a1, ma]) {
      expect((await who.call('GET', '/flows/waiting')).status).toBe(403);
      expect((await who.call('POST', '/flows/waiting', { ...held, goOn: true })).status).toBe(403);
      for (const key of [`runs-alone:${flowId}`, `allowed:${flowId}`]) expect((await who.call('PUT', '/settings', { key, value: 2_000_000_000 })).status, key).toBe(400);
    }
    expect((await ada.ai('GET', '/flows/waiting')).status).toBe(403);
    expect((await ada.ai('POST', '/flows/waiting', { ...held, goOn: true })).status).toBe(403);
    await add();
    expect(await isThere('Lead', doomed)).toBe(true);

    await ada.good('POST', '/flows/waiting', { ...(await waiting())[0], goOn: true });
    await world.core.background.idle();
    expect([await isThere('Lead', doomed), await waiting()]).toEqual([false, []]);
  }, 60_000);

  it('goes on once a builder has switched it on again, and stops after a change through anybody\'s key, also one that keeps quiet about being an AI', async () => {
    const off = (who: As, version: number | null): Promise<unknown> => who.good('POST', `${D}/flow/Tidy/activate`, { version });
    const add = async (): Promise<string> => { const id = await lead('Next', 'b1'); await a1.good('POST', '/records/Task', { values: { Subject: 'Set it off' } }); return id; };
    await aiBuilds();
    await off(ma, null);
    await off(ma, 1);
    expect(await isThere('Lead', await add()), 'switched on by a builder').toBe(false);
    await aiBuilds(ma);
    const stays = await add();
    expect(await isThere('Lead', stays), 'after the AI of a manager').toBe(true);

    // With a key and without the word that it is an AI: it is one all the same, and can't switch it on.
    const { key } = await makeAiKey(world.core.db, world.id.ma, 'Quiet', world.clock.now);
    const quiet = { authorization: `Bearer ${key}` };
    const activate = (headers: Record<string, string>) => world.asSent('POST', `${D}/flow/Tidy/activate`, { version: 1 }, headers);
    expect((await activate(quiet)).status).toBe(403);
    // Nor with the session of the same person beside it, whichever of the two is meant.
    expect((await activate({ ...quiet, ...await world.pageOf('ma') })).status).toBe(401);
    expect((await activate({ ...await world.pageOf('ma'), 'x-ai': '1' })).status).toBe(401);
    // What it changes without the word counts as a change of an AI.
    await off(ma, null);
    await off(ma, 1);
    const made = await world.asSent('POST', D, { kind: 'button', name: 'Lead.Quiet', label: 'Quiet', body: { masterLabel: 'Quiet', displayType: 'button', linkType: 'url', openType: 'replace', url: 'https://example.com/' } }, quiet);
    expect(made.status).toBe(200);
    expect(await isThere('Lead', await add())).toBe(true);
    await runJob(world.core, 'scheduled-automations');
    expect(await isThere('Lead', stays)).toBe(true);
  }, 60_000);
});

describe('an AI program with the key of an admin', () => {
  it('reaches nothing that is about the team', async () => {
    const quiet = { authorization: `Bearer ${(await makeAiKey(world.core.db, world.id.ada, 'Quiet', world.clock.now)).key}` };
    const ofTeam = allRoutes(world.core).filter(({ path }) => path.startsWith('/team/'));
    expect(ofTeam.length).toBeGreaterThan(25);
    for (const { method, path } of ofTeam) {
      const at = path.replace(':object', 'Lead').replace(':id', world.id.a1);
      expect((await world.asSent(method, at, method === 'GET' ? undefined : {}, quiet)).status, `${method} ${path}`).toBe(403);
    }
    for (const [method, path] of [['GET', 'state'], ['POST', 'sign-in'], ['POST', 'second-step'], ['POST', 'sign-out'], ['PUT', 'password'], ['POST', 'invitation'], ['POST', 'invitation/look'], ['POST', 'claim'], ['POST', 'authenticator'], ['POST', 'authenticator/confirm'], ['POST', 'recovery-codes']] as const) {
      const answer = await world.app.inject({ method, url: `/api/team/${path}`, headers: { host: `127.0.0.1:${PORT}`, ...quiet }, ...(method === 'GET' ? {} : { payload: {} }) });
      expect(answer.statusCode, path).toBe(403);
    }
  });

  it('changes nothing of a person, also not through their record', async () => {
    const { key } = await makeAiKey(world.core.db, world.id.ada, 'Records', world.clock.now);
    await ada.good('PUT', '/ai', { mode: 'records' });
    for (const values of [{ Username: 'other' }, { IsActive: false }, { Title: 'Boss' }]) {
      expect((await world.asSent('PATCH', `/records/User/${world.id.a1}`, { values }, { authorization: `Bearer ${key}` })).status).not.toBe(200);
    }
    await ada.good('PUT', '/ai', { mode: 'build' });
  });

  it('leaves who may see and change a field as it is, whatever way it takes', async () => {
    const field = (name: string, body: object) => ({ name, label: name.replace('__c', ''), body: { label: name.replace('__c', ''), type: 'Text', length: 40, ...body } });
    await ada.good('POST', '/builder/fields/Account', field('Secret__c', { access: { rep: 'hidden', manager: 'readonly' } }));
    const at = `${D}/field/Account.Secret__c`;
    const now = await ada.good('GET', at);
    const id = await world.make('Account', { Name: 'Kept', Secret__c: 'Nobody knows' }, 'a1');
    const seen = async (): Promise<unknown> => (await a1.good('GET', `/records/Account/${id}`)).values.Secret__c;
    expect(await seen()).toBeUndefined();
    const refused = { status: 403, body: { error: expect.stringMatching(/who may see or change/) } };
    const { access: _, ...open } = now.body;
    for (const body of [open, { ...now.body, access: {} }, { ...now.body, access: { rep: 'readonly' } }, { ...now.body, access: { rep: 'hidden' } }]) {
      expect(await ada.ai('PUT', at, { label: now.label, body, baseVersion: now.version }), JSON.stringify(body['access'])).toMatchObject(refused);
    }
    // Other words are no matter; a new field may be closed from the start.
    await ada.ai('PUT', at, { label: 'Hidden', body: { ...now.body, label: 'Hidden' }, baseVersion: now.version }).then(({ status }) => expect(status).toBe(200));
    expect((await ada.ai('POST', '/builder/fields/Account', field('Closed__c', { access: { rep: 'hidden' } }))).status).toBe(200);
    // Nor by going back to a version from before the person closed it.
    await ada.good('POST', '/builder/fields/Account', field('Later__c', {}));
    const later = await ada.good('GET', `${D}/field/Account.Later__c`);
    await ada.good('PUT', `${D}/field/Account.Later__c`, { label: later.label, body: { ...later.body, access: { rep: 'hidden' } }, baseVersion: later.version });
    expect(await ada.ai('POST', `${D}/field/Account.Later__c/restore`, { version: later.version })).toMatchObject(refused);
    expect(await ada.ai('DELETE', at)).toMatchObject(refused);
    expect(await seen()).toBeUndefined();
  }, 60_000);

  it('neither takes the owners off the records of an object nor makes one without', async () => {
    await ada.good('POST', '/builder/objects', { name: 'Room__c', label: 'Room', pluralLabel: 'Rooms', nameField: { type: 'Text', label: 'Room Name' } });
    const id = await world.make('Room__c', { Name: 'Hers' }, 'b1');
    const now = await ada.good('GET', `${D}/object/Room__c`);
    const closed = await ada.ai('PUT', `${D}/object/Room__c`, { label: now.label, body: { ...now.body, hasOwner: false }, baseVersion: now.version });
    expect([400, 403]).toContain(closed.status);
    expect((await a1.call('GET', `/records/Room__c/${id}`)).status).toBe(404);
    const fresh = await ada.ai('POST', D, { kind: 'object', name: 'Loose__c', label: 'Loose', body: { ...now.body, fullName: 'Loose__c', label: 'Loose', pluralLabel: 'Loose', hasOwner: false } });
    expect([400, 403], JSON.stringify(fresh.body)).toContain(fresh.status);
    expect((await ada.call('GET', `${D}/object/Loose__c`)).status).toBe(404);
  });

  it('opens no object for somebody who doesn\'t have its app', async () => {
    const make = async (name: string, tabs: readonly string[]): Promise<void> => {
      await ada.good('POST', D, { kind: 'app', name, label: name, body: { label: name, navType: 'Standard', uiType: 'Lightning', formFactors: ['Large'], tabs } });
    };
    await ada.good('POST', '/builder/objects', { name: 'Desk__c', label: 'Desk', pluralLabel: 'Desks', nameField: { type: 'Text', label: 'Desk Name' } });
    await make('Offices', ['Desk__c']);
    await make('Garden', []);
    const id = await world.make('Desk__c', { Name: 'By the window' }, 'a2');
    const opens = async (): Promise<number> => (await a2.call('GET', `/records/Desk__c/${id}`)).status;
    await world.set('a2', { apps: ['Garden'] });
    expect(await opens()).toBe(404);
    const garden = await ada.good('GET', `${D}/app/Garden`);
    const more = { label: garden.label, body: { ...garden.body, tabs: ['Desk__c'] }, baseVersion: garden.version };
    expect(await ada.ai('PUT', `${D}/app/Garden`, more)).toMatchObject({ status: 403, body: { error: expect.stringMatching(/Desk/) } });
    expect(await opens()).toBe(404);
    expect((await ada.call('PUT', `${D}/app/Garden`, more)).status).toBe(200);
    expect(await opens()).toBe(200);
    // People keep their app under its new name, and get none that takes the old one.
    await ada.good('POST', `${D}/app/Garden/rename`, { name: 'Yard', label: 'Yard' });
    expect(await opens()).toBe(200);
    await world.set('a2', { apps: null });
  }, 60_000);
});
