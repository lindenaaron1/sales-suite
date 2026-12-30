import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RolesView, TurnsView } from '@sales-suite/platform/team-api';
import { teamWorld, type TeamWorld } from './world.js';

/** What only an admin changes is asked again inside the change itself: a request that was let in as an admin's may come too late. */
let world: TeamWorld;

beforeAll(async () => {
  world = await teamWorld();
  await world.set('ma', { role: 'admin' });
}, 180_000);
afterAll(() => world.close());

/** Sends a request as `ma`, who is an admin when it comes in and a manager again before its change begins. */
async function tooLate(method: string, path: string, body: unknown) {
  const { records } = world.core.platform;
  const real = records.transaction.bind(records) as (...given: unknown[]) => Promise<unknown>;
  let fired = 0;
  const spy = vi.spyOn(records, 'transaction').mockImplementationOnce((async (...given: unknown[]) => {
    fired += 1;
    await world.set('ma', { role: 'manager' });
    return real(...given);
  }) as never);
  try {
    const answer = await world.as('ma').call(method, path, body);
    expect(fired, 'the request came as far as its change').toBe(1);
    return answer;
  } finally {
    spy.mockRestore();
    await world.set('ma', { role: 'admin' });
  }
}

const NOT_AN_ADMIN = { status: 403, body: { message: 'Only an admin can do this.' } };
const REP = { objects: {}, others: { see: true, create: true, edit: true, delete: true, import: false, export: false }, program: { builder: false, reports: true, transfer: false } };

describe('somebody who stopped being an admin while their request was under way', () => {
  it('changes no role, no sharing and no turns, and nothing is written down', async () => {
    const before: RolesView = await world.as('ada').good('GET', '/team/roles');
    const turns: TurnsView = await world.as('ada').good('GET', '/team/turns/Lead');
    await world.written();

    const all = { ...REP, others: { ...REP.others, export: true } };
    expect(await tooLate('PUT', '/team/roles/rep', all)).toMatchObject(NOT_AN_ADMIN);
    expect(await tooLate('PUT', '/team/sharing/Lead', { sharing: 'edit' })).toMatchObject(NOT_AN_ADMIN);
    expect(await tooLate('PUT', '/team/turns/Lead', { people: [world.id.a1, world.id.a2], newOnes: true })).toMatchObject(NOT_AN_ADMIN);

    expect(await world.as('ada').good('GET', '/team/roles')).toEqual(before);
    expect(await world.as('ada').good('GET', '/team/turns/Lead')).toEqual(turns);
    expect(await world.written()).toEqual([]);

    // The same three requests of somebody who is still an admin go through.
    expect((await world.as('ma').call('PUT', '/team/sharing/Lead', { sharing: 'edit' })).status).toBe(200);
    expect((await world.as('ma').call('PUT', '/team/sharing/Lead', { sharing: 'private' })).status).toBe(200);
    expect((await world.as('ma').call('PUT', '/team/roles/rep', REP)).status).toBe(200);
    expect((await world.as('ma').call('PUT', '/team/turns/Lead', { people: [], newOnes: false })).status).toBe(200);
  });
});
