import { expect, it } from 'vitest';
import { serverWorld } from './world.js';

it('a change from an old page is refused also when somebody else saved only a moment before', async () => {
  const world = await serverWorld({ leads: 1 });
  try {
    const id = await world.lead();
    const read = async (): Promise<Record<string, string>> => (await world.call('GET', `/records/Lead/${id}?fields=Title,LastModifiedDate`)).body.values;
    const { LastModifiedDate: lastModified } = await read();
    world.clock.now = new Date(Date.parse(lastModified!) + 40);
    expect((await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Owner' } })).status).toBe(200);
    expect(await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Clerk' }, lastModified })).toMatchObject({ status: 409 });
    expect((await world.call('PATCH', '/records/Lead', { updates: [{ id, values: { Title: 'Clerk' }, lastModified }] })).body.results).toMatchObject([{ id, ok: false, errors: [{ code: 'STALE_RECORD' }] }]);
    expect(await read()).toMatchObject({ Title: 'Owner' });
  } finally {
    await world.close();
  }
}, 180_000);
