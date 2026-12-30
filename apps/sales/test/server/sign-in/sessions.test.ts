import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { settingsFrom } from '../../../src/server/settings.js';
import { runTeamCommand } from '../../../src/server/team/sign-in-commands.js';
import { appCode, Browser, codeOf, count, join, later, OTHER_PASSWORD, PASSWORD, setUp, proof, signIn, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from './world.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SESSION = 'sales-suite-session';

let world: TeamWorld;
let admin: Member;
let robin: Member;
beforeAll(async () => {
  world = await teamWorld();
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
});
afterAll(() => world.close());

const inAgain = async (member: Member): Promise<void> => { await signIn(world, member, member.browser); };
const status = async (browser: Browser, path = '/session', headers = {}): Promise<number> => (await browser.get(path, headers)).status;

describe('a session', () => {
  it('ends after half an hour in which the person did nothing, whatever a page asks by itself', async () => {
    const browser = await signIn(world, robin);
    for (let i = 0; i < 4; i++) {
      later(world, 29 * MINUTE);
      expect(await status(browser)).toBe(200);
    }
    for (const minutes of [10, 10, 9]) {
      later(world, minutes * MINUTE);
      expect(await status(browser, '/session', { 'x-by-itself': '1' })).toBe(200);
      expect(await status(browser, '/changes')).toBe(200);
    }
    later(world, MINUTE);
    expect(await status(browser, '/session', { 'x-by-itself': '1' })).toBe(401);
    // It is over for good: a click now doesn't bring it back, and the cookie is taken away.
    expect(await status(browser)).toBe(401);
    expect(browser.cookies.has(SESSION)).toBe(false);
    expect(await browser.step()).toBe('sign-in');
  });

  it('ends after seven days however busy the person is, and after the time without a click that an admin chose', async () => {
    await inAgain(admin);
    expect((await admin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value: 720 })).status).toBe(200);
    const browser = await signIn(world, robin);
    for (let hours = 10.5; hours < 7 * 24; hours += 10.5) {
      later(world, 10.5 * HOUR);
      expect(await status(browser), `${hours} hours`).toBe(200);
    }
    later(world, 10.5 * HOUR);
    expect(await status(browser)).toBe(401);

    await inAgain(admin);
    expect((await admin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value: 15 })).status).toBe(200);
    const short = await signIn(world, robin);
    later(world, 14 * MINUTE);
    expect(await status(short)).toBe(200);
    later(world, 15 * MINUTE);
    expect(await status(short)).toBe(401);
    await inAgain(admin);
    expect((await admin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value: null })).status).toBe(200);
    expect((await admin.browser.get('/session')).body.settings['sign-out-after-minutes']).toBe(30);
  });

  it('that is only half a sign-in lasts ten minutes, and the set-up of an authenticator fifteen', async () => {
    const browser = new Browser(world);
    await browser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    later(world, 9 * MINUTE);
    expect(await browser.step()).toBe('second-step');
    later(world, MINUTE);
    expect((await browser.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) })).status).toBe(401);
    expect(await browser.step()).toBe('sign-in');

    const added = (await admin.browser.post('/team/people', { lastName: 'Coldwater', loginName: 'casey', role: 'rep', ...proof(world, admin) })).body;
    const fresh = new Browser(world);
    await fresh.post('/api/team/invitation', { token: tokenOf(added.text), password: THIRD_PASSWORD });
    later(world, 14 * MINUTE);
    expect((await fresh.post('/api/team/authenticator')).status).toBe(200);
    later(world, MINUTE);
    expect((await fresh.post('/api/team/authenticator')).status).toBe(401);
    expect(await fresh.step()).toBe('sign-in');
  });

  it('of a clock that was turned back counts for nothing', async () => {
    const browser = await signIn(world, robin);
    const now = world.clock.now;
    world.clock.now = new Date(now.getTime() - 2 * HOUR);
    expect(await status(browser)).toBe(401);
    world.clock.now = now;
    expect(await status(browser)).toBe(401);
  });

  it('is one of several that the person sees and ends, each by an id that is no token', async () => {
    await inAgain(admin);
    await inAgain(robin);
    const [second, third] = [await signIn(world, robin, new Browser(world, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' })), await signIn(world, robin)];
    // A half sign-in is no session in this list.
    await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    const list = (await robin.browser.get('/team/sessions')).body as { id: string; device: string; address: string; current: boolean; startedAt: string; lastSeenAt: string }[];
    expect(list.map((row) => [row.device, row.current])).toEqual([['Chrome on Windows', false], ['Safari on Mac', false], ['Chrome on Windows', true]]);
    for (const row of list) expect(Object.keys(row).sort()).toEqual(['address', 'current', 'device', 'id', 'lastSeenAt', 'startedAt']);
    for (const browser of [robin.browser, second, third]) for (const row of list) expect(browser.cookies.get(SESSION)).not.toContain(row.id);
    // An admin sees them too, and nobody else's are in one's own list.
    expect((await admin.browser.get(`/team/people/${robin.id}/sessions`)).body.map((row: { id: string }) => row.id)).toEqual(list.map((row) => row.id));
    const adminsOwn = (await admin.browser.get('/team/sessions')).body as { id: string }[];
    expect(adminsOwn.some((row) => list.some((mine) => mine.id === row.id))).toBe(false);

    // Somebody else's session, or one that is not there, can't be ended this way.
    expect((await robin.browser.send('DELETE', `/team/sessions/${adminsOwn[0]!.id}`)).status).toBe(404);
    expect((await robin.browser.send('DELETE', '/team/sessions/not-there')).status).toBe(404);
    expect(await status(admin.browser)).toBe(200);

    expect((await robin.browser.send('DELETE', `/team/sessions/${list[1]!.id}`)).body).toEqual({ ok: true });
    expect([await status(second), await status(third), await status(robin.browser)]).toEqual([401, 200, 200]);
    expect((await robin.browser.send('DELETE', '/team/sessions')).body).toEqual({ ended: 2, keysEnded: 0 });
    expect([await status(third), await status(robin.browser)]).toEqual([401, 200]);
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(1);
    // Ending the session one sits in takes the cookie away.
    const mine = ((await robin.browser.get('/team/sessions')).body as { id: string }[])[0]!.id;
    expect((await robin.browser.send('DELETE', `/team/sessions/${mine}`)).status).toBe(200);
    expect(robin.browser.cookies.has(SESSION)).toBe(false);
    expect(await status(robin.browser)).toBe(401);
  });

  it('ends with the keys of the person\'s AI programs when they sign out everywhere, unless they keep the keys', async () => {
    const [one, two] = [await signIn(world, robin), await signIn(world, robin)];
    const key = (await one.post('/team/ai-keys', { label: 'Laptop', ...proof(world, robin) })).body.key as string;
    const program = (): Promise<number> => world.call('GET', '/ai', undefined, { 'x-ai': '1', authorization: `Bearer ${key}` }).then((answer) => answer.status);
    expect((await one.send('DELETE', '/team/sessions', { keys: false })).body).toMatchObject({ keysEnded: 0 });
    expect([await status(two), await program()]).toEqual([401, 200]);
    // Without a word about the keys they end: a key lies on a computer like a session does.
    const three = await signIn(world, robin);
    expect((await one.send('DELETE', '/team/sessions')).body).toEqual({ ended: 1, keysEnded: 1 });
    expect([await status(three), await status(one), await program()]).toEqual([401, 200, 401]);
    await signIn(world, admin, admin.browser);
    expect((await admin.browser.get(`/team/log?what=session-ended&who=${robin.id}&limit=1`)).body.lines[0].text).toBe('Robin Birchwood signed out everywhere else and ended their key for an AI program.');
    Object.assign(robin, { browser: one });
  });

  it('is answered and closed when it ends while a page waits', async () => {
    const browser = await signIn(world, robin);
    const { version } = (await browser.get('/changes')).body as { version: number };
    // Two seconds are left of the half hour.
    later(world, 30 * MINUTE - 2000);
    const from = Date.now();
    const waiting = browser.get(`/changes?since=${version}`, { 'x-by-itself': '1' });
    setTimeout(() => later(world, 5000), 300);
    expect((await waiting).status).toBe(401);
    expect(Date.now() - from).toBeLessThan(10_000);
    expect(await status(browser)).toBe(401);
  });
});

describe('two sign-ins at the same moment', () => {
  it('of one person both work, and one code lets in one of them', async () => {
    const [one, two] = [new Browser(world), new Browser(world)];
    const first = await Promise.all([one, two].map((browser) => browser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })));
    expect(first.map((answer) => answer.body.step)).toEqual(['second-step', 'second-step']);
    expect(one.cookies.get(SESSION)).not.toBe(two.cookies.get(SESSION));
    const code = codeOf(world, robin);
    const second = await Promise.all([one, two].map((browser) => browser.post('/api/team/second-step', { code })));
    expect(second.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect([await one.step(), await two.step()].sort()).toEqual(['in', 'second-step']);
  });

  it('with one half session let in one, also with two codes that are both right', async () => {
    const browser = new Browser(world);
    await browser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    const twin = browser.copy();
    later(world, 2 * MINUTE);
    const answers = await Promise.all([browser.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) }), twin.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now, 1) })]);
    // The other one is asked to sign in again. When the later code was taken first, the earlier one counts as used up instead: 400.
    expect([[200, 401], [200, 400]]).toContainEqual(answers.map((answer) => answer.status).sort());
    expect(await count(world, 'team_sessions', "user_id = $1 AND step = 'in' AND started = $2::timestamptz", [robin.id, world.clock.now.toISOString()])).toBe(1);
    // The half session is gone for both: whoever was not let in starts again with the password.
    expect([await browser.step(), await twin.step()].sort()).toEqual(['in', 'sign-in']);
  });
});

describe('what ends every session of a person', () => {
  // The clock has moved on by hours since the admin last clicked.
  beforeEach(() => inAgain(admin));

  it('is a new password of their own: only the browser that chose it stays, with a new token', async () => {
    later(world, 5 * MINUTE);
    const [one, two] = [await signIn(world, robin), await signIn(world, robin)];
    const before = one.cookies.get(SESSION)!;
    const half = new Browser(world);
    await half.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    for (const next of ['short', 'robin birchwood robin', OTHER_PASSWORD.slice(0, 11)]) expect((await one.send('PUT', '/api/team/password', { old: OTHER_PASSWORD, next })).status, next).toBe(400);
    const keys = [(await one.post('/team/ai-keys', { label: 'Laptop', ...proof(world, robin) })).body.key as string, (await one.post('/team/ai-keys', { label: 'Phone', password: OTHER_PASSWORD })).body.key as string];
    const program = (key: string): Promise<number> => world.call('GET', '/ai', undefined, { 'x-ai': '1', authorization: `Bearer ${key}` }).then((answer) => answer.status);
    expect(await Promise.all(keys.map(program))).toEqual([200, 200]);
    // Whoever changes a password wants everything out that got in with the old one: the keys of their AI programs end with the sessions.
    expect(await one.send('PUT', '/api/team/password', { old: OTHER_PASSWORD, next: THIRD_PASSWORD })).toEqual(expect.objectContaining({ status: 200, body: { ok: true, keysEnded: 2 } }));
    expect(await Promise.all(keys.map(program))).toEqual([401, 401]);
    const told = ((await one.get('/notices')).body as { title: string; text: string }[]).find((notice) => notice.title === 'Your password was changed');
    expect(told?.text).toContain('You were signed out everywhere else. Your 2 keys for AI programs ended with it. Make new ones under Settings, AI connection. If that wasn\'t you, ask an admin to reset your sign-in.');
    expect(told?.text).not.toContain(THIRD_PASSWORD);
    robin.password = THIRD_PASSWORD;
    expect(one.cookies.get(SESSION)).not.toBe(before);
    expect([await status(one), await status(two), await half.step()]).toEqual([200, 401, 'sign-in']);
    const old = new Browser(world);
    old.cookies.set(SESSION, before);
    expect(await status(old)).toBe(401);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).status).toBe(400);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: THIRD_PASSWORD })).body).toEqual({ step: 'second-step' });
    // The marks of browsers from before the change are no marks any more; the one that chose the password has a new one.
    expect(world.core.team.deviceOf(two.cookies.get('sales-suite-device')!, (await person(robin.id))!)).toBeNull();
    expect(world.core.team.deviceOf(one.cookies.get('sales-suite-device')!, (await person(robin.id))!)).not.toBeNull();
    expect((await admin.browser.get('/team/log?what=password-changed')).body.lines[0].text).toBe('Robin Birchwood changed their password. Their 2 keys for AI programs ended with it.');
  });

  it('is a password that an admin resets: the old one opens nothing from that moment, and the new one is chosen with an invitation', async () => {
    const [one, half] = [await signIn(world, robin), new Browser(world)];
    await half.post('/api/team/sign-in', { loginName: 'robin', password: robin.password });
    const key = (await one.post('/team/ai-keys', { label: 'Laptop' })).body.key as string;
    const reset = await admin.browser.post(`/team/people/${robin.id}/reset`, { what: 'password', ...proof(world, admin) });
    expect(reset.status).toBe(200);
    expect(reset.body.person).toMatchObject({ id: robin.id, state: 'active', hasAuthenticator: true, invitedUntil: reset.body.expiresAt });
    expect(Date.parse(reset.body.expiresAt) - world.clock.now.getTime()).toBe(24 * HOUR);
    expect([await status(one), await half.step()]).toEqual([401, 'sign-in']);
    expect((await new Browser(world).get('/ai', { authorization: `Bearer ${key}`, origin: undefined })).status).toBe(401);
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(0);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: robin.password })).status).toBe(400);
    // A second reset is possible, and makes the first invitation worthless.
    const again = await admin.browser.post(`/team/people/${robin.id}/reset`, { what: 'password', ...proof(world, admin) });
    expect((await admin.browser.post(`/team/people/${robin.id}/reset`, { what: 'authenticator', ...proof(world, admin) })).status).toBe(409);
    const browser = new Browser(world);
    expect((await browser.post('/api/team/invitation', { token: tokenOf(reset.body.text), password: OTHER_PASSWORD })).status).toBe(404);
    expect((await browser.post('/api/team/invitation/look', { token: tokenOf(again.body.text) })).body).toMatchObject({ team: 'Example Office', name: 'Robin Birchwood', loginName: 'robin', what: 'password' });
    // The new password is chosen, and the code of the authenticator they have is asked next.
    expect((await browser.post('/api/team/invitation', { token: tokenOf(again.body.text), password: OTHER_PASSWORD })).body).toEqual({ step: 'second-step' });
    robin.password = OTHER_PASSWORD;
    expect((await browser.get('/session')).status).toBe(401);
    expect((await browser.post('/api/team/authenticator')).status).toBe(401);
    expect((await browser.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });
    expect((await admin.browser.get(`/team/log?who=${robin.id}&what=password-changed`)).body.lines[0].text).toBe('Robin Birchwood chose a new password after a reset.');
  });

  it('is an authenticator that an admin resets: codes and recovery codes of before are worth nothing, and the password alone opens nothing', async () => {
    const one = await signIn(world, robin);
    const reset = await admin.browser.post(`/team/people/${robin.id}/reset`, { what: 'authenticator', ...proof(world, admin) });
    expect(reset.body.person).toMatchObject({ hasAuthenticator: false, state: 'active' });
    expect(await status(one)).toBe(401);
    // The same answer as for a wrong password: nobody learns that the password was right.
    expect(await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: robin.password })).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    const browser = new Browser(world);
    const token = tokenOf(reset.body.text);
    expect((await browser.post('/api/team/invitation/look', { token })).body.what).toBe('authenticator');
    // This invitation asks for the present password, and a wrong one does not use it up.
    expect(await browser.post('/api/team/invitation', { token, password: 'not the password at all' })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect((await browser.post('/api/team/invitation', { token, password: robin.password })).body).toEqual({ step: 'set-up' });
    const old = { secret: robin.secret, codes: robin.codes };
    Object.assign(robin, await setUp(world, browser));
    expect(robin.secret).not.toBe(old.secret);
    expect(await status(browser)).toBe(200);
    const tried = new Browser(world);
    await tried.post('/api/team/sign-in', { loginName: 'robin', password: robin.password });
    expect((await tried.post('/api/team/second-step', { code: codeOf(world, old) })).status).toBe(400);
    expect((await tried.post('/api/team/second-step', { code: old.codes[0] })).status).toBe(400);
    expect((await tried.post('/api/team/second-step', { code: codeOf(world, robin) })).status).toBe(200);
  });

  it('is being switched off: nothing of before comes back when they are switched on again', async () => {
    const [one, half] = [await signIn(world, robin), new Browser(world)];
    await half.post('/api/team/sign-in', { loginName: 'robin', password: robin.password });
    const key = (await one.post('/team/ai-keys', { label: 'Laptop' })).body.key as string;
    const invited = await admin.browser.post(`/team/people/${robin.id}/off`, { giveTo: null });
    expect(invited.body).toMatchObject({ id: robin.id, state: 'off' });
    expect([await status(one), await half.step()]).toEqual([401, 'sign-in']);
    expect((await half.post('/api/team/second-step', { code: codeOf(world, robin) })).status).toBe(401);
    expect((await admin.browser.post(`/team/people/${robin.id}/on`)).body).toMatchObject({ state: 'active', hasAuthenticator: true });
    expect([await status(one), await half.step()]).toEqual([401, 'sign-in']);
    expect((await new Browser(world).get('/ai', { authorization: `Bearer ${key}`, origin: undefined })).status).toBe(401);
    expect(await (await signIn(world, robin)).step()).toBe('in');
  });

  it('is the command reset-admin, typed on the computer itself', async () => {
    const said: string[] = [];
    const wrong: string[] = [];
    const run = (...words: string[]): Promise<number> => runTeamCommand('reset-admin', words, {
      settings: () => settingsFrom({ DATABASE_URL: 'postgres://made-up/db' }), open: async () => ({ core: world.core, close: async () => undefined }), say: (line) => said.push(line), complain: (line) => wrong.push(line),
    });
    expect(await run('robin')).toBe(1);
    expect(await run('nobody')).toBe(1);
    expect(await run('dana', 'robin')).toBe(2);
    expect(await run('--all')).toBe(2);
    expect(said).toEqual([]);
    expect(wrong.join('\n')).toContain('Nobody with this sign-in name is an admin who is switched on.');
    expect(wrong.join('\n')).toContain('dana  (Dana Ashdown)');
    expect(await status(admin.browser)).toBe(200);
    const key = (await admin.browser.post('/team/ai-keys', { label: 'Desk', ...proof(world, admin) })).body.key as string;

    // Without a name it takes the only admin.
    expect(await run()).toBe(0);
    expect(said[0]).toBe('The sign-in of dana is reset. They are signed out everywhere, and their old password, authenticator and recovery codes are worth nothing.');
    const token = tokenOf(said.slice(3).join('\n'));
    expect(await status(admin.browser)).toBe(401);
    expect((await new Browser(world).get('/ai', { authorization: `Bearer ${key}`, origin: undefined })).status).toBe(401);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD })).status).toBe(400);
    // The invitation is in no table and no log line; only its hash is kept.
    expect(JSON.stringify((await world.core.db.query('SELECT * FROM team_invitations')).rows) + JSON.stringify(world.log)).not.toContain(token);

    const browser = new Browser(world);
    expect((await browser.post('/api/team/invitation/look', { token })).body).toMatchObject({ loginName: 'dana', what: 'join' });
    expect((await browser.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    const fresh = await setUp(world, browser);
    Object.assign(admin, { ...fresh, password: THIRD_PASSWORD, browser });
    expect((await browser.get('/team/people')).status).toBe(200);
    const lines = (await browser.get('/team/log?what=person-reset')).body.lines as { text: string; who: unknown; address: unknown }[];
    expect(lines[0]).toMatchObject({ text: 'The sign-in of Dana Ashdown was reset with the command reset-admin on the computer itself.', who: null, address: null });
    // With two admins the command wants a name.
    expect((await browser.send('PATCH', `/team/people/${robin.id}`, { role: 'admin', ...proof(world, admin) })).status).toBe(200);
    said.length = 0;
    wrong.length = 0;
    expect(await run()).toBe(1);
    expect(wrong[0]).toBe('Name the admin whose sign-in is to be reset: reset-admin <sign-in name>');
    expect(wrong.slice(1).sort()).toEqual(['  dana  (Dana Ashdown)', '  robin  (Robin Birchwood)']);
    expect(await status(browser)).toBe(200);

    // Whoever has a hand on the computer can do this. So every other admin finds it behind the bell, and the one it was done to does not.
    said.length = 0;
    expect(await run('dana')).toBe(0);
    const told = async (userId: string): Promise<string[]> => (await world.core.db.query<{ text: string }>("SELECT text FROM crm_notices WHERE user_id = $1 AND title = 'The sign-in of an admin was reset on the computer itself'", [userId])).rows.map((row) => row.text);
    expect(await told(robin.id)).toEqual(['The sign-in of Dana Ashdown was reset with the command reset-admin, on the computer or server that runs Sales Suite. Whoever did it holds an invitation for Dana Ashdown. If no admin did that, look who can get at that computer.']);
    expect(await told(admin.id)).toEqual([]);
    const again = new Browser(world);
    expect((await again.post('/api/team/invitation', { token: tokenOf(said.slice(3).join('\n')), password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    Object.assign(admin, { ...await setUp(world, again), password: THIRD_PASSWORD, browser: again });
    expect((await again.send('PATCH', `/team/people/${robin.id}`, { role: 'rep' })).status).toBe(200);
  });

  it('is not making new recovery codes, which only stops the old codes', async () => {
    const browser = admin.browser;
    expect((await browser.post('/api/team/recovery-codes', { password: admin.password })).status).toBe(400);
    expect((await browser.post('/api/team/recovery-codes', { password: admin.password, code: admin.codes[0] })).status).toBe(400);
    expect((await browser.post('/api/team/recovery-codes', { password: 'not the password at all', code: codeOf(world, admin) })).status).toBe(400);
    const made = await browser.post('/api/team/recovery-codes', { password: admin.password, code: codeOf(world, admin) });
    expect(made.status).toBe(200);
    expect(made.body.codes).toHaveLength(10);
    expect(new Set([...made.body.codes, ...admin.codes]).size).toBe(20);
    expect(await status(browser)).toBe(200);
    const tried = new Browser(world);
    await tried.post('/api/team/sign-in', { loginName: 'dana', password: admin.password });
    expect((await tried.post('/api/team/second-step', { code: admin.codes[0] })).status).toBe(400);
    expect((await tried.post('/api/team/second-step', { code: made.body.codes[0] })).status).toBe(200);
  });
});

async function person(id: string): Promise<{ userId: string; passwordAt: Date | null } | null> {
  const { rows: [row] } = await world.core.db.query<{ user_id: string; password_at: Date | string | null }>('SELECT user_id, password_at FROM team_people WHERE user_id = $1', [id]);
  return row ? { userId: row.user_id, passwordAt: row.password_at === null ? null : new Date(row.password_at) } : null;
}
