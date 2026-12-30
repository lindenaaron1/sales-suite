import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressFor, codeHash, looksLikeAppCode, minutesOff, newRecoveryCodes, newSecret, randomCode, stepOfCode } from '../../../src/server/team/otp.js';
import { startSession } from '../../../src/server/team/sessions.js';
import { addPerson, appCode, Browser, codeOf, join, later, OTHER_PASSWORD, proof, setUp, signIn, teamTables, teamWorld, THIRD_PASSWORD, turnOn, type Member, type TeamWorld } from './world.js';

/** The secret of the examples in the standard for these codes (RFC 6238): the text 12345678901234567890. */
const STANDARD = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('the codes of an authenticator app', () => {
  it('are the ones of the standard, here and in the test\'s own sum', () => {
    for (const [seconds, code] of [[59, '287082'], [1_111_111_109, '081804'], [1_111_111_111, '050471'], [1_234_567_890, '005924'], [2_000_000_000, '279037'], [20_000_000_000, '353130']] as const) {
      const at = new Date(seconds * 1000);
      expect(appCode(STANDARD, at), String(seconds)).toBe(code);
      expect(stepOfCode(STANDARD, code, at), String(seconds)).toBe(Math.floor(seconds / 30));
    }
  });

  it('count for their own half minute, the one before and the one after, however they are typed', () => {
    const at = new Date('2026-12-21T17:00:10Z');
    const step = Math.floor(at.getTime() / 30_000);
    expect([-2, -1, 0, 1, 2].map((off) => stepOfCode(STANDARD, appCode(STANDARD, at, off), at))).toEqual([null, step - 1, step, step + 1, null]);
    const code = appCode(STANDARD, at);
    for (const typed of [`${code.slice(0, 3)} ${code.slice(3)}`, ` ${code}\n`, `${code.slice(0, 3)}-${code.slice(3)}`]) expect(stepOfCode(STANDARD, typed, at)).toBe(step);
    for (const typed of ['', '12345', '1234567', 'abcdef', `${code}0`, `0${code}`, code.replace(/\d$/, 'x'), '١٢٣٤٥٦']) expect(stepOfCode(STANDARD, typed, at), typed).toBeNull();
    expect([looksLikeAppCode('123 456'), looksLikeAppCode('123-456'), looksLikeAppCode('12345'), looksLikeAppCode('ABCDEF-ABCDEF-ABCDEF-ABCDEF')]).toEqual([true, true, false, false]);
  });

  it('tell at the set-up by how much a phone\'s clock is off', () => {
    const at = new Date('2026-12-21T17:00:10Z');
    expect([0, 1, -1].map((off) => minutesOff(STANDARD, appCode(STANDARD, at, off), at))).toEqual([null, null, null]);
    expect([2, 6, -6, 20, -20].map((off) => minutesOff(STANDARD, appCode(STANDARD, at, off), at))).toEqual([1, 3, 3, 10, 10]);
    expect(minutesOff(STANDARD, appCode(STANDARD, at, 21), at)).toBeNull();
    expect(minutesOff(STANDARD, 'abcdef', at)).toBeNull();
  });

  it('come from a secret of 160 random bits, which the phone gets with the names of the team and the person', () => {
    const secrets = Array.from({ length: 50 }, newSecret);
    for (const secret of secrets) expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(new Set(secrets).size).toBe(50);
    const address = new URL(addressFor(STANDARD, 'dana', 'Example: (Office)'));
    expect([address.protocol, address.host]).toEqual(['otpauth:', 'totp']);
    expect(decodeURIComponent(address.pathname)).toBe('/Sales Suite (Example   Office):dana');
    expect(Object.fromEntries(address.searchParams)).toEqual({ issuer: 'Sales Suite (Example   Office)', secret: STANDARD, algorithm: 'SHA1', digits: '6', period: '30' });
  });
});

describe('recovery codes', () => {
  it('are ten of 120 random bits each, kept as a hash, and read however they are typed', () => {
    const { codes, hashes } = newRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const [i, code] of codes.entries()) {
      expect(code).toMatch(/^([A-HJ-NP-Z2-9]{6}-){3}[A-HJ-NP-Z2-9]{6}$/);
      expect(hashes[i]).toBe(createHash('sha256').update(`code:${code.replaceAll('-', '')}`).digest('hex'));
      expect(codeHash(code.toLowerCase().replaceAll('-', ' '))).toBe(hashes[i]);
      expect(codeHash(` ${code.replaceAll('-', '')} `)).toBe(hashes[i]);
    }
    for (const typed of ['', '123456', 'ABCDEF-ABCDEF-ABCDEF-ABCDE', 'ABCDEF-ABCDEF-ABCDEF-ABCDEFG', 'ABCDEF-ABCDEF-ABCDEF-ABCDE1', 'ABCDEF-ABCDEF-ABCDEF-ABCDE!']) expect(codeHash(typed), typed).toBeNull();
    // Every letter comes about equally often: no part of the random bytes is thrown away or used twice.
    const letters = Array.from({ length: 400 }, randomCode).join('').replaceAll('-', '');
    const counts = new Map<string, number>();
    for (const letter of letters) counts.set(letter, (counts.get(letter) ?? 0) + 1);
    expect(counts.size).toBe(32);
    for (const [letter, n] of counts) expect(n, letter).toBeGreaterThan(200);
  });
});

describe('the second step', () => {
  let world: TeamWorld;
  let admin: Member;
  let robin: Member;
  beforeAll(async () => {
    world = await teamWorld();
    admin = await turnOn(world);
    robin = await join(world, admin, { loginName: 'robin' });
  });
  afterAll(() => world.close());

  const half = async (member: Member): Promise<Browser> => {
    const browser = new Browser(world);
    expect((await browser.post('/api/team/sign-in', { loginName: member.loginName, password: member.password })).body).toEqual({ step: 'second-step' });
    return browser;
  };
  const second = async (browser: Browser, code: string): Promise<number> => (await browser.post('/api/team/second-step', { code })).status;

  it('takes a code once: not a second time, and no earlier one after it', async () => {
    later(world, 5 * 60_000);
    const now = world.clock.now;
    const [one, two, three, four] = [await half(robin), await half(robin), await half(robin), await half(robin)];
    expect(await second(one, appCode(robin.secret, now))).toBe(200);
    // The same code again, and the one before it, which the app showed half a minute ago.
    expect(await second(two, appCode(robin.secret, now))).toBe(400);
    expect(await second(two, appCode(robin.secret, now, -1))).toBe(400);
    expect(await two.step()).toBe('second-step');
    // The one a phone that is a little ahead shows already.
    expect(await second(two, appCode(robin.secret, now, 1))).toBe(200);
    expect(await second(three, appCode(robin.secret, now, 1))).toBe(400);
    later(world, 60_000);
    expect(await second(three, appCode(robin.secret, now, 1))).toBe(400);
    expect(await second(four, `${appCode(robin.secret, world.clock.now).slice(0, 3)} ${appCode(robin.secret, world.clock.now).slice(3)}`)).toBe(200);
    // The code that set the authenticator up was used by that too.
    const casey = await join(world, admin, { loginName: 'casey', lastName: 'Coldwater' });
    expect(await second(await half(casey), appCode(casey.secret, world.clock.now))).toBe(400);
  });

  it('takes a recovery code once, tells the person, and leaves the others good', async () => {
    const [first, again] = [robin.codes[0]!, robin.codes[1]!];
    expect(await second(await half(robin), first.toLowerCase().replaceAll('-', ' '))).toBe(200);
    expect(await second(await half(robin), first)).toBe(400);
    // Two who send the same one at the same moment: one gets in.
    const [one, two] = [await half(robin), await half(robin)];
    expect((await Promise.all([second(one, again), second(two, again)])).sort()).toEqual([200, 400]);
    expect((await world.core.db.query<{ left: number }>('SELECT cardinality(recovery_hashes) AS left FROM team_people WHERE user_id = $1', [robin.id])).rows[0]!.left).toBe(8);
    const browser = await signIn(world, robin);
    const notices = (await browser.get('/notices')).body as { title: string; text: string }[];
    expect(notices.filter((notice) => notice.title === 'A recovery code was used to sign in').map((notice) => notice.text.slice(0, 57))).toEqual(['8 of your recovery codes are left. If your phone is gone,', '9 of your recovery codes are left. If your phone is gone,']);
    expect((await admin.browser.get(`/team/log?what=sign-in&who=${robin.id}`)).body.lines.some((line: { text: string }) => line.text === 'Robin Birchwood signed in with a recovery code.')).toBe(true);
    // No code is in a table or in the log, used or not.
    const kept = JSON.stringify(await teamTables(world)) + JSON.stringify(world.log);
    for (const code of robin.codes) {
      expect(kept).not.toContain(code);
      expect(kept).not.toContain(code.replaceAll('-', ''));
    }
    expect(kept).not.toContain(robin.secret);
    expect(kept).not.toContain(Buffer.from(robin.secret).toString('base64'));
  });

  it('gets a new authenticator only from somebody who gives their password and a code of the present one', async () => {
    const browser = await signIn(world, robin);
    const other = await signIn(world, robin);
    expect((await browser.post('/api/team/authenticator', {})).status).toBe(400);
    expect((await browser.post('/api/team/authenticator', { password: OTHER_PASSWORD })).status).toBe(400);
    expect((await browser.post('/api/team/authenticator', { password: 'not the password at all', code: codeOf(world, robin) })).status).toBe(400);
    later(world);
    expect((await browser.post('/api/team/authenticator', { password: OTHER_PASSWORD, code: appCode(robin.secret, world.clock.now, 7) })).status).toBe(400);
    const key = (await browser.post('/team/ai-keys', { label: 'Laptop', ...proof(world, robin) })).body.key as string;
    const program = (): Promise<number> => world.call('GET', '/ai', undefined, { 'x-ai': '1', authorization: `Bearer ${key}` }).then((answer) => answer.status);
    expect(await program()).toBe(200);
    const started = await browser.post('/api/team/authenticator', { password: OTHER_PASSWORD, code: codeOf(world, robin) });
    expect(started.status).toBe(200);
    const secret = started.body.secret as string;
    expect(started.body.address).toContain(`secret=${secret}`);
    expect(decodeURIComponent(started.body.address)).toContain('Sales Suite (Example Office):robin');
    expect(secret).not.toBe(robin.secret);

    // Until its first right code the old one counts, and the new one opens nothing.
    expect(await second(await half(robin), appCode(secret, world.clock.now))).toBe(400);
    expect(await second(await half(robin), codeOf(world, robin))).toBe(200);
    // A phone whose clock is three minutes off is told so; a wrong code is only wrong.
    later(world);
    expect((await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now, 6) })).body.message).toBe('Your phone and this computer differ by about 3 minutes. Set the time on both to automatic, then try a new code.');
    expect((await browser.post('/api/team/authenticator/confirm', { code: '000000' })).body.message).toContain('This code isn\'t right.');
    const before = browser.cookies.get('sales-suite-session');
    later(world);
    const confirming = appCode(secret, world.clock.now);
    const confirmed = await browser.post('/api/team/authenticator/confirm', { code: confirming });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.codes).toHaveLength(10);
    expect(browser.cookies.get('sales-suite-session')).not.toBe(before);
    // Whoever sets up a new one may have lost the old one to somebody: the person's other sessions end, and the keys of their AI programs,
    // and the old authenticator and the old recovery codes are worth nothing.
    expect([(await browser.get('/session')).status, (await other.get('/session')).status]).toEqual([200, 401]);
    expect([confirmed.body.keysEnded, await program()]).toEqual([1, 401]);
    const told = ((await browser.get('/notices')).body as { title: string; text: string }[]).find((notice) => notice.title === 'A new authenticator was set up');
    expect(told?.text).toContain('you were signed out everywhere else. Your key for an AI program ended with it. Make new ones under Settings, AI connection.');
    expect(await second(await half(robin), codeOf(world, robin))).toBe(400);
    expect(await second(await half(robin), robin.codes[5]!)).toBe(400);
    // The code that confirmed it is used up.
    expect(await second(await half(robin), confirming)).toBe(400);
    Object.assign(robin, { secret, codes: confirmed.body.codes });
    expect(await second(await half(robin), codeOf(world, robin))).toBe(200);
    expect((await admin.browser.get(`/team/log?what=person-changed&who=${robin.id}`)).body.lines[0].text).toBe('Robin Birchwood set up a new authenticator. Their key for an AI program ended with it.');
  });

  it('lets somebody who signed in with a recovery code set up a new authenticator with the password alone, for a quarter of an hour', async () => {
    // The phone is gone, and with it every code of the app.
    const lost = await half(robin);
    expect(await second(lost, robin.codes[1]!)).toBe(200);
    // A session that began with a code of the app is asked for one, as always.
    const usual = await signIn(world, robin);
    expect((await usual.post('/api/team/authenticator', { password: OTHER_PASSWORD })).body.message).toContain('type your password and a code from the present one');
    // The password is asked all the same.
    expect((await lost.post('/api/team/authenticator', {})).status).toBe(400);
    expect(await lost.post('/api/team/authenticator', { password: 'not the password at all' })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect((await lost.post('/api/team/authenticator', { password: OTHER_PASSWORD })).status).toBe(200);
    // Started once more after a picture that would not scan, and confirmed.
    later(world, 5 * 60_000);
    const started = await lost.post('/api/team/authenticator', { password: OTHER_PASSWORD });
    expect(started.status).toBe(200);
    const secret = started.body.secret as string;
    later(world);
    const confirmed = await lost.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) });
    expect(confirmed.status).toBe(200);
    Object.assign(robin, { secret, codes: confirmed.body.codes });
    // That was the one time: the session that goes on has an authenticator, and a code of it is asked for the next one.
    expect((await lost.post('/api/team/authenticator', { password: OTHER_PASSWORD })).status).toBe(400);
    expect((await usual.get('/session')).status).toBe(401);

    // After a quarter of an hour the password alone is not enough any more, and the last recovery code says so behind the bell.
    await world.core.db.query('UPDATE team_people SET recovery_hashes = recovery_hashes[1:2] WHERE user_id = $1', [robin.id]);
    const late = await half(robin);
    expect(await second(late, robin.codes[0]!)).toBe(200);
    later(world, 15 * 60_000);
    expect((await late.post('/api/team/authenticator', { password: OTHER_PASSWORD })).status).toBe(400);
    const last = await half(robin);
    expect(await second(last, robin.codes[1]!)).toBe(200);
    const notice = ((await last.get('/notices')).body as { title: string; text: string }[]).find((one) => one.title === 'A recovery code was used to sign in');
    expect(notice?.text).toBe('That was your last recovery code. If your phone is gone, set up a new phone now under Settings, My sign-in: for the next 15 minutes your password is enough for it. If it wasn\'t you who signed in, change your password.');
    expect((await last.post('/api/team/authenticator', { password: OTHER_PASSWORD })).status).toBe(200);
    // Whoever copies the cookies of such a session gets no further than its owner: the password is asked.
    expect((await last.copy().post('/api/team/authenticator', {})).status).toBe(400);
    // Robin has their phone again for the tests that follow: a code of the app starts a new one from their usual session.
    const fresh = await signIn(world, robin);
    const again = await fresh.post('/api/team/authenticator', { password: OTHER_PASSWORD, code: codeOf(world, robin) });
    later(world);
    const done = await fresh.post('/api/team/authenticator/confirm', { code: appCode(again.body.secret as string, world.clock.now) });
    Object.assign(robin, { secret: again.body.secret as string, codes: done.body.codes });
  });

  it('does not confirm a new authenticator that was started more than a quarter of an hour ago', async () => {
    const browser = await signIn(world, robin);
    const { secret } = (await browser.post('/api/team/authenticator', { password: OTHER_PASSWORD, code: codeOf(world, robin) })).body as { secret: string };
    later(world, 15 * 60_000);
    expect(await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) })).toMatchObject({ status: 400, body: { message: 'Setting up the authenticator took too long. Start it again.' } });
    expect(await second(await half(robin), codeOf(world, robin))).toBe(200);
  });

  it('lets nobody who is half in for the set-up touch the authenticator of a person who has one by now', async () => {
    // Two browsers are half in for a new person: one took the invitation, the other signed in with the new password.
    const { id, token } = await addPerson({ ...admin, browser: await signIn(world, admin) }, { loginName: 'pat', firstName: 'Pat', lastName: 'Elm' });
    const [mine, other] = [new Browser(world), new Browser(world)];
    expect((await mine.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    expect((await other.post('/api/team/sign-in', { loginName: 'pat', password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    expect((await other.post('/api/team/authenticator')).status).toBe(200);
    // The person sets up theirs. The other half session ends with it.
    const { secret } = await setUp(world, mine);
    const kept = async (): Promise<string> => world.core.team.unseal((await world.core.db.query<{ otp_secret: string }>('SELECT otp_secret FROM team_people WHERE user_id = $1', [id])).rows[0]!.otp_secret);
    expect(await kept()).toBe(secret);
    expect(await other.step()).toBe('sign-in');
    for (const path of ['/api/team/authenticator', '/api/team/authenticator/confirm']) expect((await other.post(path, { code: '123456' })).status, path).toBe(401);

    // A half session that is still there, as one that began in that same moment would be, starts no authenticator either.
    const left = new Browser(world);
    left.cookies.set('sales-suite-session', await startSession(world.core.db, { userId: id, step: 'set-up', device: 'A browser', address: '127.0.0.1', now: world.clock.now }));
    expect(await left.step()).toBe('set-up');
    expect(await left.post('/api/team/authenticator')).toMatchObject({ status: 401, body: { message: 'Sign in first.' } });
    // And it confirms none: not even one that the person themself has begun, with the right code for it.
    later(world);
    const begun = await mine.post('/api/team/authenticator', { password: THIRD_PASSWORD, code: appCode(secret, world.clock.now) });
    expect(begun.status).toBe(200);
    later(world);
    expect(await left.post('/api/team/authenticator/confirm', { code: appCode(begun.body.secret as string, world.clock.now) })).toMatchObject({ status: 401, body: { message: 'Sign in first.' } });
    expect((await left.get('/session')).status).toBe(401);
    expect(await kept()).toBe(secret);
    // The person's own browser finishes what it began.
    later(world);
    expect((await mine.post('/api/team/authenticator/confirm', { code: appCode(begun.body.secret as string, world.clock.now) })).status).toBe(200);
    expect(await kept()).toBe(begun.body.secret);
  });
});
