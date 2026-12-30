import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import { PORT, serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 1 }); }, 180_000);
afterAll(() => world.close());

const made = async (object: string, values: RecordValues): Promise<string> => {
  const answer = await world.call('POST', `/records/${object}`, { values, allowDuplicate: true });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.id;
};
const follows = async (id: string): Promise<boolean> => (await world.call('GET', `/following/${id}`)).body.following;
const posted = async (recordId: string, html: string): Promise<string> => (await world.call('POST', `/feed/${recordId}`, { html })).body.id;
const feed = async (ask: string): Promise<string[]> => (await world.call('GET', `/feed/all?${ask}`)).body.posts.map((p: { id: string }) => p.id);

it('takes a request without a body in every form a program sends it, and still refuses a body it can\'t read', async () => {
  const send = (method: 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: string) =>
    world.app.inject({ method, url: `/api/crm${url}`, headers: { host: `127.0.0.1:${PORT}`, ...headers }, ...(payload !== undefined && { payload }) });
  for (const headers of [{ 'transfer-encoding': 'chunked' }, { 'content-type': 'application/octet-stream' }, { 'content-type': 'application/json' }] as Record<string, string>[]) {
    const account = await made('Account', { Name: 'Passed on' });
    expect((await send('PUT', `/following/${account}`, headers)).statusCode).toBe(200);
    expect((await send('DELETE', `/records/Account/${account}`, headers)).statusCode).toBe(200);
  }
  const kept = await made('Account', { Name: 'Kept' });
  for (const [type, status] of [['text/csv', 415], ['text/plain', 400]] as const) expect((await send('DELETE', `/records/Account/${kept}`, { 'content-type': type }, 'something')).statusCode, type).toBe(status);
  expect((await world.call('GET', `/records/Account/${kept}`)).status).toBe(200);
});

describe('following a record', () => {
  it('happens once, and leaves nothing in the recycle bin', async () => {
    const account = await made('Account', { Name: 'Followed Pens' });
    expect(await follows(account)).toBe(false);
    for (let i = 0; i < 2; i++) expect(await world.call('PUT', `/following/${account}`)).toMatchObject({ status: 200, body: { following: true } });
    expect(await follows(account)).toBe(true);
    const { body } = await world.call('POST', '/query', { object: 'EntitySubscription', fields: ['ParentId'], filters: [{ field: 'ParentId', operator: 'equals', value: account }] });
    expect(body.records).toHaveLength(1);

    expect((await world.call('DELETE', `/following/${account}`)).body).toEqual({ following: false });
    expect(await follows(account)).toBe(false);
    expect((await world.core.db.query('SELECT 1 FROM o_entitysubscription WHERE parentid = $1', [account])).rows).toEqual([]);
  });

  it('is for records with a feed, not for objects whose feed is off', async () => {
    const contact = await made('Contact', { LastName: 'Followed' });
    expect((await world.call('PUT', `/following/${contact}`)).status).toBe(200);
    expect(await world.call('PUT', `/following/${await made('Task', { Subject: 'Call' })}`)).toMatchObject({ status: 400, body: { message: 'Tasks can\'t be followed.' } });
    expect((await world.call('PUT', `/following/${await world.lead()}`)).status).toBe(200);
    expect((await world.call('PUT', `/following/${contact.slice(0, -3)}zzz`)).status).toBe(404);
  });

  it('is not set through the plain record routes', async () => {
    const account = await made('Account', { Name: 'Plain Pens' });
    const { rows: [user] } = await world.core.db.query<{ id: string }>('SELECT id FROM o_user ORDER BY id LIMIT 1');
    expect((await world.call('POST', '/records/EntitySubscription', { values: { ParentId: account, SubscriberId: user!.id } })).status).toBe(403);
  });
});

describe('What I Follow', () => {
  it('shows posts on followed records and one\'s own posts, with the same filters as the other feed', async () => {
    const [followed, other] = [await made('Account', { Name: 'Feed Pens' }), await made('Account', { Name: 'Other Pens' })];
    await world.call('PUT', `/following/${followed}`);
    const [onFollowed, onOther] = [await posted(followed, 'On the followed one'), await posted(other, 'On the other one')];
    await world.core.db.query('UPDATE o_feeditem SET createdbyid = $1', ['005000000000001AAA']);
    const mine = await posted(other, 'My own words');
    expect(new Set(await feed('from=followed'))).toEqual(new Set([mine, onFollowed]));
    expect(await feed('from=everyone')).toEqual(expect.arrayContaining([mine, onOther, onFollowed]));
    expect(await feed('from=followed&sort=activity&q=followed')).toEqual([onFollowed]);
    expect(await feed('from=followed&show=polls')).toEqual([]);
    expect(await feed(`from=followed&before=${encodeURIComponent('2020-01-01T00:00:00Z')}`)).toEqual([]);
    await world.call('DELETE', `/following/${followed}`);
    expect(await feed('from=followed')).toEqual([mine]);
  });
});
