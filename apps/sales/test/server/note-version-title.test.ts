import { expect, it } from 'vitest';
import { serverWorld } from './world.js';

it('an earlier version of a note comes back with its title, not only with its text', async () => {
  const world = await serverWorld();
  try {
    const id = (await world.call('POST', '/records/Note', { values: { Title: 'First title', Body: '<p>First text</p>' } })).body.id as string;
    world.clock.now = new Date(world.clock.now.getTime() + 20 * 60_000);
    expect((await world.call('PATCH', `/records/Note/${id}`, { values: { Title: 'Second title', Body: '<p>Second text</p>' } })).status).toBe(200);
    const [, first] = (await world.call('GET', `/notes/${id}/versions`)).body as { id: string }[];
    world.clock.now = new Date(world.clock.now.getTime() + 60_000);
    expect((await world.call('POST', `/notes/${id}/versions/${first!.id}/restore`)).status).toBe(200);
    expect((await world.call('GET', `/records/Note/${id}?fields=Title,Body`)).body.values).toMatchObject({ Title: 'First title', Body: '<p>First text</p>' });
  } finally {
    await world.close();
  }
}, 180_000);
