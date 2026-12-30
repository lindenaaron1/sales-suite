import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Answer } from '../world.js';
import { findAiKey } from '../../../src/server/team/ai-keys.js';
import { findSession } from '../../../src/server/team/sessions.js';
import { stillWelcome, type Visitor } from '../../../src/server/team/sign-in-gate.js';
import { teamOf } from '../../../src/server/team/state.js';
import { Browser, count, join, later, OTHER_PASSWORD, proof, signIn, teamTables, teamWorld, turnOn, type Member, type TeamWorld } from './world.js';

let world: TeamWorld;
let admin: Member;
let robin: Member;
beforeAll(async () => {
  world = await teamWorld({ leads: 2 });
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
});
afterAll(() => world.close());

/** A request of an AI program: no browser, so no origin, no cookie and nothing a browser adds. */
function program(key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string | undefined> = {}, address?: string): Promise<Answer> {
  return new Browser(world, address ? { address } : {}).send(method, path, body, {
    origin: undefined, 'sec-fetch-site': undefined, 'user-agent': 'made-up-client/1.0', 'x-ai': '1', 'x-ai-client': 'Made-up Client', ...(key !== null && { authorization: `Bearer ${key}` }), ...headers,
  });
}
const newKey = async (member: Member, label?: string): Promise<{ key: string; id: string }> => {
  const made = await member.browser.post('/team/ai-keys', { ...(label !== undefined && { label }), ...proof(world, member) });
  if (made.status !== 200) throw new Error(`No key: ${made.status} ${JSON.stringify(made.body)}`);
  return { key: made.body.key, id: made.body.row.id };
};

describe('a key for an AI program', () => {
  it('is made by the person, shown once, and kept as a hash only', async () => {
    const made = await robin.browser.post('/team/ai-keys', { label: '  Laptop   at home ', ...proof(world, robin) });
    expect(made.body.key).toMatch(/^ssk_[A-Za-z0-9_-]{43}$/);
    expect(made.body.row).toEqual({ id: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), label: 'Laptop at home', person: { id: robin.id, name: 'Robin Birchwood' }, madeAt: world.clock.now.toISOString(), lastUsedAt: null, lastClient: null });
    const key = made.body.key as string;
    const rows = (await world.core.db.query('SELECT * FROM team_ai_keys')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hash: createHash('sha256').update(key).digest('hex'), user_id: robin.id });
    const kept = JSON.stringify(await teamTables(world)) + JSON.stringify(world.log);
    expect(kept).not.toContain(key);
    expect(kept).not.toContain(key.slice(4));
    // The list never shows it again.
    expect((await robin.browser.get('/team/ai-keys')).bytes.toString()).not.toContain(key.slice(4, 20));
    expect((await robin.browser.get('/team/ai-keys')).body).toEqual([made.body.row]);
    expect((await admin.browser.get('/team/log?what=ai-key-made')).body.lines[0]).toMatchObject({ text: 'Robin Birchwood made a key for an AI program.', who: { id: robin.id } });

    // A key lets a program in for as long as nobody cancels it, so a session that somebody left open is not enough to make one.
    const before = await count(world, 'team_ai_keys');
    expect(await robin.browser.post('/team/ai-keys', { label: 'Left open' })).toMatchObject({ status: 400, body: { message: 'Type your password to do this.', errors: [{ field: 'password', code: 'NEEDED' }] } });
    expect(await robin.browser.post('/team/ai-keys', { label: 'Left open', password: 'not the password at all' })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    // Right after a code of the app the password is enough. A few minutes later a code is asked too, and a wrong one is refused.
    const soon = await robin.browser.post('/team/ai-keys', { label: 'Soon after', password: OTHER_PASSWORD });
    expect(soon.status).toBe(200);
    later(world, 6 * 60_000);
    expect(await robin.browser.post('/team/ai-keys', { label: 'Later', password: OTHER_PASSWORD })).toMatchObject({ status: 400, body: { errors: [{ field: 'code', code: 'NEEDED', message: 'Type a code from your authenticator app too.' }] } });
    expect((await robin.browser.post('/team/ai-keys', { label: 'Later', password: OTHER_PASSWORD, code: '000000' })).status).toBe(400);
    expect(await count(world, 'team_ai_keys')).toBe(before + 1);
    // The person finds every new key behind the bell, with the name it was given, and never the key.
    const notices = ((await robin.browser.get('/notices')).body as { title: string; text: string }[]).filter((notice) => notice.title === 'A key for an AI program was made');
    expect(notices.map((notice) => notice.text.split(' was made at ')[0])).toEqual(['The key "Soon after"', 'The key "Laptop at home"']);
    expect(JSON.stringify(notices)).not.toContain(key.slice(4, 20));
    await robin.browser.send('DELETE', `/team/ai-keys/${soon.body.row.id}`);
    expect((await robin.browser.post('/team/ai-keys', { label: 'x'.repeat(81) })).status).toBe(400);
    expect((await robin.browser.post('/team/ai-keys', { label: 'bell\u0007', ...proof(world, robin) })).status).toBe(400);
    await robin.browser.send('DELETE', `/team/ai-keys/${made.body.row.id}`);
  });

  it('lets its program in as the person, in either header, and never as anybody else', async () => {
    const { key } = await newKey(robin);
    expect((await program(key, 'GET', '/ai')).body).toMatchObject({ mode: 'build' });
    expect((await program(null, 'GET', '/ai', undefined, { 'x-ai-key': key })).status).toBe(200);
    // The key alone says that an AI program asks: the mark in the header is not needed, and can't be left out to get more.
    expect((await program(key, 'GET', '/ai', undefined, { 'x-ai': undefined })).status).toBe(200);
    expect(await program(key, 'GET', '/session', undefined, { 'x-ai': undefined })).toMatchObject({ status: 403, body: { error: 'An AI program can\'t do this. The person does it in Sales Suite.' } });
    expect((await program(key, 'GET', '/team/ai-keys')).status).toBe(403);
    expect((await program(key, 'POST', '/team/ai-keys', { label: 'More' })).status).toBe(403);
    expect((await program(key, 'GET', '/team/people')).status).toBe(403);
    expect((await program(key, 'PUT', '/ai', { mode: 'records' })).status).toBe(403);
    // What the program did is written down for the person, and for the key.
    expect((await robin.browser.get('/ai')).body.lastUsed).toEqual({ client: 'Made-up Client', at: world.clock.now.toISOString() });
    expect((await robin.browser.get('/team/ai-keys')).body[0]).toMatchObject({ lastUsedAt: world.clock.now.toISOString(), lastClient: 'Made-up Client' });
    expect((await admin.browser.get('/ai')).body.lastUsed).toBeNull();
  });

  it('opens what its own person switched on for their AI, whatever others chose', async () => {
    const [mine, admins] = [(await newKey(robin)).key, (await newKey(admin)).key];
    const lead = await world.lead();
    expect((await program(mine, 'GET', `/records/Lead/${lead}`)).status).toBe(403);
    expect((await admin.browser.send('PUT', '/ai', { mode: 'records' })).body.mode).toBe('records');
    expect((await program(mine, 'GET', `/records/Lead/${lead}`)).status).toBe(403);
    expect((await program(admins, 'GET', `/records/Lead/${lead}`)).status).toBe(200);
    expect((await robin.browser.send('PUT', '/ai', { mode: 'off' })).body.mode).toBe('off');
    expect(await program(mine, 'GET', '/ai')).toMatchObject({ status: 403, body: { error: expect.stringContaining('The AI connection is switched off.') } });
    expect((await program(admins, 'GET', '/ai')).body.mode).toBe('records');
    expect((await robin.browser.send('PUT', '/ai', { mode: 'build' })).status).toBe(200);
    // The switch is moved by the page only, and each person has a plan of their own.
    expect((await program(mine, 'PUT', '/ai/plan', { text: 'Robin\'s plan' })).status).toBe(200);
    expect((await program(admins, 'GET', '/ai/plan')).body).toEqual({ text: '' });
    expect((await robin.browser.get('/ai/plan')).body).toEqual({ text: 'Robin\'s plan' });
    expect((await robin.browser.send('PUT', '/ai', { mode: 'records' }, { origin: undefined })).status).toBe(403);
  });

  it('is refused together with a session, and nothing gets in that calls itself an AI program without a key', async () => {
    const { key } = await newKey(robin);
    const both = await robin.browser.get('/ai', { authorization: `Bearer ${key}` });
    expect([both.status, both.body.message]).toEqual([401, 'A request brings a key or a session, never both.']);
    expect((await robin.browser.get('/ai', { 'x-ai-key': key })).status).toBe(401);
    expect(await program(null, 'GET', '/ai')).toMatchObject({ status: 401, body: { error: expect.stringContaining('In a team an AI program needs a key.') } });
    expect((await robin.browser.get('/ai', { 'x-ai': '1' })).status).toBe(401);
    // The session itself is as it was.
    expect((await robin.browser.get('/ai')).status).toBe(200);
    for (const wrong of ['ssk_', `ssk_${'A'.repeat(43)}`, key.slice(0, -1), `${key}A`, key.toUpperCase(), key.replace('ssk_', ''), robin.browser.cookies.get('sales-suite-session')!]) {
      expect(await program(wrong, 'GET', '/ai'), wrong.slice(0, 12)).toMatchObject({ status: 401, body: { error: expect.stringContaining('This key is not known.') } });
    }
    expect((await program(null, 'GET', '/ai', undefined, { authorization: `Basic ${key}` })).status).toBe(401);
    expect((await program(null, 'GET', `/ai?key=${key}`)).status).toBe(401);
  });

  it('that was cancelled is slowed by itself, and holds up nothing else', async () => {
    later(world, 2 * 3_600_000);
    const fresh = await freshRobin();
    const [{ key }, gone] = [await newKey(fresh), await newKey(fresh, 'Old program')];
    expect((await fresh.browser.send('DELETE', `/team/ai-keys/${gone.id}`)).status).toBe(200);
    const there = '203.0.113.30';
    // A program that goes on asking with the cancelled key: twenty times it is told that the key is not known, then to wait.
    for (let i = 0; i < 20; i++) expect((await program(gone.key, 'GET', '/ai', undefined, {}, there)).status).toBe(401);
    const waiting = await program(gone.key, 'GET', '/ai', undefined, {}, there);
    expect([waiting.status, waiting.body.waitSeconds, waiting.headers['retry-after']]).toEqual([429, 30, '30']);
    expect(waiting.body.error).toContain('This key is not known, and it was tried too often. Try again in 30 seconds. Or make a new key in Sales Suite under Settings, AI connection.');
    // The wait is that key's own, wherever it is sent from.
    expect((await program(gone.key, 'GET', '/ai', undefined, {}, '203.0.113.31')).status).toBe(429);
    // Nothing else at that address waits for it: not a good key, not another unknown one, not an invitation, not a sign-in.
    expect((await program(key, 'GET', '/ai', undefined, {}, there)).status).toBe(200);
    expect((await program(`ssk_${'y'.repeat(43)}`, 'GET', '/ai', undefined, {}, there)).status).toBe(401);
    const browser = new Browser(world, { address: there });
    expect((await browser.post('/api/team/invitation/look', { token: 'x'.repeat(43) })).status).toBe(404);
    expect((await browser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).body).toEqual({ step: 'second-step' });
  });

  it('that nobody knows fills no table, however many an address makes up', async () => {
    later(world, 2 * 3_600_000);
    const there = '203.0.113.32';
    const before = await count(world, 'team_tries');
    for (let i = 0; i < 60; i++) expect((await program(`ssk_${String(i).padStart(43, 'x')}`, 'GET', '/ai', undefined, {}, there)).status).toBe(401);
    // Twenty keys with a count of their own and the address's count; the forty after them are told the same and leave no row.
    expect(await count(world, 'team_tries') - before).toBe(21);
    expect((await teamTables(world))['team_tries']).not.toContain('ssk_');
  });

  it('is cancelled by its person or by an admin, and nobody else finds it', async () => {
    const fresh = await freshRobin();
    const [one, two] = [await newKey(fresh, 'One'), await newKey(fresh, 'Two')];
    const casey = await join(world, admin, { loginName: 'casey', lastName: 'Coldwater' });
    expect((await casey.browser.get('/team/ai-keys')).body).toEqual([]);
    expect((await casey.browser.send('DELETE', `/team/ai-keys/${one.id}`)).status).toBe(404);
    expect((await casey.browser.get('/team/ai-keys?all=1')).status).toBe(403);
    expect((await program(one.key, 'GET', '/ai')).status).toBe(200);
    const all = (await admin.browser.get('/team/ai-keys?all=1')).body as { id: string; person: { name: string } }[];
    expect(all.filter((row) => [one.id, two.id].includes(row.id)).map((row) => row.person.name)).toEqual(['Robin Birchwood', 'Robin Birchwood']);
    expect(JSON.stringify(all)).not.toContain('ssk_');

    expect((await fresh.browser.send('DELETE', `/team/ai-keys/${one.id}`)).body).toEqual({ ok: true });
    expect((await program(one.key, 'GET', '/ai')).status).toBe(401);
    expect((await fresh.browser.send('DELETE', `/team/ai-keys/${one.id}`)).status).toBe(404);
    expect((await admin.browser.send('DELETE', `/team/ai-keys/${two.id}`)).status).toBe(200);
    expect((await program(two.key, 'GET', '/ai')).status).toBe(401);
    const lines = (await admin.browser.get('/team/log?what=ai-key-cancelled&limit=2')).body.lines as { text: string }[];
    expect(lines.map((line) => line.text)).toEqual(['Dana Ashdown cancelled a key for an AI program of Robin Birchwood.', 'Robin Birchwood cancelled one of their keys for an AI program.']);
  });

  it('is one of twenty at most for a person', async () => {
    const fresh = await freshRobin();
    const have = await count(world, 'team_ai_keys', 'user_id = $1', [robin.id]);
    for (let i = have; i < 20; i++) await newKey(fresh, `Key ${i}`);
    expect(await fresh.browser.post('/team/ai-keys', { label: 'One too many', ...proof(world, fresh) })).toMatchObject({ status: 409, body: { message: 'A person can have 20 keys. Cancel one that is not used any more.' } });
    expect(await count(world, 'team_ai_keys', 'user_id = $1', [robin.id])).toBe(20);
  });

  it('and a session are looked at again after an answer that took long: whoever lost them meanwhile gets nothing', async () => {
    const fresh = await freshRobin();
    await world.core.db.query('DELETE FROM team_ai_keys WHERE user_id = $1', [robin.id]);
    const { key, id } = await newKey(fresh);
    const team = await teamOf(world.core.db);
    const user = (await world.core.users.byId(world.core.db, robin.id))!;
    const none = { address: '127.0.0.1', device: '', mark: null, session: null };
    const withKey: Visitor = { team, visit: none, user, key: (await findAiKey(world.core.db, key))!, ai: true, stale: false };
    const session = (await findSession(world.core.db, fresh.browser.cookies.get('sales-suite-session')!, world.clock.now, 30))!;
    const withSession: Visitor = { team, visit: { ...none, session }, user, key: null, ai: false, stale: false };
    expect([await stillWelcome(world.core, withKey), await stillWelcome(world.core, withSession)]).toEqual([true, true]);
    await fresh.browser.send('DELETE', `/team/ai-keys/${id}`);
    expect([await stillWelcome(world.core, withKey), await stillWelcome(world.core, withSession)]).toEqual([false, true]);
    later(world, 31 * 60_000);
    expect(await stillWelcome(world.core, withSession)).toBe(false);
    await freshRobin();
    const again: Visitor = { ...withSession, visit: { ...none, session: (await findSession(world.core.db, robin.browser.cookies.get('sales-suite-session')!, world.clock.now, 30))! } };
    expect(await stillWelcome(world.core, again)).toBe(true);
    await admin.browser.post(`/team/people/${robin.id}/off`, { giveTo: null });
    expect(await stillWelcome(world.core, again)).toBe(false);
    // Somebody nobody knows any more is not welcome either, and without a team everybody on this computer is.
    expect(await stillWelcome(world.core, { ...again, user: null })).toBe(false);
    expect(await stillWelcome(world.core, { ...again, team: { ...team, mode: 'solo' } })).toBe(true);
  });
});

/** Robin with a session that is alive now: the clock moves in here. */
async function freshRobin(): Promise<Member> {
  await signIn(world, admin, admin.browser);
  await signIn(world, robin, robin.browser);
  return robin;
}
