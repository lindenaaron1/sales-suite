import { request as httpsRequest } from 'node:https';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeCertificate, OFFICE_NAME } from '../../../src/server/office/certificate.js';
import { OfficeDoor } from '../../../src/server/office/door.js';
import { settingsFrom } from '../../../src/server/settings.js';
import { closeAfterRestore } from '../../../src/server/team/after-restore.js';
import { settleMode, teamOf } from '../../../src/server/team/state.js';
import { serverWorld } from '../world.js';
import { appCode, Browser, codeOf, count, DESKTOP_TOKEN, FIRST_ADMIN, join, later, OTHER_PASSWORD, PASSWORD, proof, signIn, teamWorld, THIRD_PASSWORD, turnOn, type Member, type TeamWorld } from './world.js';

describe('the settings of a server for a team', () => {
  const env = (more: Record<string, string>): Record<string, string> => ({ DATABASE_URL: 'postgres://made-up/db', ...more });

  it('need an address that is https and nothing but a host, and name what is missing without its value', () => {
    for (const address of [undefined, '', 'http://crm.example.com', 'crm.example.com', 'https://crm.example.com/crm', 'https://crm.example.com/?a=1', 'https://crm.example.com/#top', 'https://someone:hidden-word@crm.example.com', 'ftp://crm.example.com']) {
      const tried = (): unknown => settingsFrom(env({ TEAM_SERVER: '1', ...(address !== undefined && { PUBLIC_ADDRESS: address }) }));
      expect(tried, String(address)).toThrow('These settings are missing or not usable: PUBLIC_ADDRESS.');
    }
    expect(settingsFrom(env({ TEAM_SERVER: '1', PUBLIC_ADDRESS: ' https://crm.example.com/ ' })).publicAddress).toBe('https://crm.example.com');
    expect(settingsFrom(env({ TEAM_SERVER: '1', PUBLIC_ADDRESS: 'https://CRM.example.com:8443' })).publicAddress).toBe('https://crm.example.com:8443');
  });

  it('know no such address without the setting for a team', () => {
    expect(settingsFrom(env({ PUBLIC_ADDRESS: 'https://crm.example.com' }))).toMatchObject({ teamServer: false, publicAddress: null });
    expect(settingsFrom(env({ TEAM_SERVER: 'yes', PUBLIC_ADDRESS: 'https://crm.example.com' }))).toMatchObject({ teamServer: false, publicAddress: null });
  });
});

describe('how the program runs', () => {
  it('is settled at every start: a server for a team is one, and its team never becomes a program of one person elsewhere', async () => {
    const world = await serverWorld();
    try {
      const { db } = world.core;
      expect(await teamOf(db)).toMatchObject({ mode: 'solo', name: null, id: null, ownerId: world.me });
      expect(await settleMode(db, false, world.clock.now)).toBe('solo');
      expect(await settleMode(db, true, world.clock.now)).toBe('server');
      const { id } = await teamOf(db);
      expect(id).toMatch(/^[0-9a-f]{32}$/);
      // A second start changes nothing.
      expect(await settleMode(db, true, new Date(world.clock.now.getTime() + 1000))).toBe('server');
      expect((await teamOf(db)).id).toBe(id);
      expect(await settleMode(db, false, world.clock.now)).toBe('office');
      expect(await settleMode(db, false, world.clock.now)).toBe('office');
      expect((await teamOf(db)).id).toBe(id);
    } finally {
      await world.close();
    }
  });

  it('starts as a program of one person in a new database', async () => {
    const world = await serverWorld();
    try {
      expect((await world.core.db.query('SELECT mode, team, team_id, since FROM team_state')).rows).toEqual([{ mode: 'solo', team: null, team_id: null, since: null }]);
      for (const table of ['team_people', 'team_sessions', 'team_invitations', 'team_tries', 'team_ai_keys', 'team_ai', 'team_log', 'team_settings']) expect(await count(world, table), table).toBe(0);
    } finally {
      await world.close();
    }
  });
});

describe('a program of one person', () => {
  let world: TeamWorld;
  let page: Browser;
  beforeAll(async () => {
    world = await teamWorld();
    page = new Browser(world);
  });
  afterAll(() => world.close());

  it('asks nobody to sign in, and has nothing at the addresses of the sign-in', async () => {
    expect(await page.get('/api/team/state')).toMatchObject({ status: 200, body: { mode: 'solo', step: 'in', team: null } });
    const closed: [string, string, unknown?][] = [
      ['POST', '/api/team/sign-in', { loginName: 'owner', password: PASSWORD }], ['POST', '/api/team/second-step', { code: '123456' }], ['POST', '/api/team/sign-out'],
      ['PUT', '/api/team/password', { old: PASSWORD, next: OTHER_PASSWORD }], ['POST', '/api/team/invitation/look', { token: 'x' }], ['POST', '/api/team/invitation', { token: 'x', password: PASSWORD }],
      ['POST', '/api/team/claim', { code: 'x', team: 'T', name: 'N', loginName: 'someone', password: PASSWORD }], ['POST', '/api/team/authenticator'], ['POST', '/api/team/authenticator/confirm', { code: '123456' }],
      ['POST', '/api/team/recovery-codes', { password: PASSWORD, code: '123456' }],
    ];
    for (const [method, path, body] of closed) {
      expect(await page.send(method, path, body ?? {}), path).toMatchObject({ status: 404, body: { message: 'This program has no team. One person uses it without signing in.' } });
    }
    expect(page.lines).toEqual([]);
    for (const table of ['team_people', 'team_sessions', 'team_tries', 'team_log']) expect(await count(world, table), table).toBe(0);
  });

  it('answers the pages of the team with nothing, and works as before without a session', async () => {
    expect(await page.get('/team/sessions')).toMatchObject({ status: 200, body: [] });
    expect(await page.get('/team/ai-keys')).toMatchObject({ status: 200, body: [] });
    for (const [method, path] of [['GET', '/team/people'], ['GET', '/team/log'], ['DELETE', '/team/sessions'], ['POST', '/team/ai-keys'], ['POST', '/team/office/off'], ['GET', `/team/people/${world.me}/sessions`]] as const) {
      expect((await page.send(method, path, method === 'GET' ? undefined : {})).status, path).toBe(404);
    }
    // No cookie, no origin, as any program on this computer asks.
    const plain = await world.call('GET', '/session');
    expect(plain.status).toBe(200);
    expect(plain.body.user).toMatchObject({ id: world.me, role: 'owner' });
    expect(plain.body.settings).not.toHaveProperty('sign-out-after-minutes');
    expect((await world.ai('GET', '/ai')).status).toBe(200);
  });

  it('tells the health check everything, and how an AI program on this computer connects', async () => {
    const health = (await world.call('GET', '/api/health')).body as Record<string, unknown>;
    expect(health).toMatchObject({ ok: true, app: 'sales-suite', version: expect.any(String), busy: false, busyText: null });
    // The connection of an office adds its own part to this full answer. Nothing else is in it.
    expect(Object.keys(health).filter((key) => key !== 'office').sort()).toEqual(['app', 'busy', 'busyText', 'ok', 'version']);
    expect((await world.call('GET', '/api/this-computer')).body).toEqual({ ai: null });
  });

  it('lets the owner change their own name, and nothing make a second user', async () => {
    expect((await page.send('PATCH', `/records/User/${world.me}`, { values: { FirstName: 'Dana', Title: 'Founder' } })).status).toBe(200);
    expect(await page.send('PATCH', `/records/User/${world.me}`, { values: { IsActive: false } })).toMatchObject({ status: 403, body: { message: expect.stringContaining('The owner can\'t be switched off.') } });
    expect(await page.post('/records/User', { values: { LastName: 'Second', Username: 'second', Alias: 'second' } })).toMatchObject({ status: 403, body: { message: expect.stringContaining('No other user can be added.') } });
  });

  it('refuses to become a team with a weak password or a name that can\'t be one, and says everything at once', async () => {
    const tried = await page.post('/team/office/on', { team: '', name: '', loginName: 'a b', password: 'short' });
    expect(tried.status).toBe(400);
    for (const part of ['Give the team a name', 'Give your name.', 'The sign-in name needs 3 to 80 letters or figures', 'A password needs at least 12 characters.']) expect(tried.body.message).toContain(part);
    expect((await page.post('/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: 'dana ashdown example office' })).body.message).toContain('too easy to guess');
    expect((await page.post('/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: 'password1234' })).body.message).toContain('too easy to guess');
    expect((await page.post('/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: 'x'.repeat(257) })).body.message).toContain('at most 256 characters');
    expect((await teamOf(world.core.db)).mode).toBe('solo');
    expect(page.lines).toEqual([]);
  });

  it('can\'t be turned into a team by an AI program', async () => {
    expect((await world.ai('POST', '/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD })).status).toBe(403);
    for (const path of ['/team/office/on/confirm', '/team/office/on/finish']) expect((await world.ai('POST', path, { code: '123456' })).status, path).toBe(403);
    expect((await world.ai('GET', '/team/office/earlier')).status).toBe(403);
    expect((await teamOf(world.core.db)).mode).toBe('solo');
  });
});

describe('a program that was not installed', () => {
  it('can\'t become the main computer of an office', async () => {
    const world = await serverWorld({ core: { passwords: { cost: 10 } } });
    try {
      const tried = await new Browser(world).post('/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD });
      expect(tried).toMatchObject({ status: 409, body: { message: expect.stringContaining('installed on the main computer') } });
      expect((await teamOf(world.core.db)).mode).toBe('solo');
    } finally {
      await world.close();
    }
  });
});

describe('turning a team on and off', () => {
  let world: TeamWorld;
  let admin: Member;
  beforeAll(async () => { world = await teamWorld({ leads: 3 }); });
  afterAll(() => world.close());

  it('makes the owner the first admin only when their authenticator works and they have seen the recovery codes: until then nothing changes', async () => {
    await world.call('PUT', '/settings', { key: 'currency', value: 'EUR' });
    const leads = await count(world, 'o_lead', 'ownerid = $1', [world.me]);
    expect(leads).toBeGreaterThanOrEqual(3);
    const browser = new Browser(world);
    const [opened, closed] = [vi.spyOn(world.core.office, 'opened'), vi.spyOn(world.core.office, 'closed')];
    /** The program of one person, as it was: no team, nobody to sign in, nothing kept for later, no cookie. */
    const asBefore = async (when: string): Promise<void> => {
      expect(await teamOf(world.core.db), when).toMatchObject({ mode: 'solo', name: null, id: null, ownerId: world.me });
      for (const table of ['team_people', 'team_sessions', 'team_log']) expect(await count(world, table), `${when}: ${table}`).toBe(0);
      expect((await world.call('GET', '/session')).body.user, when).toMatchObject({ id: world.me, role: 'owner' });
      expect(await new Browser(world).step(), when).toBe('in');
      expect(browser.lines, when).toEqual([]);
      expect(opened, when).not.toHaveBeenCalled();
    };

    // The second and the third step without the first.
    expect(await browser.post('/team/office/on/confirm', { code: '123456' })).toMatchObject({ status: 400, body: { message: expect.stringContaining('was not started') } });
    expect(await browser.post('/team/office/on/finish')).toMatchObject({ status: 400, body: { message: expect.stringContaining('was not started') } });
    expect((await browser.get('/team/office/earlier')).body).toEqual([]);

    const on = await browser.post('/team/office/on', { team: '  Example   Office ', name: 'Dana  Ashdown', loginName: ' Dana ', password: PASSWORD });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ address: expect.stringMatching(/^otpauth:\/\/totp\//), secret: expect.stringMatching(/^[A-Z2-7]{32}$/), start: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) });
    const { secret, address, start } = on.body as { secret: string; address: string; start: string };
    expect(decodeURIComponent(address)).toContain('Sales Suite (Example Office):dana');
    expect(address).toContain(`secret=${secret}`);
    await asBefore('after the form');

    // No way around the code, and a wrong one changes nothing.
    expect(await browser.post('/team/office/on/finish', { start })).toMatchObject({ status: 400, body: { message: expect.stringContaining('Type a code from your authenticator app first.') } });
    // The two steps that follow belong to this start: without its name, or with another one, they are refused and change nothing.
    const OTHER_WINDOW = { status: 409, body: { message: 'Turning team mode on was started once more, in another window, and only the last start counts. Go on there, or start it again here.' } };
    for (const named of [{}, { start: 'A'.repeat(22) }, { start: 5 }, { start: [start] }]) {
      expect(await browser.post('/team/office/on/confirm', { code: appCode(secret, world.clock.now), ...named }), JSON.stringify(named)).toMatchObject(OTHER_WINDOW);
      expect(await browser.post('/team/office/on/finish', named), JSON.stringify(named)).toMatchObject(OTHER_WINDOW);
    }
    later(world);
    for (const code of ['', 'abcdef', appCode(secret, world.clock.now, 100)]) {
      expect(await browser.post('/team/office/on/confirm', { code, start }), code).toMatchObject({ status: 400, body: { message: expect.stringContaining('This code isn\'t right.') } });
    }
    // The code of another authenticator is as wrong as any.
    expect((await browser.post('/team/office/on/confirm', { code: appCode('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', world.clock.now), start })).status).toBe(400);
    // A phone whose clock is a few minutes off is told so.
    expect((await browser.post('/team/office/on/confirm', { code: appCode(secret, new Date(world.clock.now.getTime() + 4 * 60_000)), start })).body.message).toContain('differ by about 4 minutes');
    await asBefore('after wrong codes');

    const confirmed = await browser.post('/team/office/on/confirm', { code: appCode(secret, world.clock.now), start });
    expect(confirmed.status).toBe(200);
    const codes = (confirmed.body as { codes: string[] }).codes;
    expect(codes).toHaveLength(10);
    for (const code of codes) expect(code).toMatch(/^([A-HJ-NP-Z2-9]{6}-){3}[A-HJ-NP-Z2-9]{6}$/);
    // Whoever closes the page here has lost nothing: the codes were shown, and still there is no team.
    await asBefore('after the right code');

    const finished = await browser.post('/team/office/on/finish', { start });
    expect(finished).toMatchObject({ status: 200, body: { step: 'in' } });
    expect(await teamOf(world.core.db)).toMatchObject({ mode: 'office', name: 'Example Office', id: expect.stringMatching(/^[0-9a-f]{32}$/), ownerId: world.me, settings: { 'time-zone': 'America/Chicago', currency: 'EUR' } });
    const { rows: people } = await world.core.db.query<{ otp_secret: string; recovery_hashes: string[] }>('SELECT user_id, login_name, role_id, state, otp_secret, recovery_hashes, set_up_until, wrong_tries FROM team_people');
    expect(people).toEqual([{ user_id: world.me, login_name: 'dana', role_id: 'admin', state: 'active', otp_secret: expect.any(String), recovery_hashes: expect.any(Array), set_up_until: null, wrong_tries: 0 }]);
    // The secret is kept sealed, and of the recovery codes only what tells a right one from a wrong one.
    expect(people[0]!.otp_secret).not.toContain(secret);
    expect(world.core.team.unseal(people[0]!.otp_secret)).toBe(secret);
    expect(people[0]!.recovery_hashes).toHaveLength(10);
    expect(JSON.stringify(people)).not.toContain(codes[0]);

    // From this moment the program is closed, on this computer too, and whoever turned the team on is in.
    expect((await world.call('GET', '/session')).status).toBe(401);
    expect(await new Browser(world).step()).toBe('sign-in');
    expect(await browser.step()).toBe('in');
    expect(browser.line('sales-suite-session')).toMatch(/HttpOnly/i);
    // An admin can sign in with both steps: the office is told once, and was never told to close.
    expect([opened.mock.calls.length, closed.mock.calls.length]).toEqual([1, 0]);
    opened.mockRestore();
    closed.mockRestore();
    // Nothing is left of the start: the third step does not work twice.
    expect((await browser.post('/team/office/on/finish', { start })).status).toBe(409);

    // The code that showed the authenticator to work counts once, like every code. The next one and a recovery code sign in.
    const other = new Browser(world);
    expect((await other.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD })).body.step).toBe('second-step');
    expect((await other.post('/api/team/second-step', { code: appCode(secret, world.clock.now) })).status).toBe(400);
    expect((await other.post('/api/team/second-step', { code: codes[9] })).status).toBe(200);
    admin = { id: world.me, loginName: 'dana', password: PASSWORD, secret, codes: codes.slice(0, 9), browser };
    await signIn(world, admin);

    const session = await browser.get('/session');
    expect(session.body.user).toMatchObject({ id: world.me, name: 'Dana Ashdown', role: 'admin', timeZone: 'America/Chicago' });
    expect(session.body.settings).toMatchObject({ currency: 'EUR', 'sign-out-after-minutes': 30 });
    // Every record keeps its owner.
    expect([await count(world, 'o_lead', 'ownerid = $1', [world.me]), await count(world, 'o_lead')]).toEqual([leads, leads]);
    const { lines } = (await browser.get('/team/log')).body as { lines: { what: string; text: string }[] };
    expect(lines.at(-1)).toMatchObject({ what: 'team-on', text: 'Dana Ashdown turned team mode on and is its first admin.' });
  });

  it('forgets a start that is left lying, that gets ten wrong codes, or that another start follows', async () => {
    const other = await teamWorld();
    try {
      const page = new Browser(other);
      let named = '';
      const start = async (): Promise<string> => {
        const { secret: made, start: name } = (await page.post('/team/office/on', FIRST_ADMIN)).body as { secret: string; start: string };
        named = name;
        return made;
      };
      const solo = async (): Promise<void> => {
        expect((await teamOf(other.core.db)).mode).toBe('solo');
        expect(await count(other, 'team_people')).toBe(0);
      };

      // A quarter of an hour, as for every set-up of an authenticator.
      let secret = await start();
      later(other);
      expect((await page.post('/team/office/on/confirm', { code: appCode(secret, other.clock.now), start: named })).status).toBe(200);
      later(other, 15 * 60_000);
      expect(await page.post('/team/office/on/finish', { start: named })).toMatchObject({ status: 400, body: { message: expect.stringContaining('took too long') } });
      await solo();

      // Ten wrong codes: the right one comes too late.
      secret = await start();
      later(other);
      for (let i = 1; i <= 10; i += 1) {
        expect((await page.post('/team/office/on/confirm', { code: appCode(secret, other.clock.now, 100), start: named })).body.message, String(i)).toContain(i < 10 ? 'This code isn\'t right.' : 'Too many codes were not right.');
      }
      expect(await page.post('/team/office/on/confirm', { code: appCode(secret, other.clock.now), start: named })).toMatchObject({ status: 400, body: { message: expect.stringContaining('was not started') } });
      await solo();

      // A second start takes the place of the first, with a secret of its own.
      const first = await start();
      const window1 = named;
      const second = await start();
      expect(second).not.toBe(first);
      expect(named).not.toBe(window1);
      later(other);
      expect((await page.post('/team/office/on/confirm', { code: appCode(first, other.clock.now), start: named })).status).toBe(400);
      // The window of the first start is at its recovery codes, or thinks so: its last step turns on nothing, and not with the names of the second.
      expect((await page.post('/team/office/on/confirm', { code: appCode(first, other.clock.now), start: window1 })).status).toBe(409);
      expect((await page.post('/team/office/on/confirm', { code: appCode(second, other.clock.now), start: named })).status).toBe(200);
      expect((await page.post('/team/office/on/finish', { start: window1 })).status).toBe(409);
      await solo();
      expect((await page.post('/team/office/on/finish', { start: named })).body).toEqual({ step: 'in' });
      expect((await teamOf(other.core.db)).mode).toBe('office');
      expect(other.core.team.unseal((await other.core.db.query<{ otp_secret: string }>('SELECT otp_secret FROM team_people')).rows[0]!.otp_secret)).toBe(second);
    } finally {
      await other.close();
    }
  });

  it('can\'t be turned on twice', async () => {
    expect((await admin.browser.post('/team/office/on', { team: 'Another', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD })).status).toBe(409);
    for (const path of ['/team/office/on/confirm', '/team/office/on/finish']) expect((await admin.browser.post(path, { code: '123456' })).status, path).toBe(409);
    expect((await new Browser(world).post('/team/office/on', { team: 'Another', name: 'Mallory', loginName: 'mallory', password: OTHER_PASSWORD })).status).toBe(401);
    for (const path of ['/team/office/on/confirm', '/team/office/on/finish']) expect((await new Browser(world).post(path, { code: '123456' })).status, path).toBe(401);
    expect((await new Browser(world).get('/team/office/earlier')).status).toBe(401);
    expect((await admin.browser.get('/team/office/earlier')).body).toEqual([]);
    expect((await teamOf(world.core.db)).name).toBe('Example Office');
  });

  it('is turned on once when the last button is pressed six times in the same moment', async () => {
    const other = await teamWorld();
    try {
      const page = new Browser(other);
      const { secret, start } = (await page.post('/team/office/on', FIRST_ADMIN)).body as { secret: string; start: string };
      later(other);
      expect((await page.post('/team/office/on/confirm', { code: appCode(secret, other.clock.now), start })).status).toBe(200);
      // Six windows of the one person. Of two who press at the same moment, one is first; the others find a team, in which they are not signed in.
      const answers = await Promise.all(Array.from({ length: 6 }, () => new Browser(other).post('/team/office/on/finish', { start })));
      expect(answers.filter((answer) => answer.status === 200).map((answer) => answer.body)).toEqual([{ step: 'in' }]);
      for (const answer of answers.filter((one) => one.status !== 200)) expect([401, 409]).toContain(answer.status);
      expect([await count(other, 'team_people'), await count(other, 'team_sessions'), await count(other, 'team_log', "what = 'team-on'")]).toEqual([1, 1, 1]);
    } finally {
      await other.close();
    }
  });

  it('lets nobody change a person through the records any more, the admin neither', async () => {
    expect(await admin.browser.send('PATCH', `/records/User/${world.me}`, { values: { FirstName: 'Other' } })).toMatchObject({ status: 403, body: { message: expect.stringContaining('on the page People in Settings') } });
    expect(await admin.browser.post('/records/User', { values: { LastName: 'Second', Username: 'second', Alias: 'second' } })).toMatchObject({ status: 403, body: { message: expect.stringContaining('People are added on the page People in Settings') } });
  });

  it('keeps one time zone, one currency and one time without a click for everybody, chosen by an admin', async () => {
    const robin = await join(world, admin, { loginName: 'robin' });
    // A page that only says where its browser is changes nothing, whoever it is.
    for (const browser of [robin.browser, admin.browser]) expect(await browser.send('PUT', '/time-zone', { timeZone: 'Europe/Berlin', chosen: false })).toMatchObject({ status: 200, body: { timeZone: 'America/Chicago' } });
    expect((await robin.browser.send('PUT', '/time-zone', { timeZone: 'Europe/Berlin', chosen: true })).status).toBe(403);
    expect((await robin.browser.send('PUT', '/settings', { key: 'currency', value: 'USD' })).status).toBe(403);
    expect((await robin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value: 60 })).status).toBe(403);
    expect((await robin.browser.send('PUT', '/settings', { key: 'another-setting', value: 1 })).status).toBe(200);
    for (const value of [14, 721, 30.5, '60', true]) expect((await admin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value })).status, String(value)).toBe(400);
    expect((await admin.browser.send('PUT', '/settings', { key: 'sign-out-after-minutes', value: 45 })).status).toBe(200);
    expect((await admin.browser.send('PUT', '/time-zone', { timeZone: 'Europe/Berlin', chosen: true })).body).toEqual({ timeZone: 'Europe/Berlin' });
    const seen = (await robin.browser.get('/session')).body;
    expect(seen.user).toMatchObject({ role: 'rep', timeZone: 'Europe/Berlin' });
    expect(seen.settings).toMatchObject({ currency: 'EUR', 'sign-out-after-minutes': 45, 'another-setting': 1 });
    expect((await admin.browser.send('PUT', '/time-zone', { timeZone: 'America/Chicago', chosen: true })).status).toBe(200);
  });

  it('is turned off only by an admin who gives their password and a code again', async () => {
    const robin = await signIn(world, { loginName: 'robin', password: OTHER_PASSWORD, secret: (await memberSecret(world, 'robin')) });
    expect((await robin.post('/team/office/off', { password: OTHER_PASSWORD, code: '123456' })).status).toBe(403);
    expect(await admin.browser.post('/team/office/off', { password: 'not the password at all', code: codeOf(world, admin) })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect((await admin.browser.post('/team/office/off', { password: PASSWORD })).status).toBe(400);
    later(world);
    expect((await admin.browser.post('/team/office/off', { password: PASSWORD, code: appCode(admin.secret, world.clock.now, 5) })).status).toBe(400);
    expect((await teamOf(world.core.db)).mode).toBe('office');

    const key = (await admin.browser.post('/team/ai-keys', { label: 'Desk', ...proof(world, admin) })).body.key as string;
    const modes: string[] = [];
    const closed = vi.spyOn(world.core.office, 'closed').mockImplementation(async () => { modes.push((await teamOf(world.core.db)).mode); });
    const off = await admin.browser.post('/team/office/off', { password: PASSWORD, code: codeOf(world, admin) });
    expect(off).toMatchObject({ status: 200, body: { ok: true } });
    // The office is told before anything ends, so that nobody is half in, and once more when the team is off: somebody who finished
    // their sign-in in between may have opened the door again.
    expect(modes).toEqual(['office', 'solo']);
    closed.mockRestore();
    expect(await teamOf(world.core.db)).toMatchObject({ mode: 'solo', name: 'Example Office', ownerId: world.me });
    for (const table of ['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']) expect(await count(world, table), table).toBe(0);
    // The people and the history stay, for a team that is turned on again.
    expect(await count(world, 'team_people')).toBe(2);
    expect((await world.core.db.query<{ what: string }>('SELECT what FROM team_log ORDER BY id DESC LIMIT 1')).rows[0]!.what).toBe('team-off');

    // One person again: no sign-in, also without the cookies of before, and their own settings back.
    const plain = await world.call('GET', '/session');
    expect(plain.status).toBe(200);
    expect(plain.body.user).toMatchObject({ id: world.me, role: 'owner', timeZone: 'America/Chicago' });
    expect(plain.body.settings).toMatchObject({ currency: 'EUR' });
    expect(plain.body.settings).not.toHaveProperty('sign-out-after-minutes');
    expect(await new Browser(world).step()).toBe('in');
    expect((await robin.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).status).toBe(404);
    // In a program of one person an AI program needs no key, and the key of before means nothing.
    expect((await world.call('GET', '/ai', undefined, { 'x-ai': '1', authorization: `Bearer ${key}` })).status).toBe(200);
    expect((await world.call('GET', '/api/health')).body).toHaveProperty('busy');
  });

  it('can be turned on again, with a new password and a new authenticator for the admin; of the people of before only those who are named sign in again', async () => {
    const { rows: [robin] } = await world.core.db.query<{ id: string }>("SELECT user_id AS id FROM team_people WHERE login_name = 'robin'");
    const robinSecret = await memberSecret(world, 'robin');
    // Whoever turns the team on sees who is there from before. They themself are not in the list.
    expect((await world.call('GET', '/team/office/earlier')).body).toEqual([{ id: robin!.id, name: 'Robin Birchwood', loginName: 'robin', role: 'Rep', admin: false, state: 'active' }]);

    // Nobody is named: nobody of before signs in.
    const again = await turnOn(world);
    expect(await again.browser.step()).toBe('in');
    expect(again.secret).not.toBe(admin.secret);
    const listed = async (browser: Browser): Promise<unknown> => ((await browser.get('/team/people')).body as { loginName: string; state: string; role: string }[]).map((p) => [p.loginName, p.role, p.state]);
    expect(await listed(again.browser)).toEqual([['dana', 'admin', 'active'], ['robin', 'rep', 'off']]);
    expect(await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    const { lines } = (await again.browser.get('/team/log')).body as { lines: { what: string; text: string }[] };
    expect(lines.find(({ what }) => what === 'team-on')!.text).toBe('Dana Ashdown turned team mode on and is its first admin. Of the 1 person of the team before, 0 may sign in again and 1 was switched off: Robin Birchwood.');
    // The recovery codes of the first time are worth nothing.
    const browser = new Browser(world);
    await browser.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD });
    expect((await browser.post('/api/team/second-step', { code: admin.codes[0] })).status).toBe(400);
    expect((await browser.post('/api/team/second-step', { code: again.codes.pop() })).status).toBe(200);

    // Switched on by the admin, Robin has the password and the authenticator from before.
    expect((await again.browser.post(`/team/people/${robin!.id}/on`)).status).toBe(200);
    await signIn(world, { loginName: 'robin', password: OTHER_PASSWORD, secret: robinSecret });

    // A second admin joins. Off and on once more, and this time Robin is named: the other admin of before is not, and stays out.
    const kim = await join(world, again, { loginName: 'kim', role: 'admin', firstName: 'Kim', lastName: 'Alder' }, THIRD_PASSWORD);
    expect((await kim.browser.get('/team/people')).status).toBe(200);
    expect((await again.browser.post('/team/office/off', proof(world, again))).status).toBe(200);
    const before = (await world.call('GET', '/team/office/earlier')).body as { loginName: string; admin: boolean; state: string }[];
    expect(before.map((p) => [p.loginName, p.admin, p.state])).toEqual([['robin', false, 'active'], ['kim', true, 'active']]);
    const third = await turnOn(world, {}, [robin!.id, 'nobody-has-this-id']);
    expect(await listed(third.browser)).toEqual([['kim', 'admin', 'off'], ['dana', 'admin', 'active'], ['robin', 'rep', 'active']]);
    await signIn(world, { loginName: 'robin', password: OTHER_PASSWORD, secret: robinSecret });
    const out = new Browser(world);
    expect(await out.post('/api/team/sign-in', { loginName: 'kim', password: THIRD_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    expect((await kim.browser.get('/team/people')).status).toBe(401);
    expect(((await third.browser.get('/team/log')).body as { lines: { what: string; text: string }[] }).lines.find(({ what }) => what === 'team-on')!.text)
      .toBe('Dana Ashdown turned team mode on and is its first admin. Of the 2 people of the team before, 1 may sign in again and 1 was switched off: Kim Alder.');
  });
});

describe('the health check and stopping the program in a team', () => {
  let world: TeamWorld;
  beforeAll(async () => {
    world = await teamWorld();
    await turnOn(world);
  });
  afterAll(() => world.close());

  it('tells a stranger only that the program is there', async () => {
    expect((await world.call('GET', '/api/health')).body).toEqual({ ok: true, app: 'sales-suite', version: expect.any(String) });
    expect((await world.call('GET', '/api/health', undefined, { 'x-desktop-token': 'not-the-token' })).body).not.toHaveProperty('busy');
    expect((await new Browser(world, { address: '192.168.1.20' }).get('/api/health', { 'x-desktop-token': DESKTOP_TOKEN })).body).not.toHaveProperty('busy');
    expect((await world.call('GET', '/api/health', undefined, { 'x-desktop-token': DESKTOP_TOKEN, 'x-forwarded-for': '127.0.0.1' })).body).not.toHaveProperty('busy');
    expect((await world.call('GET', '/api/health', undefined, { 'x-desktop-token': DESKTOP_TOKEN })).body).toMatchObject({ ok: true, busy: false, busyText: null });
  });

  it('is stopped by the program on the desktop of this computer and by nobody else', async () => {
    let stopped = 0;
    const other = await teamWorld({ app: { shutdown: { token: DESKTOP_TOKEN, stop: () => { stopped += 1; } } } });
    try {
      for (const mode of ['solo', 'office']) {
        if (mode === 'office') await turnOn(other);
        expect((await other.call('POST', '/api/shutdown')).status).toBe(403);
        expect((await other.call('POST', '/api/shutdown', undefined, { 'x-desktop-token': 'not-the-token' })).status).toBe(403);
        expect((await new Browser(other, { address: '192.168.1.20' }).send('POST', '/api/shutdown', undefined, { 'x-desktop-token': DESKTOP_TOKEN, origin: undefined })).status).toBe(403);
        expect((await other.call('POST', '/api/shutdown', undefined, { 'x-desktop-token': DESKTOP_TOKEN, via: '1.1 proxy' })).status).toBe(403);
        expect(stopped).toBe(mode === 'solo' ? 0 : 1);
        expect((await other.call('POST', '/api/shutdown', undefined, { 'x-desktop-token': DESKTOP_TOKEN })).status).toBe(202);
        expect(stopped).toBe(mode === 'solo' ? 1 : 2);
      }
    } finally {
      await other.close();
    }
  });
});

/** The secret of somebody's authenticator, read where only the server can: for a second sign-in of the same person in a test. */
async function memberSecret(world: TeamWorld, loginName: string): Promise<string> {
  const { rows: [row] } = await world.core.db.query<{ otp_secret: string }>('SELECT otp_secret FROM team_people WHERE login_name = $1', [loginName]);
  return world.core.team.unseal(row!.otp_secret);
}

describe('the door for the other computers of an office, in front of a program without a team', () => {
  let world: TeamWorld;
  let door: OfficeDoor;
  let port: number;
  beforeAll(async () => {
    world = await teamWorld({ leads: 1 });
    const { pem } = await makeCertificate();
    door = new OfficeDoor({ pem, teamId: 'made-up-team', handle: (request, answer) => world.app.routing(request, answer), hello: () => ({}), lets: () => true });
    port = (await door.open([{ address: '127.0.0.1', name: 'lo', bits: 8 } as never], 4697))!;
  });
  afterAll(async () => {
    await door.close();
    await world.close();
  });

  /** A request as a joined computer makes it: over TLS, with the team's id, and with any address it likes in `Host`. */
  const through = (method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<{ readonly status: number; readonly text: string; readonly cookie: string }> =>
    new Promise((done, failed) => {
      const sent = body === undefined ? undefined : JSON.stringify(body);
      const request = httpsRequest({ host: '127.0.0.1', port, method, path, servername: OFFICE_NAME, rejectUnauthorized: false, headers: { host: '127.0.0.1:4620', 'x-team': 'made-up-team', ...(sent !== undefined && { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(sent)) }), ...headers } }, (answer) => {
        let text = '';
        answer.on('data', (part) => { text += String(part); });
        // What a browser would send back: the cookies it was given.
        answer.on('end', () => done({ status: answer.statusCode ?? 0, text, cookie: (answer.headers['set-cookie'] ?? []).map((line) => line.split(';')[0]!).join('; ') }));
      });
      request.on('error', failed);
      request.end(sent);
    });

  it('answers nothing: no record, no page, no health check, and nobody is taken for the one person', async () => {
    expect(port).toBeGreaterThan(0);
    expect((await teamOf(world.core.db)).mode).toBe('solo');
    // The same requests on this computer itself are the one person's.
    expect((await world.call('GET', '/session')).status).toBe(200);
    for (const [method, path] of [['GET', '/api/crm/session'], ['GET', '/api/crm/records/Lead'], ['GET', '/api/crm/ai'], ['GET', '/api/team/state'], ['GET', '/api/health'], ['GET', '/'], ['GET', '/crm/leads'], ['POST', '/api/crm/team/office/on']] as const) {
      const answer = await through(method, path, { origin: 'http://127.0.0.1:4620', 'sec-fetch-site': 'same-origin' });
      expect([path, answer.status]).toEqual([path, 404]);
      expect(answer.text).not.toMatch(/Ashdown|owner|"user"|"busy"/);
    }
    expect((await through('GET', '/api/crm/session', { 'x-ai': '1' })).status).toBe(404);
  });

  it('answers again once there is a team, to whoever signs in', async () => {
    const admin = await turnOn(world);
    const state = await through('GET', '/api/team/state');
    expect(state.status).toBe(200);
    expect(JSON.parse(state.text)).toMatchObject({ mode: 'office', step: 'sign-in' });
    expect((await through('GET', '/api/crm/session')).status).toBe(401);

    // Off again: the same closed door as before.
    expect((await admin.browser.post('/team/office/off', { password: PASSWORD, code: codeOf(world, admin) })).status).toBe(200);
    expect((await through('GET', '/api/team/state')).status).toBe(404);
    expect((await through('GET', '/api/crm/session')).status).toBe(404);
  });

  it('lets no admin in from another computer after a restore, until an admin at the main computer has looked at the people', async () => {
    const admin = await turnOn(world);
    await closeAfterRestore(world.core, '2026-12-01T08:00:00.000Z', null, world.clock.now);
    const page = { origin: 'http://127.0.0.1:4620', 'sec-fetch-site': 'same-origin' };
    /** Both steps at another computer of the office; gives the answer to the right code. */
    const elsewhere = async (): Promise<{ readonly status: number; readonly text: string }> => {
      const first = await through('POST', '/api/team/sign-in', page, { loginName: 'dana', password: PASSWORD });
      expect([first.status, JSON.parse(first.text)]).toEqual([200, { step: 'second-step' }]);
      return through('POST', '/api/team/second-step', { ...page, cookie: first.cookie }, { code: codeOf(world, admin) });
    };
    const refused = await elsewhere();
    expect(refused.status).toBe(403);
    expect(JSON.parse(refused.text).message).toBe('A backup was restored on the main computer. An admin signs in there first, in Sales Suite itself, and looks at the list of people. After that you can sign in here again.');
    // At the main computer the same admin is in, and looks.
    const here = await signIn(world, admin);
    expect((await here.post('/team/after-restore/seen', { off: [] })).body).toEqual({ ok: true, switchedOff: 0 });
    expect((await elsewhere()).status).toBe(200);
  });
});
