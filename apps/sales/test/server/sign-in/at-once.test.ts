import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import type { Answer } from '../world.js';
import { adminsWhoCanSignIn } from '../../../src/server/team/people.js';
import { appCode, Browser, codeOf, count, FIRST_ADMIN, join, later, OTHER_PASSWORD, PASSWORD, proof, signIn, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from './world.js';

let world: TeamWorld;
let admin: Member;
beforeAll(async () => {
  world = await teamWorld();
  admin = await turnOn(world);
});
afterAll(() => world.close());

const NOT_AN_ADMIN = { status: 403, body: { message: 'Only an admin can do this.' } };
/**
 * Whoever is switched off a moment before their own request is refused: as no admin any more, when the request was let in before, or as
 * not signed in, when it came to the door after.
 */
function oneWent(answers: readonly Answer[]): void {
  expect(answers.map((answer) => answer.status).sort()[0]).toBe(200);
  const refused = answers.filter((answer) => answer.status !== 200);
  expect(refused).toHaveLength(1);
  expect([NOT_AN_ADMIN, { status: 401, body: { message: 'Sign in first.' } }]).toContainEqual({ status: refused[0]!.status, body: refused[0]!.body });
}
const stateOf = async (id: string): Promise<string> => (await world.core.db.query<{ state: string }>('SELECT state FROM team_people WHERE user_id = $1', [id])).rows[0]!.state;
const roleOf = async (id: string): Promise<string> => (await world.core.db.query<{ role_id: string }>('SELECT role_id FROM team_people WHERE user_id = $1', [id])).rows[0]!.role_id;

describe('two admins at the same moment', () => {
  it('who switch each other off: one goes, the other stays and can sign in', async () => {
    const second = await join(world, admin, { loginName: 'avery', lastName: 'Ashgrove', role: 'admin' });
    for (let round = 0; round < 3; round++) {
      const answers = await Promise.all([admin.browser.post(`/team/people/${second.id}/off`, { giveTo: null }), second.browser.post(`/team/people/${admin.id}/off`, { giveTo: null })]);
      oneWent(answers);
      const [stayed, went] = answers[0]!.status === 200 ? [admin, second] : [second, admin];
      expect([await stateOf(stayed.id), await stateOf(went.id)]).toEqual(['active', 'off']);
      expect(await adminsWhoCanSignIn(world.core.db)).toEqual([stayed.id]);
      expect(await count(world, 'team_sessions', 'user_id = $1', [went.id])).toBe(0);
      expect((await went.browser.get('/session')).status).toBe(401);
      expect((await stayed.browser.get('/team/people')).status).toBe(200);
      // Back to two admins for the next round: the one who went is switched on and signs in again.
      expect((await stayed.browser.post(`/team/people/${went.id}/on`, proof(world, stayed))).body.state).toBe('active');
      await signIn(world, went, went.browser);
    }
    expect((await admin.browser.send('PATCH', `/team/people/${second.id}`, { role: 'rep' })).status).toBe(200);
  });

  it('of three: the two who switch each other off never both go', async () => {
    const [one, two] = [await join(world, admin, { loginName: 'blair', lastName: 'Briarwood', role: 'admin' }), await join(world, admin, { loginName: 'corey', lastName: 'Cedarholm', role: 'admin' })];
    const answers = await Promise.all([one.browser.post(`/team/people/${two.id}/off`, { giveTo: null }), two.browser.post(`/team/people/${one.id}/off`, { giveTo: null })]);
    oneWent(answers);
    expect([await stateOf(one.id), await stateOf(two.id)].sort()).toEqual(['active', 'off']);
    for (const person of [one, two]) await admin.browser.post(`/team/people/${person.id}/off`, { giveTo: null });
    expect(await adminsWhoCanSignIn(world.core.db)).toEqual([admin.id]);
  });
});

describe('a role that changes while its person works', () => {
  it('counts from the next request on, in both directions, and no request in between fails', async () => {
    const dale = await join(world, admin, { loginName: 'dale', lastName: 'Dunmore' });
    const asked = (): Promise<Answer>[] => Array.from({ length: 8 }, () => dale.browser.get('/team/people'));
    for (const [role, after] of [['admin', 200], ['rep', 403], ['admin', 200], ['rep', 403]] as const) {
      const [changed, ...answers] = await Promise.all([admin.browser.send('PATCH', `/team/people/${dale.id}`, { role, ...(role === 'admin' && proof(world, admin)) }), ...asked()]);
      expect(changed!.status).toBe(200);
      // Each answer is the old right or the new one.
      for (const answer of answers) expect([200, 403], `${role}: ${JSON.stringify(answer.body).slice(0, 200)}`).toContain(answer.status);
      expect((await dale.browser.get('/team/people')).status).toBe(after);
      expect((await dale.browser.get('/session')).body.user.role).toBe(role);
    }
  });
});

describe('a team that is turned on', () => {
  it('begins with nobody signed in, whatever a team before it left in its tables', async () => {
    const other = await teamWorld();
    try {
      // What a request that was under way when a team was turned off could leave behind, for somebody who is not the one person.
      const { db } = other.core;
      const somebody = 'a00000000000000001';
      await db.query("INSERT INTO team_sessions (hash, id, user_id, step, device, address, started, last_seen, last_click, ends) VALUES ('h', 'left-over', $1, 'in', 'Chrome', '127.0.0.1', $2::timestamptz, $2::timestamptz, $2::timestamptz, $2::timestamptz + interval '7 days')", [somebody, other.clock.now.toISOString()]);
      await db.query("INSERT INTO team_ai_keys (hash, id, user_id, label, made_at) VALUES ('h', 'left-over', $1, 'Old', $2::timestamptz)", [somebody, other.clock.now.toISOString()]);
      await db.query("INSERT INTO team_invitations (hash, user_id, what, made_at, expires) VALUES ('h', $1, 'join', $2::timestamptz, $2::timestamptz + interval '3 days')", [somebody, other.clock.now.toISOString()]);
      const first = await turnOn(other);
      expect((await db.query('SELECT id FROM team_sessions')).rows).toHaveLength(1);
      expect(await count(other, 'team_sessions', "id = 'left-over'")).toBe(0);
      expect(await count(other, 'team_ai_keys')).toBe(0);
      expect(await count(other, 'team_invitations')).toBe(0);
      expect((await first.browser.get('/session')).status).toBe(200);
    } finally {
      await other.close();
    }
  });
});

/**
 * These put requests in an order that only a server with several connections can show: one holds what the others need, each of the
 * others is started and seen to wait for it, and then it lets go. PostgreSQL serves those who wait for a lock in the order they came.
 */
describe.skipIf(NO_TEST_POSTGRES)('a change that lands in the middle of a request', () => {
  const ROW = 'SELECT 1 FROM team_people WHERE user_id = $1 FOR UPDATE';
  /** The lock by which changes to the people of a team take turns. */
  const TURNS = 'SELECT pg_advisory_xact_lock(4015512), $1::text';

  const inThisOrder = (hold: string, value: string, ...requests: (() => Promise<Answer>)[]): Promise<Answer[]> => linedUp(world, hold, value, ...requests);
  /** `at`: the program whose database holds the lock. */
  async function linedUp(at: TeamWorld, hold: string, value: string, ...requests: (() => Promise<Answer>)[]): Promise<Answer[]> {
    const started: Promise<Answer>[] = [];
    await at.core.db.transaction(async (tx) => {
      await tx.query(hold, [value]);
      for (const request of requests) {
        let answered: Answer | null = null;
        started.push(request().then((answer) => (answered = answer)));
        for (let looks = 0; ; looks++) {
          // Inside a transaction PostgreSQL shows what the connections did when it was first asked, until it is told to look again.
          await tx.query('SELECT pg_stat_clear_snapshot()');
          const { rows: [found] } = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
          if (found!.n >= started.length) break;
          const early = answered as Answer | null;
          if (early !== null) throw new Error(`Request ${started.length} did not wait: ${early.status} ${JSON.stringify(early.body).slice(0, 300)}`);
          if (looks > 600) throw new Error(`Request ${started.length} never came to wait.`);
          await new Promise((done) => { setTimeout(done, 25); });
        }
      }
    });
    return Promise.all(started);
  }

  const sessions = (id: string): Promise<number> => count(world, 'team_sessions', 'user_id = $1', [id]);
  const reset = (id: string, what: 'password' | 'authenticator') => () => admin.browser.post(`/team/people/${id}/reset`, { what, ...proof(world, admin) });
  const off = (id: string) => () => admin.browser.post(`/team/people/${id}/off`, { giveTo: null });

  it('a reset of the password between the password and the session of a sign-in: the sign-in is refused', async () => {
    const ellis = await join(world, admin, { loginName: 'ellis', lastName: 'Elmhurst' });
    const browser = new Browser(world);
    const [done, signedIn] = await inThisOrder(ROW, ellis.id, reset(ellis.id, 'password'), () => browser.post('/api/team/sign-in', { loginName: 'ellis', password: ellis.password }));
    expect(done!.status).toBe(200);
    expect(signedIn).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    expect(await sessions(ellis.id)).toBe(0);
    expect(await browser.step()).toBe('sign-in');
  });

  it('a sign-in that came just before a reset: its half session ends with the reset', async () => {
    const finley = await join(world, admin, { loginName: 'finley', lastName: 'Fairlane' });
    const browser = new Browser(world);
    const [signedIn, done] = await inThisOrder(ROW, finley.id, () => browser.post('/api/team/sign-in', { loginName: 'finley', password: finley.password }), reset(finley.id, 'authenticator'));
    expect([signedIn!.status, signedIn!.body, done!.status]).toEqual([200, { step: 'second-step' }, 200]);
    expect(await sessions(finley.id)).toBe(0);
    expect((await browser.post('/api/team/second-step', { code: codeOf(world, finley) })).status).toBe(401);
  });

  it('a switching off during the second step: the right code lets nobody in, also not after switching on again', async () => {
    const gray = await join(world, admin, { loginName: 'gray', lastName: 'Glenwood' });
    const browser = new Browser(world);
    expect((await browser.post('/api/team/sign-in', { loginName: 'gray', password: gray.password })).body).toEqual({ step: 'second-step' });
    later(world);
    const code = appCode(gray.secret, world.clock.now);
    const [done, second] = await inThisOrder(ROW, gray.id, off(gray.id), () => browser.post('/api/team/second-step', { code }));
    expect([done!.status, second!.status]).toEqual([200, 401]);
    expect(await sessions(gray.id)).toBe(0);
    expect((await admin.browser.post(`/team/people/${gray.id}/on`)).body.state).toBe('active');
    expect(await sessions(gray.id)).toBe(0);
    expect([await browser.step(), await gray.browser.step()]).toEqual(['sign-in', 'sign-in']);
  });

  it('a reset during a change of the password: the reset stands, and the change is refused', async () => {
    const harper = await join(world, admin, { loginName: 'harper', lastName: 'Hartwell' });
    const change = () => harper.browser.send('PUT', '/api/team/password', { old: harper.password, next: THIRD_PASSWORD });
    const [done, changed] = await inThisOrder(ROW, harper.id, reset(harper.id, 'password'), change);
    expect([done!.status, changed!.status]).toEqual([200, 401]);
    expect(await count(world, 'team_people', 'user_id = $1 AND password_hash IS NULL', [harper.id])).toBe(1);
    expect(await count(world, 'team_invitations', 'user_id = $1 AND used_at IS NULL', [harper.id])).toBe(1);
    expect(await sessions(harper.id)).toBe(0);
    for (const password of [harper.password, THIRD_PASSWORD]) expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'harper', password })).status).toBe(400);
  });

  it('a switching off or a reset while a key for an AI program is made: no key is left, and none comes back', async () => {
    const indigo = await join(world, admin, { loginName: 'indigo', lastName: 'Ironwood' });
    const key = () => indigo.browser.post('/team/ai-keys', { label: 'Made too late', ...proof(world, indigo) });
    const [done, made] = await inThisOrder(ROW, indigo.id, off(indigo.id), key);
    expect([done!.status, made!.status]).toEqual([200, 401]);
    expect(await count(world, 'team_ai_keys', 'user_id = $1', [indigo.id])).toBe(0);
    expect((await admin.browser.post(`/team/people/${indigo.id}/on`)).body.state).toBe('active');
    expect(await count(world, 'team_ai_keys', 'user_id = $1', [indigo.id])).toBe(0);

    await signIn(world, indigo, indigo.browser);
    const [again, late] = await inThisOrder(ROW, indigo.id, reset(indigo.id, 'password'), key);
    expect([again!.status, late!.status]).toEqual([200, 401]);
    expect(await count(world, 'team_ai_keys', 'user_id = $1', [indigo.id])).toBe(0);
  });

  it('an admin who lost the role a moment ago changes nothing: no person, no reset, no switching off', async () => {
    const jules = await join(world, admin, { loginName: 'jules', lastName: 'Juniper', role: 'admin' });
    const kit = await join(world, admin, { loginName: 'kit', lastName: 'Kingsley' });
    const demote = () => admin.browser.send('PATCH', `/team/people/${jules.id}`, { role: 'rep' });
    const people = await count(world, 'team_people');
    const [demoted, added, wiped, gone] = await inThisOrder(TURNS, '',
      demote,
      // Jules gave a code of the app a moment ago, so their password is proof enough. It is looked at before the change takes its turn.
      () => jules.browser.post('/team/people', { firstName: 'Never', lastName: 'Added', loginName: 'never-added', email: '', title: '', phone: '', role: 'admin', managerId: null, apps: null, password: jules.password }),
      () => jules.browser.post(`/team/people/${kit.id}/reset`, { what: 'password', password: jules.password }),
      () => jules.browser.post(`/team/people/${admin.id}/off`, { giveTo: null }));
    expect(demoted!.status).toBe(200);
    for (const answer of [added, wiped, gone]) expect(answer).toMatchObject(NOT_AN_ADMIN);
    expect(await count(world, 'team_people')).toBe(people);
    expect([await roleOf(jules.id), await stateOf(admin.id), await stateOf(kit.id)]).toEqual(['rep', 'active', 'active']);
    expect((await kit.browser.get('/session')).status).toBe(200);
    expect(await count(world, 'team_invitations', 'user_id = $1 AND used_at IS NULL', [kit.id])).toBe(0);
  });

  it('an admin who lost the role a moment ago does not turn the team off, and the door for the other computers stays', async () => {
    const lane = await join(world, admin, { loginName: 'lane', lastName: 'Larkspur', role: 'admin' });
    const [opened, closed] = [vi.spyOn(world.core.office, 'opened'), vi.spyOn(world.core.office, 'closed')];
    const code = codeOf(world, lane);
    const [demoted, ended] = await inThisOrder(TURNS, '',
      () => admin.browser.send('PATCH', `/team/people/${lane.id}`, { role: 'rep' }),
      () => lane.browser.post('/team/office/off', { password: lane.password, code }));
    expect(demoted!.status).toBe(200);
    expect(ended).toMatchObject(NOT_AN_ADMIN);
    expect((await world.core.db.query('SELECT mode FROM team_state')).rows).toEqual([{ mode: 'office' }]);
    // The door was shut for the change that did not happen, and is asked to open again.
    expect([closed.mock.calls.length, opened.mock.calls.length]).toEqual([1, 1]);
    expect((await admin.browser.get('/team/people')).status).toBe(200);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD })).body).toEqual({ step: 'second-step' });
    vi.restoreAllMocks();
  });

  it('the last step of turning a team on, sent from three windows that all were let in before: the first turns it on, and the others find it on', async () => {
    const other = await teamWorld();
    try {
      const page = new Browser(other);
      const { secret, start } = (await page.post('/team/office/on', FIRST_ADMIN)).body as { secret: string; start: string };
      later(other);
      expect((await page.post('/team/office/on/confirm', { code: appCode(secret, other.clock.now), start })).status).toBe(200);
      // Each of the three was asked while the program still belonged to one person, and waits for its turn to change the team.
      const answers = await linedUp(other, TURNS, '', ...Array.from({ length: 3 }, () => () => new Browser(other).post('/team/office/on/finish', { start })));
      expect(answers.map((answer) => [answer.status, answer.body])).toEqual([[200, { step: 'in' }], [409, { message: 'Team mode is on already.' }], [409, { message: 'Team mode is on already.' }]]);
      expect([await count(other, 'team_people'), await count(other, 'team_sessions'), await count(other, 'team_log', "what = 'team-on'")]).toEqual([1, 1, 1]);
    } finally {
      await other.close();
    }
  });

  it('two who take one invitation, lined up: the second gets nothing', async () => {
    const added = await admin.browser.post('/team/people', { firstName: 'Morgan', lastName: 'Maplewood', loginName: 'morgan', email: '', title: '', phone: '', role: 'rep', managerId: null, apps: null });
    const { id } = added.body.person as { id: string };
    const token = tokenOf(added.body.text);
    const [one, two] = [new Browser(world), new Browser(world)];
    const [first, second] = await inThisOrder(ROW, id, () => one.post('/api/team/invitation', { token, password: OTHER_PASSWORD }), () => two.post('/api/team/invitation', { token, password: THIRD_PASSWORD }));
    expect([first!.status, second!.status]).toEqual([200, 404]);
    expect(await sessions(id)).toBe(1);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'morgan', password: THIRD_PASSWORD })).status).toBe(400);
  });

  it('two right codes with one half session, the later code first: one is let in, and the earlier code counts as used up', async () => {
    const noel = await join(world, admin, { loginName: 'noel', lastName: 'Northfield' });
    const browser = new Browser(world);
    expect((await browser.post('/api/team/sign-in', { loginName: 'noel', password: noel.password })).body).toEqual({ step: 'second-step' });
    const twin = browser.copy();
    later(world, 2 * 60_000);
    const [next, now] = [appCode(noel.secret, world.clock.now, 1), appCode(noel.secret, world.clock.now)];
    const [first, second] = await inThisOrder(ROW, noel.id, () => twin.post('/api/team/second-step', { code: next }), () => browser.post('/api/team/second-step', { code: now }));
    expect([first!.status, second!.status]).toEqual([200, 400]);
    expect(second!.body.message).toMatch(/^This code isn't right\./);
    // The browser in which they set up their authenticator, and the one that was let in now. The half session is gone for both.
    expect([await count(world, 'team_sessions', "user_id = $1 AND step = 'in'", [noel.id]), await count(world, 'team_sessions', "user_id = $1 AND step <> 'in'", [noel.id])]).toEqual([2, 0]);
    expect([await twin.step(), await browser.step()]).toEqual(['in', 'sign-in']);
  });
});
