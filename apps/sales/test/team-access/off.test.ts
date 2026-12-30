import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** The question before a person is switched off and their records go to somebody else. */
let world: TeamWorld;

beforeAll(async () => {
  world = await teamWorld({ wide: true });
  for (const name of ['First', 'Second']) await world.make('Opportunity', { Name: `${name} deal of a1`, StageName: 'Prospecting', CloseDate: '2027-02-01' }, 'a1');
  await world.make('Campaign', { Name: 'Campaign of a1' }, 'a1');
  await world.make('Lead', { LastName: 'Lead of a1', Company: 'Any' }, 'a1');
  // In the recycle bin: goes to the receiver too, and is not counted, as in the number of records a person owns.
  const gone = await world.make('Opportunity', { Name: 'Deleted deal of a1', StageName: 'Prospecting', CloseDate: '2027-02-01' }, 'a1');
  await world.core.platform.records.remove(world.core.systemContext(), 'Opportunity', gone);
  await world.set('a2', { role: 'lean' });
}, 240_000);
afterAll(() => world.close());

const NO_PRIVATE = { privateOnes: 0, saidOfPrivate: null };
const asked = (who: Person, from: Person, to: Person) => world.as(who).call('GET', `/team/people/${world.id[from]}/closed-to/${world.id[to]}`);

describe('the records of a person who is switched off', () => {
  it('are counted by what the receiver can\'t open, and it is said before the button is pressed', async () => {
    expect((await asked('ada', 'a1', 'a2')).body).toEqual({ records: 2, said: "A2 Rep can't open opportunities: 2 records will belong to somebody who can't see them.", ...NO_PRIVATE });
    expect((await asked('ada', 'a1', 'b1')).body).toEqual({ records: 0, said: null, ...NO_PRIVATE });
    // Somebody whose app with the objects is off opens none of them.
    await world.set('b2', { apps: [] });
    const none = (await asked('ada', 'a1', 'b2')).body;
    expect(none.records).toBe(4);
    expect(none.said).toMatch(/^B2 Rep can't open campaigns, leads and opportunities: 4 records will belong to somebody who can't see them\.$/);
    await world.set('b2', { apps: null });
    await world.make('Opportunity', { Name: 'Third deal of a1', StageName: 'Prospecting', CloseDate: '2027-02-01' }, 'a1');
    await world.set('a2', { role: 'rep' });
    expect((await asked('ada', 'a1', 'a2')).body).toEqual({ records: 0, said: null, ...NO_PRIVATE });
  });

  it('are counted for an admin only, and for people of the team', async () => {
    for (const who of ['ma', 'a1', 'des'] as const) expect([who, (await asked(who, 'a1', 'a2')).status]).toEqual([who, 403]);
    const never = `${world.id.a1.slice(0, 3)}000000000000ZZZ`;
    expect((await world.as('ada').call('GET', `/team/people/${never}/closed-to/${world.id.a2}`)).status).toBe(404);
    expect((await world.as('ada').call('GET', `/team/people/${world.id.a1}/closed-to/${never}`)).status).toBe(404);
  });
  it('names the private notes and events that the receiver could then read', async () => {
    await world.set('a2', { role: 'rep' });
    const on = await world.make('Account', { Name: 'Account of a1' }, 'a1');
    const at = { StartDateTime: '2027-02-09T15:00:00.000Z', EndDateTime: '2027-02-09T16:00:00.000Z' };
    const made = async (object: string, values: Record<string, unknown>): Promise<string> => (await world.as('a1').good<{ id: string }>('POST', `/records/${object}`, { values })).id;
    const note = (title: string, more: Record<string, unknown>): Promise<string> => made('Note', { Title: title, Body: 'Between us', ...more });
    const [shared, closed, loose] = [await note('Private and shared', { ParentId: on, IsPrivate: true }), await note('Private', { ParentId: on, IsPrivate: true }), await note('On no record', {})];
    const visit = await made('Event', { Subject: 'Private visit', ...at, IsPrivate: true });
    // Not private: for everybody who sees the account. And one in the recycle bin, which is not counted, as nothing there is.
    await note('For everybody', { ParentId: on });
    await made('Event', { Subject: 'Open visit', ...at, WhatId: on });
    // Nor is a note on a record that the receiver doesn't see now: it comes with that record, and nobody marked it private.
    await note('On a lead of a1', { ParentId: await world.make('Lead', { LastName: 'Quiet lead', Company: 'Any' }, 'a1') });
    await world.as('a1').good('DELETE', `/records/Note/${await note('Private and deleted', { ParentId: on, IsPrivate: true })}`);

    expect((await asked('ada', 'a1', 'a2')).body).toEqual({ records: 0, said: null, privateOnes: 4, saidOfPrivate: '4 private events and notes go to A2 Rep, who can then read them.' });
    // The manager above reads none of them now either.
    expect((await asked('ada', 'a1', 'ma')).body).toMatchObject({ privateOnes: 4 });
    // What the receiver reads already is not in the number: a note shared with them, an event they are invited to.
    await world.as('a1').good('PUT', `/notes/${shared}/shares`, { people: [{ id: world.id.b1, mayEdit: false }] });
    expect((await asked('ada', 'a1', 'b1')).body).toMatchObject({ privateOnes: 3, saidOfPrivate: '3 private events and notes go to B1 Rep, who can then read them.' });
    await world.make('EventRelation', { EventId: visit, RelationId: world.id.b1 });
    expect((await asked('ada', 'a1', 'b1')).body).toMatchObject({ privateOnes: 2, saidOfPrivate: '2 private notes go to B1 Rep, who can then read them.' });
    await world.as('a1').good('PATCH', `/records/Note/${closed}`, { values: { IsPrivate: false } });
    expect((await asked('ada', 'a1', 'b1')).body).toMatchObject({ privateOnes: 1, saidOfPrivate: '1 private note goes to B1 Rep, who can then read it.' });
    // An admin reads all of them now. And somebody whose role opens no notes will not read them then: those are in the other sentence.
    expect((await asked('ada', 'a1', 'ada')).body).toMatchObject({ privateOnes: 0, saidOfPrivate: null });
    const all = { see: true, create: true, edit: true, delete: true, import: false, export: false };
    await world.as('ada').good('PUT', '/team/roles/lean', { objects: { note: { ...all, see: false, create: false, edit: false, delete: false } }, others: all, program: { builder: false, reports: true, transfer: false } });
    await world.set('b2', { role: 'lean' });
    const told = (await asked('ada', 'a1', 'b2')).body;
    expect([told.privateOnes, told.saidOfPrivate]).toEqual([1, '1 private event goes to B2 Rep, who can then read it.']);
    expect(told.said).toMatch(/^B2 Rep can't open notes: 5 records /);
    await world.set('b2', { role: 'rep' });

    // And so it is: once a1 is switched off and a2 has the records, a2 reads what was said, and b2 still doesn't.
    expect(await Promise.all([shared, loose].map(async (id) => (await world.as('a2').call('GET', `/records/Note/${id}`)).status))).toEqual([404, 404]);
    expect((await asked('ada', 'a1', 'a2')).body).toMatchObject({ privateOnes: 3 });
    await world.as('ada').good('POST', `/team/people/${world.id.a1}/off`, { giveTo: world.id.a2 });
    expect(await Promise.all([[shared, 'Note'], [loose, 'Note'], [visit, 'Event']].map(async ([id, object]) => (await world.as('a2').call('GET', `/records/${object}/${id}`)).status))).toEqual([200, 200, 200]);
    expect((await world.as('b2').call('GET', `/records/Note/${loose}`)).status).toBe(404);
  });
});
