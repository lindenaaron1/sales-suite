import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeTeamAfter } from '../../../src/server/backup/in-a-team.js';
import { BackupProblem } from '../../../src/server/backup/format.js';
import { closeAfterRestore, NoSuchAdmin, refuseAfterRestore, restoredOf } from '../../../src/server/team/after-restore.js';
import { newClaimCode } from '../../../src/server/team/invitations.js';
import { teamOf } from '../../../src/server/team/state.js';
import { addPerson, appCode, Browser, codeOf, count, join, later, OTHER_PASSWORD, PASSWORD, proof, setUp, signIn, teamServer, teamWorld, THIRD_PASSWORD, turnOn, visitor, type Member, type TeamWorld } from './world.js';

/** When the made-up backup was made. */
const MADE = '2026-12-01T08:00:00.000Z';
const NOT_YET = 'A backup was restored. Until an admin has looked at the list of people, nobody else can sign in. Ask an admin, then try again.';

const lastLine = async (world: TeamWorld): Promise<{ what: string; who: string | null; text: string }> =>
  (await world.core.db.query<{ what: string; who: string | null; text: string }>('SELECT what, who, text FROM team_log ORDER BY id DESC LIMIT 1')).rows[0]!;

/** The password is taken, and what the second step says to a right code. */
async function secondStepOf(world: TeamWorld, member: Member, browser = new Browser(world, member.browser.from)): Promise<{ status: number; message?: string; browser: Browser }> {
  expect((await browser.post('/api/team/sign-in', { loginName: member.loginName, password: member.password })).body.step).toBe('second-step');
  const answer = await browser.post('/api/team/second-step', { code: codeOf(world, member) });
  return { status: answer.status, message: answer.body.message, browser };
}

describe('after a backup of a team in an office was restored', () => {
  let world: TeamWorld;
  let dana: Member, robin: Member, kim: Member;
  beforeAll(async () => {
    world = await teamWorld();
    dana = await turnOn(world);
    robin = await join(world, dana, { loginName: 'robin' });
    kim = await join(world, dana, { loginName: 'kim', role: 'admin', firstName: 'Kim', lastName: 'Alder' }, THIRD_PASSWORD);
  });
  afterAll(() => world.close());

  it('nobody is in any more, and nobody gets in but an admin at the main computer, until an admin has looked at the people', async () => {
    const key = (await robin.browser.post('/team/ai-keys', { label: 'Desk', ...proof(world, robin) })).body.key as string;
    const sam = await addPerson(dana, { loginName: 'sam', firstName: 'Sam', lastName: 'Cedar' });
    expect((await new Browser(world).post('/api/team/invitation/look', { token: sam.token })).status).toBe(200);

    expect(await closeAfterRestore(world.core, MADE, null, world.clock.now)).toEqual({ mode: 'office', admins: ['dana', 'kim'], named: null });
    for (const table of ['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']) expect(await count(world, table), table).toBe(0);
    for (const member of [dana, robin, kim]) expect((await member.browser.get('/session')).status, member.loginName).toBe(401);
    expect((await world.call('GET', '/ai', undefined, { 'x-ai': '1', authorization: `Bearer ${key}` })).status).toBe(401);
    expect((await new Browser(world).post('/api/team/invitation/look', { token: sam.token })).status).toBe(404);
    expect(restoredOf(await teamOf(world.core.db))).toEqual({ at: world.clock.now.toISOString(), madeAt: MADE, admin: null });
    expect(await lastLine(world)).toEqual({
      what: 'restored', who: null,
      text: 'The backup of 2026-12-01 08:00 UTC was restored. Passwords, authenticators, roles and who is switched off are as they were then. Sessions, invitations and keys for AI programs ended. Until an admin has looked at the list of people, nobody else signs in.',
    });
    const { rows: told } = await world.core.db.query<{ user_id: string; text: string }>("SELECT user_id, text FROM crm_notices WHERE title = 'A backup was restored' ORDER BY user_id");
    expect(told.map((row) => row.user_id).sort()).toEqual([dana.id, kim.id].sort());
    expect(told[0]!.text).toContain('whoever was switched off since is on again');
    // A stranger learns nothing of it.
    expect((await new Browser(world).get('/api/team/state')).body).toEqual({ mode: 'office', step: 'sign-in', team: 'Example Office' });

    // Somebody who is no admin: the password and the code are right, and they are told what has to happen first.
    const waiting = await secondStepOf(world, robin);
    expect([waiting.status, waiting.message]).toEqual([403, NOT_YET]);
    expect(await waiting.browser.step()).toBe('second-step');
    expect((await waiting.browser.get('/session')).status).toBe(401);
    // Whoever does not have the code hears nothing of a restore.
    const guesser = new Browser(world);
    await guesser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    expect((await guesser.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now, 100) })).body.message).toContain('This code isn\'t right.');
    // An admin at another computer of the office waits too: whoever restored the backup sits at the main computer.
    await expect(refuseAfterRestore(world.core, world.core.db, kim.id, { here: false })).rejects.toThrow('A backup was restored on the main computer. An admin signs in there first');
    const elsewhere = new Browser(world);
    await elsewhere.post('/api/team/sign-in', { loginName: 'kim', password: THIRD_PASSWORD });
    expect(await elsewhere.post('/api/team/second-step', { code: codeOf(world, kim) }, { via: '1.1 something-in-between' })).toMatchObject({ status: 403, body: { message: expect.stringContaining('on the main computer') } });

    // An admin at the main computer is in, and is shown who can sign in again.
    const admin = await signIn(world, kim);
    expect((await admin.get('/api/team/state')).body).toEqual({ mode: 'office', step: 'in', team: 'Example Office', afterRestore: true });
    const view = (await admin.get('/team/after-restore')).body as { backupMadeAt: string; restoredAt: string; people: { id: string; loginName: string; state: string; role: string }[] };
    expect([view.backupMadeAt, view.restoredAt]).toEqual([MADE, restoredOf(await teamOf(world.core.db))!.at]);
    expect(view.people.map((p) => [p.loginName, p.role, p.state])).toEqual([['kim', 'admin', 'active'], ['dana', 'admin', 'active'], ['robin', 'rep', 'active'], ['sam', 'rep', 'invited']]);
    // The other admin gets in there too. Robin still does not.
    const other = await signIn(world, dana);
    expect((await secondStepOf(world, robin)).status).toBe(403);

    // Nothing opens while the list is not right.
    expect(await admin.post('/team/after-restore/seen', { off: [kim.id] })).toMatchObject({ status: 400, body: { message: 'You can\'t switch yourself off here.' } });
    expect((await admin.post('/team/after-restore/seen', { off: [sam.id, 'nobody-has-this-id'] })).status).toBe(404);
    expect(await count(world, 'team_people', "state = 'off'")).toBe(0);
    expect((await admin.get('/api/team/state')).body.afterRestore).toBe(true);
    expect((await secondStepOf(world, robin)).status).toBe(403);

    // The admin switches one off and has looked: everybody else signs in again.
    expect((await admin.post('/team/after-restore/seen', { off: [sam.id] })).body).toEqual({ ok: true, switchedOff: 1 });
    expect(await lastLine(world)).toMatchObject({
      what: 'restored', who: kim.id,
      text: 'Kim Alder looked at the people after the restore of the backup of 2026-12-01 08:00 UTC: 3 can sign in again, 1 was switched off. The sign-in is open to everybody again.',
    });
    expect((await admin.get('/api/team/state')).body).toEqual({ mode: 'office', step: 'in', team: 'Example Office' });
    expect((await admin.get('/team/after-restore')).body ?? null).toBeFalsy();
    expect((await admin.post('/team/after-restore/seen', { off: [] })).status).toBe(409);
    expect((await other.get('/session')).status).toBe(200);
    expect((await secondStepOf(world, robin)).status).toBe(200);
    expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'sam', password: OTHER_PASSWORD })).status).toBe(400);
  });

  it('keeps a new person who finishes joining out as well, and is nothing that somebody who is no admin can look at or end', async () => {
    await closeAfterRestore(world.core, MADE, null, world.clock.now);
    const admin = await signIn(world, dana);
    const offBefore = await count(world, 'team_people', "state = 'off'");
    const lee = await addPerson({ ...dana, browser: admin }, { loginName: 'lee', firstName: 'Lee', lastName: 'Dale' });
    // A new person takes their invitation and sets up the authenticator: they wait like everybody else, and lose nothing by it.
    const browser = new Browser(world);
    expect((await browser.post('/api/team/invitation', { token: lee.token, password: OTHER_PASSWORD })).body.step).toBe('set-up');
    const { secret } = (await browser.post('/api/team/authenticator')).body as { secret: string };
    later(world);
    expect(await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) })).toMatchObject({ status: 403, body: { message: NOT_YET } });
    expect(await browser.step()).toBe('set-up');
    for (const [method, path] of [['GET', '/team/after-restore'], ['POST', '/team/after-restore/seen']] as const) expect((await browser.send(method, path, method === 'GET' ? undefined : { off: [] })).status, path).toBe(401);
    // What can't be read as a list of people is no "nobody": the sign-in stays closed.
    for (const off of ['all', null, { 0: lee.id }, [lee.id, 7], [''], undefined]) {
      expect(await admin.post('/team/after-restore/seen', { off }), JSON.stringify(off)).toMatchObject({ status: 400, body: { message: 'Say who is to be switched off, as a list of their ids. An empty list switches nobody off.' } });
    }
    expect((await admin.get('/api/team/state')).body.afterRestore).toBe(true);
    expect(await count(world, 'team_people', "state = 'off'")).toBe(offBefore);
    // It lets everybody of the backup in again. So an admin who signed in some minutes ago types the password and a code first.
    later(world, 6 * 60_000);
    expect(await admin.post('/team/after-restore/seen', { off: [] })).toMatchObject({ status: 400, body: { errors: [{ field: 'password', code: 'NEEDED' }, { field: 'code', code: 'NEEDED' }] } });
    expect((await admin.get('/api/team/state')).body.afterRestore).toBe(true);

    // Robin waits meanwhile with the right password and right codes. None of them is counted or used up, a recovery code neither.
    const waiting = new Browser(world);
    expect((await waiting.post('/api/team/sign-in', { loginName: 'robin', password: robin.password })).body.step).toBe('second-step');
    const recoveryCodes = async (): Promise<number> => (await world.core.db.query<{ n: number }>('SELECT cardinality(recovery_hashes) AS n FROM team_people WHERE user_id = $1', [robin.id])).rows[0]!.n;
    const before = await recoveryCodes();
    for (let i = 0; i < 6; i += 1) expect(await waiting.post('/api/team/second-step', { code: codeOf(world, robin) }), String(i)).toMatchObject({ status: 403, body: { message: NOT_YET } });
    expect(await waiting.post('/api/team/second-step', { code: robin.codes[0] })).toMatchObject({ status: 403, body: { message: NOT_YET } });
    expect(await recoveryCodes()).toBe(before);
    // Wrong codes make a wait as ever, and during it a right code is answered like a wrong one: nobody finds out here which code is right.
    for (let i = 0; i < 5; i += 1) expect((await waiting.post('/api/team/second-step', { code: '000000' })).status, String(i)).toBe(400);
    expect((await waiting.post('/api/team/sign-in', { loginName: 'robin', password: robin.password })).body.step).toBe('second-step');
    expect((await waiting.post('/api/team/second-step', { code: robin.codes[0] })).status).toBe(429);
    later(world, 60_000);
    expect((await waiting.post('/api/team/sign-in', { loginName: 'robin', password: robin.password })).body.step).toBe('second-step');
    expect(await waiting.post('/api/team/second-step', { code: codeOf(world, robin) })).toMatchObject({ status: 403, body: { message: NOT_YET } });

    expect((await admin.post('/team/after-restore/seen', { off: [], ...proof(world, dana) })).body).toEqual({ ok: true, switchedOff: 0 });
    // The sign-in is open: Robin gets in with the next code, without a wait, and the recovery code is still theirs.
    expect(await waiting.post('/api/team/second-step', { code: codeOf(world, robin) })).toMatchObject({ status: 200, body: { step: 'in' } });
    const withRecovery = new Browser(world);
    await withRecovery.post('/api/team/sign-in', { loginName: 'robin', password: robin.password });
    expect(await withRecovery.post('/api/team/second-step', { code: robin.codes.shift() })).toMatchObject({ status: 200, body: { step: 'in' } });
    later(world);
    expect((await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) })).status).toBe(200);
    expect(await browser.step()).toBe('in');
    for (const [method, path] of [['GET', '/team/after-restore'], ['POST', '/team/after-restore/seen']] as const) {
      expect(await browser.send(method, path, method === 'GET' ? undefined : { off: [] }), path).toMatchObject({ status: 403, body: { message: 'Only an admin can do this.' } });
    }
  });
});

describe('after a backup was restored on a server', () => {
  let world: TeamWorld;
  let dana: Member, kim: Member, robin: Member;
  beforeAll(async () => {
    world = await teamServer();
    const browser = new Browser(world, visitor());
    const claimed = await browser.post('/api/team/claim', { code: await newClaimCode(world.core.db, world.clock.now), team: 'Example Team', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD });
    expect(claimed.body).toEqual({ step: 'set-up' });
    dana = { id: world.me, loginName: 'dana', password: PASSWORD, ...await setUp(world, browser), browser };
    kim = await join(world, dana, { loginName: 'kim', role: 'admin', firstName: 'Kim', lastName: 'Alder' }, THIRD_PASSWORD);
    robin = await join(world, dana, { loginName: 'robin' });
  });
  afterAll(() => world.close());

  it('every admin gets in over the internet, and nobody else', async () => {
    expect(await closeAfterRestore(world.core, MADE, null, world.clock.now)).toEqual({ mode: 'server', admins: ['dana', 'kim'], named: null });
    expect((await secondStepOf(world, robin)).message).toBe(NOT_YET);
    const { status, browser } = await secondStepOf(world, kim);
    expect(status).toBe(200);
    expect((await browser.get('/api/team/state')).body.afterRestore).toBe(true);
    expect((await secondStepOf(world, dana)).status).toBe(200);
    expect((await browser.post('/team/after-restore/seen', { off: [] })).body).toEqual({ ok: true, switchedOff: 0 });
    expect((await secondStepOf(world, robin)).status).toBe(200);
  });

  it('only the admin who was named at the restore gets in first', async () => {
    // A name that is no admin's, or nobody's: nothing is closed and nothing is changed.
    const sessions = await count(world, 'team_sessions');
    for (const name of ['robin', 'nobody']) {
      const refused = await closeAfterRestore(world.core, MADE, name, world.clock.now).then(() => null, (error: unknown) => error);
      expect(refused, name).toBeInstanceOf(NoSuchAdmin);
      expect((refused as NoSuchAdmin).admins).toEqual(['dana', 'kim']);
    }
    expect([restoredOf(await teamOf(world.core.db)), await count(world, 'team_sessions')]).toEqual([null, sessions]);

    // Robin was in the middle of joining when the backup was made: the password alone lets nobody set up an authenticator now.
    await world.core.db.query("UPDATE team_people SET set_up_until = $1::timestamptz + interval '1 day' WHERE user_id = $2", [world.clock.now.toISOString(), robin.id]);
    expect(await closeAfterRestore(world.core, MADE, ' KIM ', world.clock.now)).toEqual({ mode: 'server', admins: ['dana', 'kim'], named: 'kim' });
    expect(await count(world, 'team_people', 'set_up_until IS NOT NULL OR otp_pending IS NOT NULL')).toBe(0);
    expect(await secondStepOf(world, dana)).toMatchObject({ status: 403, message: 'A backup was restored. Until Kim Alder has looked at the list of people, nobody else can sign in.' });
    expect((await secondStepOf(world, robin)).message).toBe(NOT_YET);
    const { status, browser } = await secondStepOf(world, kim);
    expect(status).toBe(200);
    expect((await browser.post('/team/after-restore/seen', { off: [robin.id] })).body).toEqual({ ok: true, switchedOff: 1 });
    expect((await secondStepOf(world, dana)).status).toBe(200);
    expect((await new Browser(world, visitor()).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD })).status).toBe(400);
  });

  it('the restore itself fails on the restored data when there are several admins and none was named', async () => {
    const refused = await closeTeamAfter(world.core, MADE, null).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(BackupProblem);
    expect((refused as Error).message).toMatch(/^This backup has more than one admin who can sign in: dana, kim\. .* Type the command again with --admin=dana or --admin=kim behind the file\.$/);
    expect(await closeTeamAfter(world.core, MADE, 'dana')).toEqual({ mode: 'server', admins: ['dana', 'kim'], named: 'dana' });
  });
});

describe('a restore of what is no team with people', () => {
  it('closes nothing: the data of one person, and a server that nobody has claimed', async () => {
    const [alone, unclaimed] = [await teamWorld(), await teamServer()];
    try {
      for (const world of [alone, unclaimed]) {
        expect(await closeAfterRestore(world.core, MADE, null, world.clock.now)).toBeNull();
        expect(restoredOf(await teamOf(world.core.db))).toBeNull();
        expect(await count(world, 'team_log')).toBe(0);
      }
      expect((await alone.call('GET', '/session')).status).toBe(200);
      expect((await new Browser(unclaimed, visitor()).get('/api/team/state')).body.step).toBe('claim');
    } finally {
      await alone.close();
      await unclaimed.close();
    }
  });
});
