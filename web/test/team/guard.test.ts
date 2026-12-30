import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeamMode } from '../../../packages/platform/src/team-api.js';
import { ALONE_AFTER_MS, BY_ITSELF, keptFetch, SIGNED_OUT } from '../../src/team/guard';

const answer = (status: number): Response => new Response(status === 204 ? null : '{}', { status });
function setUp({ mode = 'office' as TeamMode, statuses = [200], found = 'again' as 'still' | 'again', since = 0 }) {
  const left = [...statuses];
  const inner = vi.fn<typeof fetch>(async () => answer(left.length > 1 ? left.shift()! : left[0]!));
  const signedOut = vi.fn(async () => found);
  const lost = vi.fn();
  return { inner, signedOut, lost, send: keptFetch(inner, { mode: () => mode, signedOut, lost, sinceAction: () => since }) };
}
const headersOf = (inner: ReturnType<typeof setUp>['inner'], call = 0): Headers => new Headers(inner.mock.calls[call]![1]?.headers);
afterEach(() => vi.restoreAllMocks());

describe('a request in a team', () => {
  it('is left alone where one person works', async () => {
    const { send, inner, signedOut } = setUp({ mode: 'solo', statuses: [401], since: 10 * ALONE_AFTER_MS });
    expect((await send('/api/crm/session')).status).toBe(401);
    expect(inner).toHaveBeenCalledWith('/api/crm/session', undefined);
    expect(signedOut).not.toHaveBeenCalled();
  });
  it('waits for the sign-in and is then sent again with what it held', async () => {
    const { send, inner, signedOut } = setUp({ statuses: [401, 200] });
    const res = await send('/api/crm/records/Lead/x', { method: 'PATCH', body: '{"values":{}}' });
    expect([res.status, signedOut.mock.calls.length, inner.mock.calls.length]).toEqual([200, 1, 2]);
    expect(inner.mock.calls[1]![1]).toMatchObject({ method: 'PATCH', body: '{"values":{}}' });
  });
  it('does not send a password twice when the person is still signed in', async () => {
    const { send, inner } = setUp({ statuses: [401], found: 'still' });
    expect((await send('/api/team/password', { method: 'PUT', body: '{}' })).status).toBe(401);
    expect(inner).toHaveBeenCalledTimes(1);
  });
  it('never sends a password again by itself, also not after a new sign-in: the page hears of it once', async () => {
    for (const [path, body] of [
      ['/api/team/password', { old: 'not mine', next: 'gravel lantern sparrow ninety' }], ['/api/team/recovery-codes', { password: 'not mine', code: '123456' }], ['/api/team/authenticator', { password: 'not mine', code: '123456' }],
      ['/api/crm/team/office/off', { password: 'not mine', code: '123456' }], ['/api/crm/team/people/005/reset', { what: 'password', password: 'not mine' }], ['/api/crm/team/ai-keys', { label: 'Laptop', password: 'not mine' }],
    ] as const) {
      const { send, inner, signedOut } = setUp({ statuses: [401, 200], found: 'again' });
      const res = await send(path, { method: path.endsWith('password') ? 'PUT' : 'POST', body: JSON.stringify(body) });
      expect([path, res.status, inner.mock.calls.length, signedOut.mock.calls.length]).toEqual([path, 401, 1, 1]);
      expect(await res.json()).toEqual({ message: SIGNED_OUT });
    }
  });
  it('gives the answer to the box at once, while the sign-in page stands over it', async () => {
    const inner = vi.fn<typeof fetch>(async () => answer(401));
    const send = keptFetch(inner, { mode: () => 'office', signedOut: () => new Promise(() => undefined), lost: () => undefined, sinceAction: () => 0 });
    expect((await send('/api/team/password', { method: 'PUT', body: '{}' })).status).toBe(401);
  });
  it('reads an answer to its end that no page gets, so that the browser counts the request as over', async () => {
    const given: Response[] = [];
    const inner = vi.fn<typeof fetch>(async () => { given.push(answer(given.length === 0 ? 401 : 200)); return given.at(-1)!; });
    const send = keptFetch(inner, { mode: () => 'office', signedOut: async () => 'again', lost: () => undefined, sinceAction: () => 0 });
    await send('/api/crm/session');
    expect(given.map((res) => res.bodyUsed)).toEqual([true, false]);
    given.length = 0;
    await send('/api/team/password', { method: 'PUT', body: '{}' });
    expect(given.map((res) => res.bodyUsed)).toEqual([true]);
  });
  it('sends a record again that only speaks of a password', async () => {
    const { send, inner } = setUp({ statuses: [401, 200] });
    expect((await send('/api/crm/records/Note', { method: 'POST', body: JSON.stringify({ values: { Title: 'the "password" of the door', password: 1 } }) })).status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(2);
  });
  it('asks a question once more when somebody signed in in another tab just now, and no further', async () => {
    const { send, inner } = setUp({ statuses: [401], found: 'still' });
    expect((await send('/api/crm/session')).status).toBe(401);
    expect(inner).toHaveBeenCalledTimes(2);
  });
  it('leaves the answers of the sign-in page to that page', async () => {
    const { send, signedOut } = setUp({ statuses: [401] });
    for (const path of ['/api/team/state', '/api/team/sign-in', '/api/team/sign-out', '/api/team/second-step', '/api/team/invitation', '/api/team/invitation/look', '/api/team/authenticator/confirm']) expect((await send(path)).status).toBe(401);
    expect(signedOut).not.toHaveBeenCalled();
  });
  it('gives up while it waits when the page lets go of it', async () => {
    const inner = vi.fn<typeof fetch>(async () => answer(401));
    const send = keptFetch(inner, { mode: () => 'server', signedOut: () => new Promise(() => undefined), lost: () => undefined, sinceAction: () => 0 });
    const leave = new AbortController();
    const waits = send('/api/crm/session', { signal: leave.signal });
    leave.abort(new Error('gone'));
    await expect(waits).rejects.toThrow('gone');
  });
  it('says so when nobody answers, or only the door of the joining computer does', async () => {
    for (const status of [502, 503, 504]) { const { send, lost } = setUp({ statuses: [status] }); await send('/api/crm/session'); expect(lost).toHaveBeenCalledTimes(1); }
    const lost = vi.fn();
    const send = keptFetch(async () => { throw new TypeError('Failed to fetch'); }, { mode: () => 'office', signedOut: async () => 'still', lost, sinceAction: () => 0 });
    await expect(send('/api/crm/session')).rejects.toThrow('Failed to fetch');
    expect(lost).toHaveBeenCalledTimes(1);
  });
  it('marks what a page asks by itself, so that it keeps nobody signed in', async () => {
    const busy = setUp({ since: 1000 });
    await busy.send('/api/crm/changes?since=3');
    await busy.send('/api/crm/notices');
    expect([headersOf(busy.inner, 0).get(BY_ITSELF), headersOf(busy.inner, 1).get(BY_ITSELF)]).toEqual(['1', null]);
    // The server counts from the last thing the person did, so a minute more or less is the whole time that goes wrong.
    expect(ALONE_AFTER_MS).toBe(60_000);
    const alone = setUp({ since: ALONE_AFTER_MS + 1 });
    await alone.send('/api/crm/notices', { headers: { 'x-other': 'y' } });
    expect([headersOf(alone.inner).get(BY_ITSELF), headersOf(alone.inner).get('x-other')]).toEqual(['1', 'y']);
  });
  it('touches nothing that goes elsewhere', async () => {
    const { send, inner } = setUp({});
    await send('https://example.com/api/x');
    // The path alone looks like ours only on our own address.
    expect(inner).toHaveBeenCalledTimes(1);
  });
});
