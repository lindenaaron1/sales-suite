import { afterAll, beforeAll, expect, it } from 'vitest';
import { teamWorld, type As, type TeamWorld } from './world.js';

/** What the team keeps under the name of an object or an app ends with it: whatever takes the name later begins like every new one. */
let world: TeamWorld;
let ada: As, a1: As, a2: As;
const erase = async (kind: string, name: string): Promise<void> => {
  const { id } = await ada.good('DELETE', `/builder/designs/${kind}/${name}`);
  await ada.good('POST', `/builder/bin/${id}/erase`, {});
};
const makeObject = (): Promise<unknown> => ada.good('POST', '/builder/objects', { name: 'Berth__c', label: 'Berth', pluralLabel: 'Berths', nameField: { type: 'Text', label: 'Berth Name' } });
const makeApp = (): Promise<unknown> => ada.good('POST', '/builder/designs', { kind: 'app', name: 'Harbor', label: 'Harbor', body: { label: 'Harbor', navType: 'Standard', uiType: 'Lightning', formFactors: ['Large'], tabs: ['Berth__c'] } });

beforeAll(async () => {
  world = await teamWorld();
  [ada, a1, a2] = [world.as('ada'), world.as('a1'), world.as('a2')];
}, 180_000);
afterAll(() => world.close());

it('of an object that is erased: its sharing, its turns and the rights of the roles', async () => {
  const roleOf = async () => (await ada.good('GET', '/team/roles')).roles.find((r: { id: string }) => r.id === 'rep');
  const before = await roleOf();
  await makeObject();
  await ada.good('PUT', '/team/sharing/Berth__c', { sharing: 'edit' });
  await ada.good('PUT', '/team/turns/Berth__c', { newOnes: true, people: [world.id.a1] });
  const { objects, others, program } = before;
  await ada.good('PUT', '/team/roles/rep', { objects: { ...objects, Berth__c: { see: true, create: true, edit: true, delete: true, import: true, export: true } }, others, program });
  const open = await world.make('Berth__c', { Name: 'For all' }, 'b1');
  expect((await a1.call('PATCH', `/records/Berth__c/${open}`, { values: { Name: 'Changed' } })).status).toBe(200);

  await erase('object', 'Berth__c');
  await makeObject();
  const theirs = await world.make('Berth__c', { Name: 'Hers alone' }, 'b1');
  expect((await a1.call('GET', `/records/Berth__c/${theirs}`)).status).toBe(404);
  expect(await ada.good('GET', '/team/turns/Berth__c')).toMatchObject({ people: [] });
  expect(await roleOf()).toEqual(before);
});

it('of an app that is erased: who has it', async () => {
  await makeApp();
  await world.set('a2', { apps: ['Harbor'] });
  const has = async (): Promise<boolean> => (await a2.good('GET', '/apps/own')).some((a: { name: string }) => a.name === 'Harbor');
  expect(await has()).toBe(true);
  await erase('app', 'Harbor');
  await makeApp();
  expect(await has()).toBe(false);
});
