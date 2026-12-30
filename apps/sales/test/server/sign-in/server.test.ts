import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClosableDatabase } from '@sales-suite/platform/db';
import { settingsFrom } from '../../../src/server/settings.js';
import { newClaimCode } from '../../../src/server/team/invitations.js';
import { ADMIN_THERE, isTeamCommand, NO_DATABASE, runTeamCommand } from '../../../src/server/team/sign-in-commands.js';
import { claim as claimIt } from '../../../src/server/team/sign-in.js';
import { teamOf } from '../../../src/server/team/state.js';
import { serverWorld, type ServerWorld } from '../world.js';
import { addPerson, Browser, codeOf, count, later, OTHER_PASSWORD, PASSWORD, setUp, signIn, SITE, teamServer, teamTables, teamWorld, THIRD_PASSWORD, turnOn, visitor, type Member, type TeamWorld } from './world.js';

const SESSION = '__Host-sales-suite-session';
const DEVICE = '__Host-sales-suite-device';
const CODE = /^([A-HJ-NP-Z2-9]{6}-){3}[A-HJ-NP-Z2-9]{6}$/;

/** Runs a command about the team against a world's database, as `node server.mjs <command>` does against the real one. */
async function command(world: ServerWorld, word: 'claim-code' | 'reset-admin', words: readonly string[] = [], env: Record<string, string> = { DATABASE_URL: 'postgres://made-up/db', TEAM_SERVER: '1', PUBLIC_ADDRESS: SITE }) {
  const [said, wrong]: [string[], string[]] = [[], []];
  const { db } = world.core;
  const database = (): ClosableDatabase => ({ query: (...all: Parameters<typeof db.query>) => db.query(...all), transaction: (work: Parameters<typeof db.transaction>[0]) => db.transaction(work), close: async () => undefined }) as unknown as ClosableDatabase;
  const code = await runTeamCommand(word, words, { settings: () => settingsFrom(env), database, open: async () => ({ core: world.core, close: async () => undefined }), say: (line) => said.push(line), complain: (line) => wrong.push(line) });
  return { code, said, wrong };
}

let world: TeamWorld;
let admin: Member;
/** How many records the one person had before there was a team. */
let leads: number;
beforeAll(async () => {
  world = await teamServer({ leads: 2 });
  leads = await count(world, 'o_lead', 'ownerid = $1', [world.me]);
});
afterAll(() => world.close());

const claim = (browser: Browser, code: string, more: Record<string, unknown> = {}) => browser.post('/api/team/claim', { code, team: 'Example Team', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD, ...more });

describe('a new server for a team', () => {
  it('answers at its one address only, and at its inner one for the health check alone', async () => {
    const browser = new Browser(world, visitor());
    expect((await browser.get('/api/team/state')).body).toEqual({ mode: 'server', step: 'claim', team: null });
    expect((await browser.get('/api/health')).body).toEqual({ ok: true, app: 'sales-suite', version: expect.any(String) });
    // What the container asks itself.
    const inner = new Browser(world);
    const health = await inner.get('/api/health', { origin: undefined });
    expect([health.status, health.bytes.toString()]).toEqual([200, expect.stringContaining('"app":"sales-suite"')]);
    expect(health.body).not.toHaveProperty('busy');
    for (const path of ['/api/team/state', '/session', '/api/this-computer', '/api/team/claim', '/']) {
      expect(await inner.send(path === '/api/team/claim' ? 'POST' : 'GET', path, undefined, { origin: undefined }), path).toMatchObject({ status: 403, body: { message: 'This program only answers at https://crm.example.com.' } });
    }
    for (const host of ['evil.example.com', 'crm.example.com:8443', 'crm.example.com.evil.example.com', 'localhost:4620', '203.0.113.5']) expect((await browser.get('/api/team/state', { host })).status, host).toBe(403);
    for (const origin of ['http://crm.example.com', 'https://evil.example.com', 'http://127.0.0.1:4620', 'https://crm.example.com:8443', 'null']) expect((await browser.get('/api/team/state', { origin })).status, origin).toBe(403);
    expect((await browser.get('/api/team/state', { host: 'CRM.Example.com', origin: 'HTTPS://CRM.EXAMPLE.COM' })).status).toBe(200);
    expect((await browser.get('/api/team/state', { 'sec-fetch-site': 'cross-site', origin: undefined })).status).toBe(403);
  });

  it('is closed to everybody until it is claimed, and shows nothing of the data it holds', async () => {
    const browser = new Browser(world, visitor());
    for (const [method, path] of [['GET', '/session'], ['GET', '/team/people'], ['POST', '/query'], ['GET', '/api/this-computer'], ['POST', '/team/office/on'], ['GET', '/ai']] as const) {
      expect((await browser.send(method, path, method === 'GET' ? undefined : {})).status, path).toBe(401);
    }
    expect((await browser.post('/api/team/sign-in', { loginName: 'owner', password: PASSWORD })).status).toBe(400);
    expect((await browser.get('/ai', { 'x-ai': '1', origin: undefined })).status).toBe(401);
    expect((await browser.post('/api/shutdown')).status).toBe(403);
  });

  it('gets its first admin from whoever can run a command on the server itself', async () => {
    expect([isTeamCommand('claim-code'), isTeamCommand('reset-admin'), isTeamCommand('backup'), isTeamCommand(undefined)]).toEqual([true, true, false, false]);
    const first = await command(world, 'claim-code');
    expect(first).toMatchObject({ code: 0, wrong: [] });
    expect(first.said).toEqual([expect.stringMatching(CODE)]);
    const second = await command(world, 'claim-code');
    expect(second.said[0]).not.toBe(first.said[0]);
    // Only the hash of the newest code is kept.
    expect(await count(world, 'team_invitations', "what = 'claim'")).toBe(1);
    expect(JSON.stringify(await teamTables(world))).not.toContain(second.said[0]!.replaceAll('-', '').slice(0, 12));
    expect((await command(world, 'claim-code', ['again'])).code).toBe(2);
    expect((await command(world, 'claim-code', ['--force'])).code).toBe(2);

    const browser = new Browser(world, visitor());
    const hashes = world.core.team.passwords.hashes;
    for (const wrong of [first.said[0]!, 'ABCDEF-ABCDEF-ABCDEF-ABCDEF', '', 'x', 12, null]) {
      expect(await claim(browser, wrong as string), String(wrong)).toMatchObject({ status: 400, body: { message: expect.stringContaining('This code isn\'t right, or a newer one was made since.') } });
    }
    // The code is looked at first: without it no password is judged or hashed, and a form with faults says only that the code is wrong.
    expect(world.core.team.passwords.hashes).toBe(hashes);
    expect((await claim(browser, 'ABCDEF-ABCDEF-ABCDEF-ABCDEF', { password: 'short', team: '' })).body.message).toContain('This code isn\'t right');
    // Wrong codes are counted for the address they come from, and the right one is taken there all the same.
    const guesser = new Browser(world, visitor('203.0.113.200'));
    for (let i = 0; i < 20; i++) expect((await claim(guesser, 'ABCDEF-ABCDEF-ABCDEF-ABCDEF')).status).toBe(400);
    expect(await claim(guesser, 'ABCDEF-ABCDEF-ABCDEF-ABCDEF')).toMatchObject({ status: 429, body: { message: 'Too many invitations or codes from this network were not right. Try again in 30 seconds.' } });
    expect((await claim(guesser, second.said[0]!, { password: 'short' })).body.message).toContain('A password needs at least 12 characters.');
    // A form that can't be taken does not use the code up, and says everything at once.
    const weak = await claim(browser, second.said[0]!, { password: 'short', loginName: 'a b', team: '' });
    expect(weak.status).toBe(400);
    for (const part of ['Give the team a name', 'The sign-in name needs', 'A password needs at least 12 characters.']) expect(weak.body.message).toContain(part);
    expect(await browser.step()).toBe('claim');
    expect(browser.lines).toEqual([]);
    expect(await count(world, 'team_people')).toBe(0);

    const typed = second.said[0]!.toLowerCase().replaceAll('-', ' ');
    const [one, two] = [new Browser(world, visitor()), new Browser(world, visitor('198.51.100.9'))];
    const answers = await Promise.all([claim(one, typed), claim(two, typed, { name: 'Mallory Other', loginName: 'mallory', password: OTHER_PASSWORD })]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    const [winner, won] = answers[0]!.status === 200 ? [one, { name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD }] : [two, { name: 'Mallory Other', loginName: 'mallory', password: OTHER_PASSWORD }];
    expect(winner.line(SESSION)).toMatch(/^__Host-sales-suite-session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    expect(await winner.step()).toBe('set-up');
    // The owner's own User record is the admin: everything that was there keeps its owner.
    expect((await world.core.db.query('SELECT user_id, login_name, role_id, state FROM team_people')).rows).toEqual([{ user_id: world.me, login_name: won.loginName, role_id: 'admin', state: 'active' }]);
    expect(await teamOf(world.core.db)).toMatchObject({ mode: 'server', name: 'Example Team', ownerId: world.me });
    expect(leads).toBeGreaterThanOrEqual(2);
    expect([await count(world, 'o_lead', 'ownerid = $1', [world.me]), await count(world, 'o_lead')]).toEqual([leads, leads]);
    admin = { id: world.me, loginName: won.loginName, password: won.password, ...await setUp(world, winner), browser: winner };
    expect(winner.line(DEVICE)).toMatch(/^__Host-sales-suite-device=[A-Za-z0-9_.-]+; Max-Age=15552000; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    expect((await winner.get('/session')).body.user).toMatchObject({ id: world.me, name: won.name, role: 'admin' });
    const lines = (await winner.get('/team/log')).body.lines as { what: string; text: string; address: string }[];
    expect(lines.filter((line) => line.what === 'claimed')).toHaveLength(1);
    expect(lines.find((line) => line.what === 'claimed')).toMatchObject({ what: 'claimed', text: `${won.name} became the first admin of this server, with the code from the server itself.`, address: winner === one ? '198.51.100.4' : '198.51.100.9' });
  });

  it('can be claimed once: afterwards there is no code and nothing to claim', async () => {
    const browser = new Browser(world, visitor());
    expect(await browser.step()).toBe('sign-in');
    expect(await claim(browser, 'ABCDEF-ABCDEF-ABCDEF-ABCDEF', { loginName: 'mallory' })).toMatchObject({ status: 404, body: { message: 'This server has an admin already, or it is not a server for a team.' } });
    const tried = await command(world, 'claim-code');
    expect(tried).toEqual({ code: 3, said: [ADMIN_THERE], wrong: [] });
    expect(await count(world, 'team_invitations', "what = 'claim' AND used_at IS NULL")).toBe(0);
    expect(await count(world, 'team_people')).toBe(1);
  });

  it('stays closed to a claim while it has an admin, also for a code that would be good', async () => {
    // No command makes a code any more. One that is in the table all the same opens nothing, and nothing of the admin changes.
    const code = await newClaimCode(world.core.db, world.clock.now);
    const people = async (): Promise<unknown> => (await world.core.db.query('SELECT * FROM team_people ORDER BY user_id')).rows;
    const before = await people();
    const browser = new Browser(world, visitor('198.51.100.77'));
    for (const more of [{ name: 'Mallory Other', loginName: 'mallory', password: OTHER_PASSWORD }, {}, { password: THIRD_PASSWORD }]) {
      expect(await claim(browser, code, more)).toMatchObject({ status: 404, body: { message: 'This server has an admin already, or it is not a server for a team.' } });
    }
    expect(await people()).toEqual(before);
    expect(browser.lines).toEqual([]);
    expect(await browser.step()).toBe('sign-in');
    expect(await count(world, 'team_sessions', "address = '198.51.100.77'")).toBe(0);
    // The route asks first. What makes the admin refuses by itself too, whoever calls it.
    const visit = { address: '198.51.100.77', device: 'A browser', mark: null, session: null };
    expect(await claimIt(world.core, { code, team: 'Other Team', name: 'Mallory Other', loginName: 'mallory', password: OTHER_PASSWORD }, visit)).toBeNull();
    expect(await claimIt(world.core, { code, team: 'Example Team', name: 'Dana Ashdown', loginName: 'dana', password: THIRD_PASSWORD }, visit)).toBeNull();
    expect(await people()).toEqual(before);
    expect((await teamOf(world.core.db)).name).toBe('Example Team');
    expect(await count(world, 'team_sessions', "address = '198.51.100.77'")).toBe(0);
    // The code was not even looked at, so it is not used up.
    expect(await count(world, 'team_invitations', "what = 'claim' AND used_at IS NULL")).toBe(1);
    await world.core.db.query("DELETE FROM team_invitations WHERE what = 'claim'");
    // The admin signs in as before.
    later(world);
    expect(await (await signIn(world, admin, new Browser(world, visitor()))).step()).toBe('in');
  });
});

describe('the command for the first admin', () => {
  it('says in plain words when it has nothing to do, and never shows a setting', async () => {
    const alone = await serverWorld();
    try {
      expect(await command(alone, 'claim-code')).toMatchObject({ code: 2, said: [], wrong: [expect.stringContaining('This is not a server for a team')] });
      expect(await command(alone, 'reset-admin')).toMatchObject({ code: 1, said: [], wrong: ['This program has no team, so there is no admin whose sign-in could be reset.'] });
      const missing = await command(alone, 'claim-code', [], { TEAM_SERVER: '1', PUBLIC_ADDRESS: SITE });
      expect(missing).toEqual({ code: 1, said: [], wrong: ['These settings are missing or not usable: DATABASE_URL.'] });
      expect((await command(alone, 'reset-admin', [], { DATABASE_URL: 'postgres://someone:hidden-word@made-up/db', TEAM_SERVER: '1' })).wrong.join(' ')).not.toContain('hidden-word');
      // A database that is not there is said in plain words too, and anything else without a value of the settings.
      const out: string[] = [];
      const world = (problem: Error) => ({
        settings: () => settingsFrom({ DATABASE_URL: 'postgres://someone:hidden-word@made-up/db', TEAM_SERVER: '1', PUBLIC_ADDRESS: SITE }),
        database: () => { throw problem; }, open: async () => { throw problem; }, say: (line: string) => out.push(line), complain: (line: string) => out.push(line),
      });
      for (const word of ['claim-code', 'reset-admin'] as const) {
        expect(await runTeamCommand(word, [], world(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })))).toBe(1);
        expect(out.splice(0)).toEqual([NO_DATABASE]);
        expect(await runTeamCommand(word, [], world(Object.assign(new Error('password authentication failed for user "someone"'), { code: '28P01' })))).toBe(1);
        expect(out.splice(0)).toEqual([NO_DATABASE]);
        expect(await runTeamCommand(word, [], world(new Error('something broke near postgres://someone:hidden-word@made-up/db')))).toBe(1);
        expect(out).toEqual([expect.stringContaining('The command could not be done, because of an error inside the program. Nothing was changed.')]);
        expect(out.splice(0).join(' ')).not.toContain('hidden-word');
      }
    } finally {
      await alone.close();
    }
  });
});

describe('on a server for a team', () => {
  it('the address of a visitor is the one the web server in front wrote, and never one the visitor wrote', async () => {
    const forged = new Browser(world, { ...visitor(), forwardedFor: '127.0.0.1, 10.9.9.9, 198.51.100.77' });
    await signIn(world, admin, forged);
    const mine = ((await forged.get('/team/sessions')).body as { address: string; current: boolean }[]).find((row) => row.current)!;
    expect(mine.address).toBe('198.51.100.77');
    // Somebody who reaches the program without that web server is whoever the connection says.
    const direct = new Browser(world, { ...visitor(), address: '203.0.113.50', forwardedFor: '127.0.0.1' });
    await signIn(world, admin, direct);
    expect(((await direct.get('/team/sessions')).body as { address: string; current: boolean }[]).find((row) => row.current)!.address).toBe('203.0.113.50');
    for (const said of ['not an address', '', '198.51.100.77, ']) {
      const browser = new Browser(world, { ...visitor(), forwardedFor: said || undefined });
      await signIn(world, admin, browser);
      expect(((await browser.get('/team/sessions')).body as { address: string; current: boolean }[]).find((row) => row.current)!.address, said).toBe('172.18.0.2');
    }
  });

  it('wrong tries are counted for the visitor\'s address, not for the web server\'s', async () => {
    later(world, 2 * 3_600_000);
    for (let i = 0; i < 50; i++) expect((await new Browser(world, visitor('198.51.100.200')).post('/api/team/sign-in', { loginName: `made-up-${i}`, password: OTHER_PASSWORD })).status).toBe(400);
    expect((await new Browser(world, visitor('198.51.100.200')).post('/api/team/sign-in', { loginName: admin.loginName, password: admin.password })).status).toBe(429);
    expect((await new Browser(world, { ...visitor('198.51.100.200'), forwardedFor: '198.51.100.201, 198.51.100.200' }).post('/api/team/sign-in', { loginName: admin.loginName, password: admin.password })).status).toBe(429);
    expect((await new Browser(world, visitor('198.51.100.201')).post('/api/team/sign-in', { loginName: admin.loginName, password: admin.password })).status).toBe(200);
  });

  it('an invitation is an address to open, with the token behind the sign that no server is sent', async () => {
    await signIn(world, admin, admin.browser);
    const { text, token } = await addPerson(admin, { loginName: 'robin' });
    expect(text).toBe(`${SITE}/invitation#${token}`);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const browser = new Browser(world, visitor('198.51.100.33'));
    expect((await browser.post('/api/team/invitation/look', { token })).body).toMatchObject({ team: 'Example Team', loginName: 'robin', what: 'join' });
    expect((await browser.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    await setUp(world, browser);
    expect((await browser.get('/session')).body.user.role).toBe('rep');
    const reset = await command(world, 'reset-admin', [admin.loginName]);
    expect(reset.code).toBe(0);
    expect(reset.said.at(-1)).toMatch(/^https:\/\/crm\.example\.com\/invitation#[A-Za-z0-9_-]{43}$/);
    const again = new Browser(world, visitor());
    expect((await again.post('/api/team/invitation', { token: reset.said.at(-1)!.split('#')[1], password: PASSWORD })).body).toEqual({ step: 'set-up' });
    Object.assign(admin, { ...await setUp(world, again), password: PASSWORD, browser: again });
  });

  it('the cookies of a program in an office count for nothing, and the team can\'t be turned off or on', async () => {
    const other = new Browser(world, visitor());
    other.cookies.set('sales-suite-session', admin.browser.cookies.get(SESSION)!);
    other.cookies.set('sales-suite-device', admin.browser.cookies.get(DEVICE)!);
    expect((await other.get('/session')).status).toBe(401);
    expect(await admin.browser.post('/team/office/off', { password: admin.password, code: codeOf(world, admin) })).toMatchObject({ status: 409, body: { message: expect.stringContaining('A server for a team stays one.') } });
    expect((await admin.browser.post('/team/office/on', { team: 'T', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD })).status).toBe(409);
    expect((await teamOf(world.core.db)).mode).toBe('server');
    expect((await admin.browser.get('/session')).status).toBe(200);
  });
});

describe('in an office', () => {
  it('nothing that a request says about where it came from is believed', async () => {
    const office = await teamWorld();
    try {
      const dana = await turnOn(office);
      const browser = new Browser(office, { forwardedFor: '198.51.100.77' });
      await signIn(office, dana, browser);
      expect(((await browser.get('/team/sessions')).body as { address: string; current: boolean }[]).find((row) => row.current)!.address).toBe('127.0.0.1');
      const lan = new Browser(office, { address: '192.168.1.20', forwardedFor: '127.0.0.1' });
      await signIn(office, dana, lan);
      expect(((await lan.get('/team/sessions')).body as { address: string; current: boolean }[]).find((row) => row.current)!.address).toBe('192.168.1.20');
      // The name of a joined computer is believed only at the office's own door, which this request did not come through.
      const named = new Browser(office);
      await named.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD }, { 'x-computer': 'RECEPTION' });
      await named.post('/api/team/second-step', { code: codeOf(office, dana) }, { 'x-computer': 'RECEPTION' });
      expect(((await named.get('/team/sessions')).body as { device: string; current: boolean }[]).find((row) => row.current)!.device).toBe('Chrome on Windows');
    } finally {
      await office.close();
    }
  });
});
