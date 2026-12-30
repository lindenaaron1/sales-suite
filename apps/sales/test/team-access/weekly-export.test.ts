import { afterAll, beforeAll, expect, it } from 'vitest';
import { teamWorld, type TeamWorld } from './world.js';

/** The weekly export of all data is an admin's, also for somebody who may change designs. */
let world: TeamWorld;
const D = '/builder/designs';
const setting = { kind: 'setting', name: 'Weekly_Export', label: 'Weekly export', body: { on: true, weekday: 1 } };

beforeAll(async () => {
  world = await teamWorld();
  const { others, program, objects } = (await world.as('ada').good('GET', '/team/roles')).roles.find((r: { id: string }) => r.id === 'manager');
  await world.as('ada').good('PUT', '/team/roles/manager', { objects, others, program: { ...program, builder: true } });
}, 180_000);
afterAll(() => world.close());

it('is switched by nobody else, neither on its page nor as a design', async () => {
  const [ada, ma] = [world.as('ada'), world.as('ma')];
  expect((await ma.call('GET', D + '?kind=setting')).status).toBe(200);
  expect((await ma.call('PUT', '/data/export-schedule', { on: true, weekday: 1 })).status).toBe(403);
  const REFUSED = { status: 403, body: { message: expect.stringContaining('Only an admin') } };
  expect(await ma.call('POST', D, setting)).toMatchObject(REFUSED);
  expect(await ma.ai('POST', D, setting)).toMatchObject(REFUSED);
  await ada.good('PUT', '/data/export-schedule', { on: true, weekday: 1 });
  expect(await ma.call('PUT', `${D}/setting/Weekly_Export`, { ...setting, body: { on: false, weekday: 1 }, baseVersion: 1 })).toMatchObject(REFUSED);
  expect(await ma.call('DELETE', `${D}/setting/Weekly_Export`)).toMatchObject(REFUSED);
  expect(await ada.good('GET', '/data/export-schedule')).toEqual({ on: true, weekday: 1 });
});
