import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NewInvitation, SessionRow, SignInAnswer, TeamState } from '@sales-suite/platform/team-api';
import { everything, methodOf, send } from './ask.js';
import { codeAt } from './codes.js';
import { join, nextCode, passwordOf, proofOf, setUp, signIn, tokenOf, type Pass, type Visitor } from './door.js';
import { noFaults } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { ACTIVE, PEOPLE, type Who } from './people.js';
import { OUTSIDE, ROUTES, type Ask } from './routes.js';
import { DESKTOP_TOKEN, NAMES, newTeam, type Ids, type Target, type Team, type TeamWorld } from './world.js';

const MINUTE = 60_000;

/** Who gets in, who doesn't, and what somebody outside learns. */
describe.skipIf(!JOINED)(`the door${WAITS}`, { timeout: 300_000 }, () => {
  let team: Team;
  beforeAll(async () => { team = await newTeam(); }, 300_000);
  afterAll(() => team?.close());
  // These tests let hours and days go by.
  beforeEach(async () => { if (await statusOf(admin()) !== 200) await signIn(team.server, admin(), team.passes.admin); });

  const wait = (ms: number): void => { team.server.clock.now = new Date(team.server.clock.now.getTime() + ms); };
  const admin = (): Visitor => team.as.admin;
  const statusOf = async (visitor: Visitor, path = '/session'): Promise<number> => (await visitor.ask('GET', path)).status;
  const stepOf = async (visitor: Visitor): Promise<TeamState['step']> => (await visitor.must<TeamState>('GET', '/api/team/state')).step;
  /** Nobody sits still for half an hour in these tests unless they mean it. */
  const fresh = async (who: Who): Promise<Visitor> => {
    const visitor = team.visitor(who);
    await signIn(team.server, visitor, team.passes[who]);
    return visitor;
  };
  let added = 0;
  const addPerson = async (more: object = {}): Promise<{ readonly invitation: NewInvitation; readonly id: string }> => {
    added += 1;
    const loginName = `new.person${added}`;
    const invitation = await admin().must<NewInvitation>('POST', '/team/people', { firstName: 'New', lastName: `Person ${added}`, loginName, email: `${loginName}@example.com`, title: '', phone: '', role: team.roles.Rep.id, managerId: null, apps: null, ...(!('password' in more) && proofOf(team.server, team.passes.admin)), ...more });
    return { invitation, id: invitation.person.id };
  };
  const joined = async (more: object = {}): Promise<{ readonly id: string; readonly visitor: Visitor; readonly pass: Pass; readonly invitation: NewInvitation }> => {
    const { invitation, id } = await addPerson(more);
    const visitor = team.visitor('stranger');
    return { id, visitor, invitation, pass: await join(team.server, visitor, invitation, passwordOf(`new${added}`)) };
  };

  describe('somebody who is not signed in', () => {
    /** Ids that look right; whoever stands outside must not even learn that they lead nowhere. */
    const target = (): Target => ({
      who: 'nobody', ids: Object.fromEntries(NAMES.map((name) => [name, '00QzZ9zZ9zZ9zZ9zZ9'])) as unknown as Ids, bait: 'hook-b2', mail: 'hook-b2@example.com', amount: 1, view: 'Hidden_b2', template: 'Template_b2',
    });
    const outside = async (): Promise<readonly (readonly [string, Visitor])[]> => {
      const stranger = team.visitor('stranger');
      const half = team.visitor('stranger');
      await half.must('POST', '/api/team/sign-in', { loginName: team.passes.b2.loginName, password: team.passes.b2.password });
      expect(await stepOf(half)).toBe('second-step');
      const atSetUp = team.visitor('stranger');
      const { token } = await tokenOf(atSetUp, (await addPerson()).invitation.text);
      await atSetUp.must('POST', '/api/team/invitation', { token, password: passwordOf('half') });
      expect(await stepOf(atSetUp)).toBe('set-up');
      const left = await fresh('off');
      const kept = left.twin();
      await left.must('POST', '/api/team/sign-out', {});
      const gone = await join(team.server, team.visitor('stranger'), (await addPerson()).invitation, passwordOf('gone'));
      const switchedOff = team.visitor('stranger');
      await signIn(team.server, switchedOff, gone);
      const { key } = await switchedOff.must<{ key: string }>('POST', '/team/ai-keys', { label: 'Key', ...proofOf(team.server, gone) });
      const { user } = await switchedOff.must('GET', '/session');
      await admin().must('POST', `/team/people/${user.id}/off`, { giveTo: null });
      return [['a stranger', stranger], ['a person after the password alone', half], ['a person who has not set up the authenticator', atSetUp], ['somebody who signed out', left], ['the cookies of somebody who signed out', kept], ['a made-up key', team.visitor('stranger', `made-up-key-${'x'.repeat(40)}`)], ['somebody who was switched off', switchedOff], ['the AI program of somebody who was switched off', team.visitor('stranger', key)]];
    };

    it('gets 401 at every route, whatever it names, and changes nothing', async () => {
      const everybody = await outside();
      const before = await everything(team);
      const world = { ...team, dashboard: {} } as unknown as TeamWorld;
      const AI = new Set(['a made-up key', 'the AI program of somebody who was switched off']);
      const faults: string[] = [];
      for (const row of ROUTES) {
        const asks: readonly Ask[] = [...row.plain?.(target(), world) ?? [], ...row.closed?.(target(), target(), world) ?? [], ...row.locked?.(target(), target()) ?? []].slice(0, 2);
        for (const [who, visitor] of everybody) {
          for (const ask of asks) {
            const { status, bytes } = await send(visitor, methodOf(row), ask);
            // An AI program may be told first that the route is closed to every AI program.
            if (status !== 401 && !(AI.has(who) && status === 403)) faults.push(`${who}: ${row.route} gave ${status}: ${bytes.toString('utf8').slice(0, 120)}`);
          }
        }
      }
      noFaults([...faults, ...team.leaks()]);
      const after = await everything(team);
      expect([...after].filter(([place, row]) => before.get(place) !== row).map(([place]) => place)).toEqual([]);
      expect([...before.keys()].filter((place) => !after.has(place))).toEqual([]);
    });

    it('learns from the open addresses only what is meant for everybody', async () => {
      const stranger = team.visitor('stranger');
      expect(Object.keys(await stranger.must('GET', '/api/health')).sort()).toEqual(['app', 'ok', 'version']);
      expect(await stranger.must('GET', '/api/team/state')).toEqual({ mode: expect.stringMatching(/^(office|server)$/), step: 'sign-in', team: 'Example Office' });
      for (const [route, { how, body }] of Object.entries(OUTSIDE)) {
        if (how === 'open') continue;
        const [method, path] = route.split(' ') as [string, string];
        const { status } = await stranger.ask(method, path, body);
        expect(status, route).toBeGreaterThanOrEqual(400);
        expect(status, route).toBeLessThan(500);
        expect(await stepOf(stranger), route).toBe('sign-in');
      }
      const said = JSON.stringify(await Promise.all(['/api/team/invitation', '/api/team/invitation/look', '/api/nothing', '/api/crm/nothing', '/api/this-computer'].map((path) => stranger.ask('GET', path).then(({ body }) => body))));
      for (const { loginName } of Object.values(team.passes)) expect(said).not.toContain(loginName);
    });
  });

  it('tells only the window program on this computer whether something runs', async () => {
    const stranger = team.visitor('stranger');
    const fields = async (headers: Readonly<Record<string, string>>): Promise<readonly string[]> => Object.keys(await stranger.must('GET', '/api/health', undefined, headers)).sort();
    expect(await fields({ 'x-desktop-token': DESKTOP_TOKEN })).toEqual(expect.arrayContaining(['app', 'busy', 'ok', 'version']));
    for (const headers of [{ 'x-desktop-token': `${DESKTOP_TOKEN.slice(0, -1)}x` }, { 'x-desktop-token': '' }, { 'x-desktop-token': DESKTOP_TOKEN, 'x-forwarded-for': '192.168.1.20' }]) expect(await fields(headers as Readonly<Record<string, string>>), JSON.stringify(headers)).toEqual(['app', 'ok', 'version']);
  });

  describe('signing in', () => {
    it('says the same for an unknown name, a wrong password and a person who is switched off', async () => {
      const gone = await joined();
      await admin().must('POST', `/team/people/${gone.id}/off`, { giveTo: null });
      const tries = [{ loginName: 'nobody.here', password: passwordOf('b1') }, { loginName: team.passes.b1.loginName, password: 'Not-the-password-1' }, { loginName: gone.pass.loginName, password: gone.pass.password }];
      const answers = [];
      for (const body of tries) {
        const visitor = team.visitor('stranger');
        const { status, body: said } = await visitor.ask('POST', '/api/team/sign-in', body);
        answers.push({ status, said, step: await stepOf(visitor) });
      }
      expect(answers[0]!.step).toBe('sign-in');
      expect(answers[0]!.status, '401 only says that somebody has to sign in first.').toBe(400);
      expect([answers[1], answers[2]]).toEqual([answers[0], answers[0]]);
      wait(20 * MINUTE);
    });

    it('takes each code of the app once, and each recovery code once', async () => {
      const { pass } = await joined();
      const half = async (): Promise<Visitor> => {
        const visitor = team.visitor('stranger');
        expect((await visitor.must<SignInAnswer>('POST', '/api/team/sign-in', pass)).step).toBe('second-step');
        return visitor;
      };
      const code = nextCode(team.server, pass.secret);
      const [first, second] = [await half(), await half()];
      expect((await first.must<SignInAnswer>('POST', '/api/team/second-step', { code })).step).toBe('in');
      expect((await second.ask('POST', '/api/team/second-step', { code })).status).toBeGreaterThanOrEqual(400);
      expect(await stepOf(second)).not.toBe('in');
      wait(20 * MINUTE);
      const [third, fourth] = [await half(), await half()];
      expect((await third.must<SignInAnswer>('POST', '/api/team/second-step', { code: pass.recovery[0] })).step).toBe('in');
      expect((await fourth.ask('POST', '/api/team/second-step', { code: pass.recovery[0] })).status).toBeGreaterThanOrEqual(400);
      expect(await stepOf(fourth)).not.toBe('in');
      wait(20 * MINUTE);
    });

    it('makes somebody who guesses wait, and never keeps the person out for good', async () => {
      const { pass } = await joined();
      const guesser = team.visitor('stranger');
      let waits = 0;
      for (let i = 0; i < 30; i++) {
        const { status, body, headers } = await guesser.ask('POST', '/api/team/sign-in', { loginName: pass.loginName, password: `Not-the-password-${i}` });
        expect([400, 429]).toContain(status);
        if (status !== 429) continue;
        waits += 1;
        expect(body.waitSeconds).toBeGreaterThan(0);
        expect(Number(headers['retry-after'])).toBeGreaterThan(0);
      }
      expect(waits, 'After many wrong passwords a wait comes.').toBeGreaterThan(5);
      wait(60 * MINUTE);
      const person = team.visitor('stranger');
      await signIn(team.server, person, pass);
      expect(await stepOf(person)).toBe('in');
    });

    it('stops somebody who has the password and guesses the codes', async () => {
      const { pass } = await joined();
      const guesser = team.visitor('stranger');
      await guesser.must('POST', '/api/team/sign-in', pass);
      let stopped = false;
      for (let i = 0; i < 30 && !stopped; i++) {
        const right = codeAt(pass.secret, team.server.clock.now.getTime());
        const { status, body } = await guesser.ask('POST', '/api/team/second-step', { code: String((Number(right) + 1000 + i) % 1_000_000).padStart(6, '0') });
        expect(status).toBeGreaterThanOrEqual(400);
        stopped = status === 429 || Number(body?.waitSeconds) > 0 || await stepOf(guesser) === 'sign-in';
      }
      expect(stopped).toBe(true);
      wait(60 * MINUTE);
    });

    it('gives a new cookie at each step, and keeps scripts and other websites away from it', async () => {
      const visitor = team.visitor('stranger');
      const first = await visitor.ask('POST', '/api/team/sign-in', team.passes.b1);
      const early = visitor.twin();
      const [half] = visitor.cookies;
      expect(String(first.headers['set-cookie'])).toMatch(/HttpOnly/i);
      expect(String(first.headers['set-cookie'])).toMatch(/SameSite=(Lax|Strict)/i);
      await visitor.must('POST', '/api/team/second-step', { code: nextCode(team.server, team.passes.b1.secret) });
      expect(visitor.cookies).not.toContain(half);
      expect([await statusOf(visitor), await statusOf(early)]).toEqual([200, 401]);
      for (const headers of [{ origin: 'https://example.net' }, { 'sec-fetch-site': 'cross-site' }, { host: 'example.net' }] as readonly Readonly<Record<string, string>>[]) {
        expect((await visitor.ask('PUT', '/settings', { key: 'k', value: 1 }, headers)).status, JSON.stringify(headers)).toBe(403);
      }
    });
  });

  describe('a session', () => {
    it('ends after half an hour without a click; the questions a page asks by itself are none', async () => {
      const visitor = await fresh('b1');
      wait(25 * MINUTE);
      expect(await statusOf(visitor)).toBe(200);
      wait(25 * MINUTE);
      expect(await statusOf(visitor, '/changes')).toBe(200);
      expect((await visitor.ask('GET', '/ai', undefined, { 'x-by-itself': '1' })).status).toBe(200);
      wait(10 * MINUTE);
      expect(await statusOf(visitor)).toBe(401);
      expect(await stepOf(visitor)).toBe('sign-in');
    });

    it('ends after a week even for somebody who never stops', async () => {
      const visitor = await fresh('b1');
      let minutes = 0;
      while (minutes < 8 * 24 * 60 && await statusOf(visitor, '/ai') === 200) {
        wait(28 * MINUTE);
        minutes += 28;
      }
      expect(minutes / 60 / 24).toBeGreaterThan(6.9);
      expect(minutes / 60 / 24).toBeLessThan(7.1);
    }, 300_000);

    it('can be ended from another one, by its person only', async () => {
      const [one, two, stranger] = [await fresh('b1'), await fresh('b1'), await fresh('a1')];
      const mine = await one.must<readonly SessionRow[]>('GET', '/team/sessions');
      expect(mine.filter(({ current }) => current).length).toBeLessThanOrEqual(1);
      const other = await two.must<readonly SessionRow[]>('GET', '/team/sessions');
      expect(other.map(({ id }) => id).sort()).toEqual(mine.map(({ id }) => id).sort());
      for (const { id } of mine) expect((await stranger.ask('DELETE', `/team/sessions/${id}`)).status).toBe(404);
      expect([await statusOf(one), await statusOf(two)]).toEqual([200, 200]);
      await one.must('DELETE', '/team/sessions');
      expect([await statusOf(one), await statusOf(two)]).toEqual([200, 401]);
    });

    it('ends when the password changes elsewhere, and a weak password is refused', async () => {
      const { pass, visitor } = await joined();
      const other = team.visitor('stranger');
      await signIn(team.server, other, pass);
      for (const next of ['short', '123456789012', 'password1234']) expect((await visitor.ask('PUT', '/api/team/password', { old: pass.password, next })).status, next).toBe(400);
      expect((await visitor.ask('PUT', '/api/team/password', { old: 'Not-the-password-1', next: passwordOf('changed') })).status).toBe(400);
      expect([await statusOf(visitor), await statusOf(other)]).toEqual([200, 200]);
      await visitor.must('PUT', '/api/team/password', { old: pass.password, next: passwordOf('changed') });
      expect([await statusOf(visitor), await statusOf(other)]).toEqual([200, 401]);
      expect((await team.visitor('stranger').ask('POST', '/api/team/sign-in', pass)).status).toBeGreaterThanOrEqual(400);
      await signIn(team.server, other, { ...pass, password: passwordOf('changed') });
    });
  });

  it('new recovery codes need the password and a code of the app, and the ones before stop', async () => {
    const { pass, visitor } = await joined();
    const ask = (password: string, code: string) => visitor.ask<{ codes: readonly string[] }>('POST', '/api/team/recovery-codes', { password, code });
    expect((await ask(pass.password, '')).status).toBe(400);
    expect((await ask('Not-the-password-1', nextCode(team.server, pass.secret))).status).toBe(400);
    const wrong = String((Number(nextCode(team.server, pass.secret)) + 1) % 1_000_000).padStart(6, '0');
    expect((await ask(pass.password, wrong)).status).toBe(400);
    expect(await statusOf(visitor), 'A slip ends no session.').toBe(200);
    const { status, body } = await ask(pass.password, nextCode(team.server, pass.secret));
    expect(status).toBe(200);
    expect(body.codes.some((code) => pass.recovery.includes(code))).toBe(false);
    const other = team.visitor('stranger');
    await other.must('POST', '/api/team/sign-in', pass);
    expect((await other.ask('POST', '/api/team/second-step', { code: pass.recovery[2] })).status).toBe(400);
    expect((await other.must<SignInAnswer>('POST', '/api/team/second-step', { code: body.codes[0] })).step).toBe('in');
  });

  describe('an invitation', () => {
    it('opens once, stops when a new one is made or its time is over, and says no more then than one that never was', async () => {
      const reader = team.visitor('stranger');
      const look = async (token: string) => { const { status, body } = await reader.ask('POST', '/api/team/invitation/look', { token }); return { status, body }; };
      const never = await look('x'.repeat(43));
      expect(never.status).toBe(404);

      const { invitation, id } = await addPerson();
      const { token, view } = await tokenOf(reader, invitation.text);
      expect(view).toMatchObject({ team: 'Example Office', loginName: invitation.person.loginName, what: 'join' });
      const again = await tokenOf(reader, (await admin().must<NewInvitation>('POST', `/team/people/${id}/invite`, {})).text);
      expect(await look(token)).toEqual(never);
      expect((await reader.ask('POST', '/api/team/invitation', { token, password: passwordOf('late') })).status).toBe(404);
      await reader.must('POST', '/api/team/invitation', { token: again.token, password: passwordOf('intime') });
      expect(await look(again.token)).toEqual(never);

      const late = await addPerson();
      const { token: old, view: { expiresAt } } = await tokenOf(reader, late.invitation.text);
      team.server.clock.now = new Date(new Date(expiresAt).getTime() + MINUTE);
      expect(await look(old)).toEqual(never);
      await signIn(team.server, admin(), team.passes.admin);
    });

    it('is taken by one of two who open it at the same moment', async () => {
      const { invitation } = await addPerson();
      const [one, two] = [team.visitor('stranger'), team.visitor('stranger')];
      const { token } = await tokenOf(one, invitation.text);
      const answers = await Promise.all([one, two].map((visitor, i) => visitor.ask('POST', '/api/team/invitation', { token, password: passwordOf(`race${i}`) })));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
    });
  });

  describe('what an admin does to a person', () => {
    it('a new password: out everywhere at once, and the old password is worth nothing', async () => {
      const { id, pass, visitor } = await joined();
      const { text } = await admin().must<NewInvitation>('POST', `/team/people/${id}/reset`, { what: 'password', ...proofOf(team.server, team.passes.admin) });
      expect(await statusOf(visitor)).toBe(401);
      expect((await team.visitor('stranger').ask('POST', '/api/team/sign-in', pass)).status).toBeGreaterThanOrEqual(400);
      const { token, view } = await tokenOf(visitor, text);
      expect(view.what).toBe('password');
      const { step } = await visitor.must<SignInAnswer>('POST', '/api/team/invitation', { token, password: passwordOf('second') });
      expect(step, 'The text alone lets nobody in: the authenticator is asked too.').not.toBe('in');
      expect(await statusOf(visitor)).toBe(401);
    });

    it('a new authenticator: out everywhere, and the old app and recovery codes are worth nothing', async () => {
      const { id, pass, visitor } = await joined();
      const { text } = await admin().must<NewInvitation>('POST', `/team/people/${id}/reset`, { what: 'authenticator', ...proofOf(team.server, team.passes.admin) });
      expect(await statusOf(visitor)).toBe(401);
      const thief = team.visitor('stranger');
      await thief.ask('POST', '/api/team/sign-in', pass);
      for (const code of [nextCode(team.server, pass.secret), pass.recovery[1]]) await thief.ask('POST', '/api/team/second-step', { code });
      expect(await stepOf(thief)).not.toBe('in');
      wait(20 * MINUTE);
      const { token, view } = await tokenOf(visitor, text);
      expect(view.what).toBe('authenticator');
      const { step } = await visitor.must<SignInAnswer>('POST', '/api/team/invitation', { token, password: pass.password });
      expect(step).toBe('set-up');
      const { secret } = await setUp(team.server, visitor);
      expect(secret).not.toBe(pass.secret);
      expect(await statusOf(visitor)).toBe(200);
    });

    it('switched off: sessions and AI keys end at once, nobody signs in, and on again everything is as before', async () => {
      const { id, pass, visitor } = await joined();
      const { key } = await visitor.must<{ key: string }>('POST', '/team/ai-keys', { label: 'Mine', ...proofOf(team.server, pass) });
      await visitor.must('PUT', '/ai', { mode: 'records' });
      const program = team.visitor('stranger', key);
      expect(await statusOf(program, '/ai')).toBe(200);
      await admin().must('POST', `/team/people/${id}/off`, { giveTo: null });
      expect([await statusOf(visitor), await statusOf(program, '/ai')]).toEqual([401, 401]);
      expect((await team.visitor('stranger').ask('POST', '/api/team/sign-in', pass)).status).toBeGreaterThanOrEqual(400);
      expect((await admin().must<{ id: string; active: boolean }[]>('GET', '/team/names')).find((p) => p.id === id)?.active ?? false).toBe(false);
      await admin().must('POST', `/team/people/${id}/on`, proofOf(team.server, team.passes.admin));
      expect(await statusOf(visitor), 'An old session doesn\'t come back.').toBe(401);
      await signIn(team.server, visitor, pass);
      expect(await statusOf(visitor)).toBe(200);
    });

    it('never leaves the team without an admin', async () => {
      const id = team.users.admin;
      expect((await admin().ask('POST', `/team/people/${id}/off`, { giveTo: null })).status).toBe(409);
      // With the password and a code, so that it is the team that refuses, and not the question for them.
      expect((await admin().ask('PATCH', `/team/people/${id}`, { role: team.roles.Rep.id, ...proofOf(team.server, team.passes.admin) })).status).toBe(409);
      expect((await admin().ask('PUT', `/team/roles/${team.roles.Admin.id}`, { objects: {}, program: { builder: false, reports: false, transfer: false }, ...proofOf(team.server, team.passes.admin) })).status).toBe(409);
      expect(await statusOf(admin(), '/team/people')).toBe(200);
      // Somebody who has not set up their sign-in yet can't run the team either.
      await addPerson({ role: team.roles.Admin.id, ...proofOf(team.server, team.passes.admin) });
      expect((await admin().ask('POST', `/team/people/${id}/off`, { giveTo: null })).status).toBe(409);
    });
  });

  it('no password, key, code, token or cookie stands in the database, and none in the log', async () => {
    const { key } = await admin().must<{ key: string }>('POST', '/team/ai-keys', { label: 'One more', ...proofOf(team.server, team.passes.admin) });
    const secrets = [...new Set([...team.secrets, key, ...ACTIVE.flatMap((who) => team.as[who].cookies)])].filter((secret) => secret.length >= 8);
    expect(secrets.length).toBeGreaterThan(PEOPLE.length * 4);
    const rows = [...await everything(team, /^team_/)];
    expect(rows.some(([place]) => place.startsWith('team_sessions/'))).toBe(true);
    const forms = (secret: string): readonly string[] => [secret, Buffer.from(secret).toString('hex'), Buffer.from(secret).toString('base64').replace(/=+$/, '')];
    expect(rows.filter(([, row]) => secrets.some((secret) => forms(secret).some((form) => row.includes(form)))).map(([place]) => place)).toEqual([]);
    const log = JSON.stringify(team.server.log);
    expect(secrets.filter((secret) => log.includes(secret))).toEqual([]);
    expect(Object.values(team.passes).filter(({ loginName }) => log.includes(loginName))).toEqual([]);
    expect(team.leaks()).toEqual([]);
  });
});
