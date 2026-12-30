import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { switchOff } from '../../src/server/team/people.js';
import { teamWorld, type Person, type TeamWorld } from './world.js';

// Only a server with several connections shows these: TEST_DATABASE_URL=postgres://postgres:…@localhost:<port>/postgres
describe.skipIf(NO_TEST_POSTGRES)('a record given to somebody at the moment they are switched off', () => {
  let world: TeamWorld;
  beforeAll(async () => { world = await teamWorld(); }, 240_000);
  afterAll(() => world?.close());

  const ownerOf = async (lead: string): Promise<unknown> => (await world.core.db.query<{ ownerid: string }>('SELECT ownerid FROM o_lead WHERE id = $1', [lead])).rows[0]!.ownerid;
  const pageOf = async (who: Person) => world.core.platform.context((await world.core.users.byId(world.core.db, world.id[who]))!, 'page');
  const soon = (ms: number): Promise<'waits'> => new Promise((done) => { setTimeout(() => done('waits'), ms); });

  it('goes on with their other records to whoever gets them, when the gift was first', async () => {
    const { core, id } = world;
    const lead = await world.make('Lead', { LastName: 'Given first', Company: 'Any' }, 'a1');
    let [checked, go] = [(): void => undefined, (): void => undefined];
    const [reached, held] = [new Promise<void>((done) => { checked = done; }), new Promise<void>((done) => { go = done; })];
    // The save has asked whether the receiver works here, and has not ended yet.
    const save = core.platform.records.transaction(await pageOf('a1'), async (tx) => {
      await core.platform.records.update(tx, 'Lead', lead, { OwnerId: id.a2 });
      checked();
      await held;
    });
    await reached;
    const off = switchOff(core, id.a2, id.b1, { id: id.ada, name: 'Ada Admin', address: null });
    const first = await Promise.race([off.then(() => 'done'), soon(700)]);
    go();
    await Promise.all([save, off]);
    expect([first, await ownerOf(lead)]).toEqual(['waits', id.b1]);
  });

  it('is refused when the switch was first', async () => {
    const { core, id } = world;
    await world.set('a2', { state: 'active' });
    const lead = await world.make('Lead', { LastName: 'Given second', Company: 'Any' }, 'a1');
    let [switched, go] = [(): void => undefined, (): void => undefined];
    const [reached, held] = [new Promise<void>((done) => { switched = done; }), new Promise<void>((done) => { go = done; })];
    const off = core.db.transaction(async (tx) => {
      await tx.query("UPDATE team_people SET state = 'off' WHERE user_id = $1", [id.a2]);
      switched();
      await held;
    });
    await reached;
    const save = core.platform.records.update(await pageOf('a1'), 'Lead', lead, { OwnerId: id.a2 }).then(() => 'saved', (error: Error) => JSON.stringify((error as { errors?: unknown }).errors ?? error.message));
    const first = await Promise.race([save, soon(700)]);
    go();
    await off;
    expect([first, await save, await ownerOf(lead)]).toEqual(['waits', expect.stringContaining("This person can't open records of this kind, or doesn't work here any more."), id.a1]);
  });
});
