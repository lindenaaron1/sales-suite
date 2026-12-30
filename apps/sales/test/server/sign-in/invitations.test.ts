import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addPerson, Browser, count, later, OTHER_PASSWORD, setUp, proof, signIn, teamTables, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from './world.js';

const HOUR = 3_600_000;
const NO_INVITATION = { status: 404, body: { message: 'This invitation can\'t be used. It was used already, is too old, or was replaced by a newer one. Ask an admin for a new one.' } };
const LOOK = '/api/team/invitation/look';
const TAKE = '/api/team/invitation';

let world: TeamWorld;
let admin: Member;
beforeAll(async () => {
  world = await teamWorld();
  admin = await turnOn(world);
});
afterAll(() => world.close());
// The clock moves by days in here.
beforeEach(async () => { await signIn(world, admin, admin.browser); });

const stateOf = async (id: string): Promise<{ state: string; invitedUntil: string | null; hasAuthenticator: boolean }> =>
  ((await admin.browser.get('/team/people')).body as { id: string; state: string; invitedUntil: string | null; hasAuthenticator: boolean }[]).find((person) => person.id === id)!;

describe('an invitation', () => {
  it('is a text that an admin copies once, for one person, and of which only a hash is kept', async () => {
    const added = await admin.browser.post('/team/people', { firstName: 'Robin', lastName: 'Birchwood', loginName: ' Robin.B ', email: 'Robin@Example.com', title: 'Sales', phone: '555-0100', role: 'rep', managerId: admin.id, apps: null });
    expect(added.status).toBe(200);
    expect(added.body.person).toMatchObject({ firstName: 'Robin', lastName: 'Birchwood', loginName: 'robin.b', email: 'robin@example.com', role: 'rep', managerId: admin.id, apps: null, state: 'invited', hasAuthenticator: false, lastSeenAt: null, invitedUntil: added.body.expiresAt, records: 0 });
    expect(Date.parse(added.body.expiresAt) - world.clock.now.getTime()).toBe(72 * HOUR);
    const text = added.body.text as string;
    expect(text.replace(/\n/g, '')).toMatch(/^SalesSuiteTeam1\/[A-Za-z0-9+/]+\/[0-9a-f]{8}\/end$/);
    for (const line of text.split('\n')) expect(line.length).toBeLessThanOrEqual(72);
    const token = tokenOf(text);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(await teamTables(world)) + JSON.stringify(world.log)).not.toContain(token);
    expect((await admin.browser.get('/team/people')).bytes.toString()).not.toContain(token);
    expect((await admin.browser.get('/team/log?what=person-added')).body.lines[0]).toMatchObject({ text: 'Dana Ashdown added Robin Birchwood to the team.', who: { id: admin.id, name: 'Dana Ashdown' }, address: '127.0.0.1' });
  });

  it('can be looked at as often as somebody likes, works once, and a weak password does not use it up', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'casey', lastName: 'Coldwater', firstName: 'Casey' });
    const browser = new Browser(world);
    const before = await teamTables(world);
    for (let i = 0; i < 3; i++) {
      expect((await browser.post(LOOK, { token })).body).toEqual({ team: 'Example Office', name: 'Casey Coldwater', loginName: 'casey', what: 'join', expiresAt: expect.any(String) });
    }
    expect(await teamTables(world)).toEqual(before);
    for (const password of ['short', 'casey coldwater casey', 'password1234', undefined, 12]) expect((await browser.post(TAKE, { token, password })).status, String(password)).toBe(400);
    expect(await browser.step()).toBe('sign-in');
    expect((await stateOf(id)).state).toBe('invited');

    expect((await browser.post(TAKE, { token, password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    // Nobody is signed in by an invitation alone.
    expect((await browser.get('/session')).status).toBe(401);
    expect(await stateOf(id)).toMatchObject({ state: 'active', invitedUntil: null, hasAuthenticator: false });
    for (const again of [browser, new Browser(world)]) {
      expect(await again.post(TAKE, { token, password: THIRD_PASSWORD })).toMatchObject(NO_INVITATION);
      expect(await again.post(LOOK, { token })).toMatchObject(NO_INVITATION);
    }
    // The first one who took it is still where they were.
    expect(await browser.step()).toBe('set-up');
    await setUp(world, browser);
    expect((await browser.get('/session')).body.user).toMatchObject({ id, name: 'Casey Coldwater', role: 'rep' });
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'casey', password: THIRD_PASSWORD })).status).toBe(400);
  });

  it('that never was looks the same as one that was used, whatever is sent in its place', async () => {
    for (const token of ['x'.repeat(43), '', 'x', 'x'.repeat(5000), null, 12, ['x'], { a: 1 }, undefined, '../../../etc/passwd', `${'x'.repeat(42)}\u00e9`]) {
      expect(await new Browser(world).post(LOOK, { token }), String(token).slice(0, 20)).toMatchObject(NO_INVITATION);
      expect(await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD }), String(token).slice(0, 20)).toMatchObject(NO_INVITATION);
    }
    // A token is never taken from the address, where logs and histories would keep it.
    expect((await new Browser(world).get(`${LOOK}?token=${'x'.repeat(43)}`)).status).toBe(404);
    expect((await new Browser(world).get(`/api/team/invitation/${'x'.repeat(43)}`)).status).toBe(404);
  });

  it('is over after three days, and a new one from the admin takes the place of the one before', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'devon', lastName: 'Dunmore' });
    later(world, 72 * HOUR - 1000);
    expect((await new Browser(world).post(LOOK, { token })).status).toBe(200);
    later(world, 1000);
    expect(await new Browser(world).post(LOOK, { token })).toMatchObject(NO_INVITATION);
    expect(await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);
    await signIn(world, admin, admin.browser);
    expect(await stateOf(id)).toMatchObject({ state: 'invited', invitedUntil: null });

    const second = await admin.browser.post(`/team/people/${id}/invite`);
    expect(second.body.person).toMatchObject({ id, state: 'invited', invitedUntil: second.body.expiresAt });
    const third = await admin.browser.post(`/team/people/${id}/invite`);
    // Taken back: the second one stopped when the third was made.
    expect(await new Browser(world).post(TAKE, { token: tokenOf(second.body.text), password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);
    expect(await count(world, 'team_invitations', 'user_id = $1', [id])).toBe(1);
    const browser = new Browser(world);
    expect((await browser.post(TAKE, { token: tokenOf(third.body.text), password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    // Somebody who has joined gets no invitation of this kind any more.
    expect((await admin.browser.post(`/team/people/${id}/invite`)).status).toBe(409);
    expect((await admin.browser.post(`/team/people/${admin.id}/invite`, proof(world, admin))).status).toBe(409);
    expect((await admin.browser.post('/team/people/a00000000000000000/invite')).status).toBe(404);
    expect((await admin.browser.post('/team/people/not-a-person/invite')).status).toBe(400);
  });

  it('stops when the person is switched off, and does not come back with them', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'ellis', lastName: 'Elmhurst' });
    expect((await admin.browser.post(`/team/people/${id}/off`, { giveTo: null })).body.state).toBe('off');
    expect(await new Browser(world).post(LOOK, { token })).toMatchObject(NO_INVITATION);
    expect(await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);
    expect((await admin.browser.post(`/team/people/${id}/invite`)).status).toBe(409);
    expect((await admin.browser.post(`/team/people/${id}/reset`, { what: 'password', ...proof(world, admin) })).status).toBe(409);
    expect((await admin.browser.post(`/team/people/${id}/on`)).body).toMatchObject({ state: 'invited', invitedUntil: null });
    expect(await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);
    expect((await admin.browser.post(`/team/people/${id}/reset`, { what: 'password', ...proof(world, admin) })).status).toBe(409);
    expect((await admin.browser.post(`/team/people/${id}/invite`)).status).toBe(200);
  });

  it('is taken back by an admin before it is used: it lets nobody in, the log says who did it, and a new one can follow', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'indigo', lastName: 'Ironwood' });
    const path = `/team/people/${id}/invite`;
    const back = await admin.browser.send('DELETE', path);
    expect(back).toMatchObject({ status: 200, body: { id, loginName: 'indigo', state: 'invited', invitedUntil: null, hasAuthenticator: false } });
    expect(await new Browser(world).post(LOOK, { token })).toMatchObject(NO_INVITATION);
    expect(await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);
    expect(await count(world, 'team_invitations', 'user_id = $1', [id])).toBe(0);
    expect(await count(world, 'team_sessions', 'user_id = $1', [id])).toBe(0);
    const line = (await admin.browser.get('/team/log?what=invitation-taken-back')).body.lines[0];
    expect(line).toMatchObject({ what: 'invitation-taken-back', text: 'Dana Ashdown took back the invitation of Robin Ironwood.', who: { id: admin.id, name: 'Dana Ashdown' } });
    expect(JSON.stringify(await teamTables(world))).not.toContain(token);

    // There is nothing to take back twice, and nothing where it was used or is over. Nothing is written down then.
    const lines = await count(world, 'team_log', "what = 'invitation-taken-back'");
    const none = { status: 409, body: { message: 'This person has no open invitation: it was used already, or it is over.' } };
    expect(await admin.browser.send('DELETE', path)).toMatchObject(none);
    expect(await admin.browser.send('DELETE', `/team/people/${admin.id}/invite`)).toMatchObject(none);
    const late = await admin.browser.post(path);
    later(world, 72 * HOUR);
    await signIn(world, admin, admin.browser);
    expect(await admin.browser.send('DELETE', path)).toMatchObject(none);
    expect((await admin.browser.send('DELETE', '/team/people/a00000000000000000/invite')).status).toBe(404);
    expect((await admin.browser.send('DELETE', '/team/people/not-a-person/invite')).status).toBe(400);
    expect(await count(world, 'team_log', "what = 'invitation-taken-back'")).toBe(lines);
    expect(await new Browser(world).post(TAKE, { token: tokenOf(late.body.text), password: OTHER_PASSWORD })).toMatchObject(NO_INVITATION);

    const next = await admin.browser.post(path);
    expect(next.body.person).toMatchObject({ id, state: 'invited', invitedUntil: next.body.expiresAt });
    const browser = new Browser(world);
    expect((await browser.post(TAKE, { token: tokenOf(next.body.text), password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    // Used: the person has chosen their password, and no admin takes that back by this way.
    expect(await admin.browser.send('DELETE', path)).toMatchObject(none);
    expect(await browser.step()).toBe('set-up');
  });

  it('that followed a reset is taken back too, and what was reset stays reset', async () => {
    const { id, token: first } = await addPerson(admin, { loginName: 'jules', lastName: 'Juniper' });
    const browser = new Browser(world);
    await browser.post(TAKE, { token: first, password: OTHER_PASSWORD });
    await setUp(world, browser);
    const reset = await admin.browser.post(`/team/people/${id}/reset`, { what: 'password', ...proof(world, admin) });
    expect(reset.status).toBe(200);
    expect(await admin.browser.send('DELETE', `/team/people/${id}/invite`)).toMatchObject({ status: 200, body: { id, state: 'active', invitedUntil: null, hasAuthenticator: true } });
    expect(await new Browser(world).post(TAKE, { token: tokenOf(reset.body.text), password: THIRD_PASSWORD })).toMatchObject(NO_INVITATION);
    // Neither the old password nor the old session lets them in again.
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'jules', password: OTHER_PASSWORD })).status).toBe(400);
    expect((await browser.get('/session')).status).toBe(401);
    const again = await admin.browser.post(`/team/people/${id}/reset`, { what: 'password', ...proof(world, admin) });
    const fresh = new Browser(world);
    expect((await fresh.post(TAKE, { token: tokenOf(again.body.text), password: THIRD_PASSWORD })).body).toEqual({ step: 'second-step' });
  });

  it('taken back and taken at the same moment goes one way: either nobody gets in, or the admin is told that it was used', async () => {
    for (const loginName of ['kit-one', 'kit-two', 'kit-three']) {
      const { id, token } = await addPerson(admin, { loginName, lastName: 'Kingsley' });
      const browser = new Browser(world);
      const [back, taken] = await Promise.all([admin.browser.send('DELETE', `/team/people/${id}/invite`), browser.post(TAKE, { token, password: OTHER_PASSWORD })]);
      const kept = (await world.core.db.query<{ joined: boolean }>('SELECT password_hash IS NOT NULL AS joined FROM team_people WHERE user_id = $1', [id])).rows[0]!.joined;
      const seen = { back: back.status, taken: taken.status, sessions: await count(world, 'team_sessions', 'user_id = $1', [id]), kept, step: await browser.step() };
      const nobodyIn = { back: 200, taken: 404, sessions: 0, kept: false, step: 'sign-in' };
      const used = { back: 409, taken: 200, sessions: 1, kept: true, step: 'set-up' };
      expect([nobodyIn, used], loginName).toContainEqual(seen);
    }
  });

  it('taken by two at the same moment is one person\'s: the other gets nothing and changes nothing', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'finley', lastName: 'Fairlane' });
    const [one, two] = [new Browser(world), new Browser(world)];
    const answers = await Promise.all([one.post(TAKE, { token, password: OTHER_PASSWORD }), two.post(TAKE, { token, password: THIRD_PASSWORD })]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404]);
    const [winner, loser, password, other] = answers[0]!.status === 200 ? [one, two, OTHER_PASSWORD, THIRD_PASSWORD] : [two, one, THIRD_PASSWORD, OTHER_PASSWORD];
    expect([await winner.step(), await loser.step()]).toEqual(['set-up', 'sign-in']);
    expect(await count(world, 'team_sessions', 'user_id = $1', [id])).toBe(1);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'finley', password: other })).status).toBe(400);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'finley', password })).body).toEqual({ step: 'set-up' });
  });

  it('leaves three days to finish the set-up with the chosen password, and then an admin has to help', async () => {
    const { id, token } = await addPerson(admin, { loginName: 'gray', lastName: 'Glenwood' });
    later(world, HOUR);
    await new Browser(world).post(TAKE, { token, password: OTHER_PASSWORD });
    later(world, 70 * HOUR);
    const browser = new Browser(world);
    expect((await browser.post('/api/team/sign-in', { loginName: 'gray', password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    later(world, HOUR);
    // The same words as for a wrong password.
    expect(await new Browser(world).post('/api/team/sign-in', { loginName: 'gray', password: OTHER_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    await signIn(world, admin, admin.browser);
    expect(await stateOf(id)).toMatchObject({ state: 'active', hasAuthenticator: false });
    const reset = await admin.browser.post(`/team/people/${id}/reset`, { what: 'authenticator', ...proof(world, admin) });
    expect(reset.status).toBe(200);
    const fresh = new Browser(world);
    expect((await fresh.post(TAKE, { token: tokenOf(reset.body.text), password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    await setUp(world, fresh);
    expect(await fresh.step()).toBe('in');
  });

  it('opened in a browser where somebody else is signed in ends that session', async () => {
    const { token } = await addPerson(admin, { loginName: 'harper', lastName: 'Hartwell' });
    const shared = await signIn(world, admin);
    expect((await shared.post(TAKE, { token, password: OTHER_PASSWORD })).body).toEqual({ step: 'set-up' });
    expect((await shared.get('/team/people')).status).toBe(401);
    await setUp(world, shared);
    expect((await shared.get('/session')).body.user.name).toBe('Robin Hartwell');
    expect((await shared.get('/team/people')).status).toBe(403);
  });
});
