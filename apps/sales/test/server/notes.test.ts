import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import { forgetErasedNotes } from '../../src/server/notes/versions.js';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld({ leads: 2 });
}, 180_000);
afterAll(() => world.close());

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40, 1)]);
const later = (minutes: number): void => { world.clock.now = new Date(world.clock.now.getTime() + minutes * 60_000); };
const write = async (values: RecordValues): Promise<string> => {
  const answer = await world.call('POST', '/records/Note', { values });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.id;
};
const change = (id: string, values: RecordValues) => world.call('PATCH', `/records/Note/${id}`, { values });
const statusOf = async (path: string): Promise<number> => (await world.call('GET', path)).status;

describe('a note on records', () => {
  it('shows on every one of them, stays when one goes, and is there without any', async () => {
    const [a, b] = [await world.lead(), await world.lead(1)];
    const id = await write({ Title: 'Two leads, one note' });
    const put = (recordIds: string[]) => world.call('PUT', `/notes/${id}/records`, { recordIds });
    const on = async (lead: string): Promise<string[]> =>
      (await world.call('POST', '/query', { object: 'Note', fields: ['Title'], filters: [{ field: 'Title', operator: 'startsWith', value: 'Two' }, { field: 'ParentId', operator: 'equals', value: lead }] })).body.records.map((r: { id: string }) => r.id);

    expect((await put([a])).body).toMatchObject({ writer: 'Owner', records: [{ object: 'Lead', id: a }] });
    expect([await on(a), await on(b)]).toEqual([[id], []]);
    expect((await put([a, b])).body.records.map((r: { id: string }) => r.id).sort()).toEqual([a, b].sort());
    expect([await on(a), await on(b)]).toEqual([[id], [id]]);

    expect((await world.call('DELETE', `/records/Lead/${b}`)).status).toBe(200);
    expect((await world.call('GET', `/notes/${id}`)).body.records.map((r: { id: string }) => r.id)).toEqual([a]);
    expect((await put([])).body).toMatchObject({ records: [] });
    expect(await on(a)).toEqual([]);
    expect((await world.call('GET', '/notes?list=all')).body.map((x: { id: string }) => x.id)).toContain(id);
    expect((await put([id])).status).toBe(400);
  });

  it('comes back from the recycle bin on its record', async () => {
    const lead = await world.lead();
    const id = await write({ Title: 'Cleared up', ParentId: lead });
    expect((await world.call('DELETE', `/records/Note/${id}`)).status).toBe(200);
    expect(await statusOf(`/notes/${id}`)).toBe(404);
    expect((await world.call('POST', `/records/Note/${id}/undelete`, {})).status).toBe(200);
    expect((await world.call('GET', `/notes/${id}`)).body).toMatchObject({ title: 'Cleared up', records: [{ id: lead }] });
  });
});

it('a note says when it was last changed, and an older one is not written over it', async () => {
  const id = await write({ Title: 'Two windows', Body: '<p>One</p>' });
  const { modifiedAt } = (await world.call('GET', `/notes/${id}`)).body;
  later(1);
  const save = (Body: string, lastModified: string) => world.call('PATCH', `/records/Note/${id}`, { values: { Body }, lastModified });
  const first = await save('<p>Two</p>', modifiedAt);
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  expect((await save('<p>Three</p>', modifiedAt)).status).toBe(409);
  const now = (await world.call('GET', `/notes/${id}`)).body;
  expect(now.body).toContain('Two');
  expect((await save('<p>Three</p>', now.modifiedAt)).status).toBe(200);
});

describe('the versions of a note', () => {
  it('hold what it said after each stretch of writing, and one can be put back', async () => {
    const id = await write({ Title: 'Versions', Body: '<p>One</p>' });
    const list = async (): Promise<{ id: string; by: string }[]> => (await world.call('GET', `/notes/${id}/versions`)).body;
    later(2);
    await change(id, { Body: '<p>One and a half</p>' });
    expect(await list()).toHaveLength(1);
    later(20);
    await change(id, { Body: '<p>Two</p>' });
    const [two, one] = await list();
    expect(two!.by).toMatch(/\w/);
    expect((await world.call('GET', `/notes/${id}/versions/${one!.id}`)).body).toMatchObject({ title: 'Versions', body: '<p>One and a half</p>' });

    later(1);
    expect((await world.call('POST', `/notes/${id}/versions/${one!.id}/restore`)).body).toMatchObject({ body: '<p>One and a half</p>' });
    expect((await world.call('GET', `/notes/${id}/versions/${two!.id}`)).body).toMatchObject({ body: '<p>Two</p>' });
    expect(await list()).toHaveLength(3);
    expect(await statusOf(`/notes/${await write({ Title: 'Another' })}/versions/${one!.id}`)).toBe(404);
  });
});

it('erasing a note for good takes its versions along, and no others', async () => {
  const [gone, kept] = [await write({ Title: 'Erased' }), await write({ Title: 'Kept' })];
  const { core } = world;
  await world.call('DELETE', `/records/Note/${gone}`);
  const versions = async (id: string): Promise<number> => (await core.db.query('SELECT 1 FROM crm_note_versions WHERE note_id = $1', [id])).rows.length;
  await forgetErasedNotes(core.db);
  expect(await versions(gone)).toBe(1);
  await core.platform.records.eraseDeleted(core.systemContext(), 'Note', [gone]);
  await forgetErasedNotes(core.db);
  expect([await versions(gone), await versions(kept)]).toEqual([0, 1]);
});

describe('a picture in a note', () => {
  it('is kept in its text and shown with the note', async () => {
    const id = await write({ Title: 'Drawn' });
    const { body: { src } } = await world.upload(`/notes/${id}/pictures`, 'plan.png', PNG);
    expect(src).toMatch(/^\/api\/crm\/notes\/pictures\/[0-9a-f-]{36}$/);
    await change(id, { Body: `<p>See <img src="${src}" alt="plan"></p>` });
    expect((await world.call('GET', `/notes/${id}`)).body.body).toContain(src);

    const path = src.replace('/api/crm', '');
    const shown = await world.call('GET', path);
    expect([shown.status, shown.headers['content-type'], shown.bytes.equals(PNG)]).toEqual([200, 'image/png', true]);
  });

  it('refuses what is not a picture, and one that is too large', async () => {
    const id = await write({ Title: 'Not drawn' });
    expect((await world.upload(`/notes/${id}/pictures`, 'plan.png', Buffer.from('<svg onload="x">'))).status).toBe(400);
    expect((await world.upload(`/notes/${id}/pictures`, 'big.png', Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(400);
  });
});
