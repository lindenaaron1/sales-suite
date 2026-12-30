import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { personOf } from '../../src/server/http/app.js';
import { SignInFirst } from '../../src/server/team/sign-in-errors.js';
import { teamOf } from '../../src/server/team/state.js';
import { teamWorld, type TeamWorld } from './world.js';

/** A request without a person: one person alone is the owner, in a team nobody stands in for a stranger. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld(); }, 180_000);
afterAll(() => world.close());

describe('a request that nobody signed in for', () => {
  it('is never answered as the owner of a team', async () => {
    const team = await teamOf(world.core.db);
    expect(team.mode).toBe('office');
    await expect(personOf(world.core, { user: null, team })).rejects.toBeInstanceOf(SignInFirst);
    // Where one person works alone it is theirs, as before.
    expect((await personOf(world.core, { user: null, team: { ...team, mode: 'solo' } })).id).toBe(world.me);
    const ada = await world.core.users.byId(world.core.db, world.me);
    expect(await personOf(world.core, { user: ada, team })).toBe(ada);
  });
});
