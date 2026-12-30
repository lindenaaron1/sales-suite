import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GiveResult, TurnsView } from '@sales-suite/platform/team-api';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Who a record can go to, by turn or by hand: only somebody who can open it, and the list moves only for what is really given. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld({ wide: true }); }, 180_000);
afterAll(() => world.close());

const ownerOf = async (object: string, id: string): Promise<string> => (await world.as('ada').good('GET', `/records/${object}/${id}?fields=OwnerId`)).values.OwnerId;
const lead = (name: string, owner: Person): Promise<string> => world.make('Lead', { LastName: name, Company: 'Turning Co' }, owner);
const turns = (object: string, people: readonly Person[], newOnes = true) => world.as('ada').call<TurnsView>('PUT', `/team/turns/${object}`, { people: people.map((who) => world.id[who]), newOnes });
const next = async (object: string): Promise<string | null> => (await world.as('ada').good<TurnsView>('GET', `/team/turns/${object}`)).next;
const deal = async (name: string): Promise<string> => (await world.as('ma').good('POST', '/records/Opportunity', { values: { Name: name, StageName: 'Prospecting', CloseDate: '2027-04-30' } })).id;

describe('a list of people who take turns', () => {
  it('takes nobody who can\'t open records of the object, and says who', async () => {
    await world.set('a2', { role: 'lean' });
    const refused = await turns('Opportunity', ['a1', 'a2']);
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ message: "A2 Rep can't open opportunities. Take them off the list, or give their role the right." });
    expect((await turns('Opportunity', ['a1'])).status).toBe(200);
    await world.set('a2', { role: 'rep' });
    expect((await turns('Opportunity', ['a1', 'a2'])).body).toMatchObject({ next: world.id.a1 });
  });

  it('leaves out somebody whose role lost the object later, as it leaves out who was switched off', async () => {
    expect((await turns('Opportunity', ['a1', 'a2'])).status).toBe(200);
    await world.set('a2', { role: 'lean' });
    const made = [await deal('Turn One'), await deal('Turn Two'), await deal('Turn Three')];
    expect(await Promise.all(made.map((id) => ownerOf('Opportunity', id)))).toEqual([world.id.a1, world.id.a1, world.id.a1]);
    expect(await next('Opportunity')).toBe(world.id.a1);
    // Handing a list round on request goes the same way.
    const mine = await world.make('Opportunity', { Name: 'Turn By Hand', StageName: 'Prospecting', CloseDate: '2027-04-30' }, 'ada');
    expect(await world.as('ada').good<GiveResult>('POST', '/team/give-in-turn', { object: 'Opportunity', ids: [mine] })).toMatchObject({ given: 1, by: [{ id: world.id.a1 }] });
    await world.set('a2', { role: 'rep' });
    expect(await ownerOf('Opportunity', await deal('Turn Four'))).toBe(world.id.a2);
    await turns('Opportunity', [], false);
  });

  it('doesn\'t move for records that the person may not give away', async () => {
    await world.as('ada').good('PUT', '/team/sharing/Lead', { sharing: 'edit' });
    expect((await turns('Lead', ['a1', 'a2', 'b1'])).body).toMatchObject({ next: world.id.a1 });
    const [foreign, other, own] = [await lead('Not Mine', 'a1'), await lead('Not Mine Either', 'b1'), await lead('Mine', 'b2')];
    // Everybody may change every lead here, and still only their own are theirs to give.
    expect((await world.as('b2').call('PATCH', `/records/Lead/${foreign}`, { values: { City: 'Jasper' } })).status).toBe(200);
    for (let i = 0; i < 2; i++) expect(await world.as('b2').good<GiveResult>('POST', '/team/give-in-turn', { object: 'Lead', ids: [foreign] })).toMatchObject({ given: 0, refused: 1 });
    expect(await next('Lead')).toBe(world.id.a1);
    expect(await ownerOf('Lead', foreign)).toBe(world.id.a1);
    // Records that are refused take no turn either when one of the person's own is among them.
    expect(await world.as('b2').good<GiveResult>('POST', '/team/give-in-turn', { object: 'Lead', ids: [foreign, other, own] })).toMatchObject({ given: 1, refused: 2, by: [{ id: world.id.a1, records: 1 }] });
    expect(await ownerOf('Lead', own)).toBe(world.id.a1);
    expect(await next('Lead')).toBe(world.id.a2);
    await turns('Lead', [], false);
    await world.as('ada').good('PUT', '/team/sharing/Lead', { sharing: 'private' });
  });
});

describe('a record that is given to somebody', () => {
  it('goes to nobody whose app with the object is off, also when their role sees it', async () => {
    const mine = await lead('For Somebody', 'a1');
    await world.set('a2', { apps: ['App_Builder'] });
    expect((await world.as('a2').call('GET', '/lists/Lead')).status).toBe(404);
    expect(await world.as('a1').good<GiveResult>('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.a2 })).toMatchObject({ given: 0, refused: 1 });
    const saved = await world.as('a1').call('PATCH', `/records/Lead/${mine}`, { values: { OwnerId: world.id.a2 } });
    expect(saved.status).toBe(403);
    expect(JSON.stringify(saved.body)).toContain("This person can't open records of this kind, or doesn't work here any more.");
    expect(await ownerOf('Lead', mine)).toBe(world.id.a1);
    await world.set('a2', { apps: null });
    expect(await world.as('a1').good<GiveResult>('POST', '/team/give', { object: 'Lead', ids: [mine], to: world.id.a2 })).toMatchObject({ given: 1, refused: 0 });
  });
});
