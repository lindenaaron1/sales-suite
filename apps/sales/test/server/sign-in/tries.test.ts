import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tidyLog } from '../../../src/server/team/log.js';
import { personById } from '../../../src/server/team/people.js';
import { startSession } from '../../../src/server/team/sessions.js';
import { passwordAgain } from '../../../src/server/team/sign-in.js';
import { SignInFirst, WaitFirst } from '../../../src/server/team/sign-in-errors.js';
import { ownWords, Passwords, TooBusy } from '../../../src/server/team/sign-in-password.js';
import { addressGroup, FOR_A_NAME, isPrivateAddress, isThisComputer, plainAddress, Tries } from '../../../src/server/team/sign-in-tries.js';
import { serverWorld } from '../world.js';
import { addPerson, appCode, Browser, codeOf, count, join, later, OTHER_PASSWORD, PASSWORD, setUp, proof, signIn, teamTables, teamWorld, THIRD_PASSWORD, tokenOf, turnOn, type Member, type TeamWorld } from './world.js';

const WRONG = 'not the password at all';
/** How the answers name a wait. */
const WORDS: Readonly<Record<number, string>> = { 30: '30 seconds', 60: '60 seconds', 120: '2 minutes', 240: '4 minutes', 480: '8 minutes', 960: '16 minutes', 1800: '30 minutes' };
const SIGN_IN = '/api/team/sign-in';
const MINUTE = 60_000;

let world: TeamWorld;
let admin: Member;
let robin: Member;
beforeAll(async () => {
  world = await teamWorld();
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
});
afterAll(() => world.close());

/** One try with a password from a browser that the program has never seen. */
const tryAs = (loginName: string, password: string, browser = new Browser(world)) => browser.post(SIGN_IN, { loginName, password });

describe('wrong passwords', () => {
  it('are free five times, then cost waits that double up to half an hour, whether the name is somebody\'s or not', async () => {
    for (const name of ['robin', 'nobody-here']) {
      for (let i = 0; i < 5; i++) expect((await tryAs(name, WRONG)).status, `${name} ${i}`).toBe(400);
      for (const seconds of [30, 60, 120, 240, 480, 960, 1800, 1800, 1800]) {
        const waiting = await tryAs(name, WRONG);
        // The answer says what there was too much of and when the next try is looked at, the same for a name that nobody has.
        expect([waiting.status, waiting.body, waiting.headers['retry-after']], `${name} ${seconds}`).toEqual([429, { message: `The password was wrong too often. Try again in ${WORDS[seconds]}.`, waitSeconds: seconds }, String(seconds)]);
        // During the wait nothing is checked, the right password neither, and the wait does not grow.
        later(world, 10_000);
        expect((await tryAs(name, name === 'robin' ? OTHER_PASSWORD : WRONG)).body.waitSeconds).toBe(seconds - 10);
        later(world, (seconds - 11) * 1000);
        expect((await tryAs(name, WRONG)).body.waitSeconds).toBe(1);
        later(world, 1000);
        expect((await tryAs(name, WRONG)).status).toBe(400);
      }
    }
  });

  it('never keep the person out at a browser they have signed in with before', async () => {
    // One more wrong try, and every other browser at this address waits half an hour.
    expect((await tryAs('robin', WRONG)).status).toBe(400);
    expect((await tryAs('robin', OTHER_PASSWORD)).body.waitSeconds).toBe(1800);
    expect((await robin.browser.post('/api/team/sign-out')).status).toBe(200);
    expect(robin.browser.cookies.has('sales-suite-device')).toBe(true);
    expect((await tryAs('robin', OTHER_PASSWORD, robin.browser)).body).toEqual({ step: 'second-step' });
    expect((await robin.browser.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });
    // Wrong tries at that browser are counted for it alone.
    const own = robin.browser.copy();
    own.cookies.delete('sales-suite-session');
    for (let i = 0; i < 5; i++) expect((await tryAs('robin', WRONG, own)).status).toBe(400);
    expect((await tryAs('robin', WRONG, own)).body.waitSeconds).toBe(30);
    // The mark of somebody else's browser, or a changed one, is no mark.
    const other = new Browser(world);
    other.cookies.set('sales-suite-device', admin.browser.cookies.get('sales-suite-device')!);
    expect((await tryAs('robin', OTHER_PASSWORD, other)).status).toBe(429);
    const changed = new Browser(world);
    changed.cookies.set('sales-suite-device', robin.browser.cookies.get('sales-suite-device')!.replace(/.$/, (last) => (last === 'A' ? 'B' : 'A')));
    expect((await tryAs('robin', OTHER_PASSWORD, changed)).status).toBe(429);
  });

  it('are forgotten after the wait and a right sign-in, and after a day without a try', async () => {
    later(world, 31 * MINUTE);
    const browser = await signIn(world, robin);
    expect(await browser.step()).toBe('in');
    for (let i = 0; i < 4; i++) expect((await tryAs('robin', WRONG)).status).toBe(400);
    later(world, 25 * 60 * MINUTE);
    for (let i = 0; i < 5; i++) expect((await tryAs('robin', WRONG)).status).toBe(400);
    expect((await tryAs('robin', WRONG)).status).toBe(429);
    later(world, 31 * MINUTE);
    expect((await tryAs('robin', OTHER_PASSWORD)).status).toBe(200);
  });

  it('keep nobody out for longer than half an hour, whatever a clock once said', async () => {
    for (let i = 0; i < 5; i++) await tryAs('robin', WRONG);
    expect((await tryAs('robin', OTHER_PASSWORD)).status).toBe(429);
    // The computer's clock was a year ahead for a moment: the wait it wrote down does not count.
    await world.core.db.query("UPDATE team_tries SET wait_until = $1::timestamptz + interval '1 year'", [world.clock.now.toISOString()]);
    expect((await tryAs('robin', OTHER_PASSWORD)).status).toBe(200);
  });

  it('are counted before the password is looked at, so many at the same moment get no more than five looks', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const hashes = world.core.team.passwords.hashes;
    const answers = await Promise.all(Array.from({ length: 30 }, () => tryAs('robin', WRONG)));
    expect(answers.filter((a) => a.status === 400)).toHaveLength(5);
    expect(answers.filter((a) => a.status === 429 && a.body.waitSeconds >= 1 && a.headers['retry-after'] !== undefined)).toHaveLength(25);
    expect(world.core.team.passwords.hashes - hashes).toBe(5);
    expect(world.core.team.passwords.mostAtOnce).toBeLessThanOrEqual(2);
  });

  it('never close a sign-in for good, however many there were, and after many in a row the person and the admins are told once', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const tries = async (): Promise<number> => (await world.core.db.query<{ wrong_tries: number }>('SELECT wrong_tries FROM team_people WHERE user_id = $1', [robin.id])).rows[0]!.wrong_tries;
    const titles = async (member: Member): Promise<string[]> => ((await (await signIn(world, member)).get('/notices')).body as { title: string }[]).map((notice) => notice.title);
    const lines = async (): Promise<number> => count(world, 'team_log', "who = $1 AND text LIKE 'Many sign-ins with this person''s name were refused: %'", [robin.id]);
    await signIn(world, robin);
    expect(await tries()).toBe(0);
    await tryAs('robin', WRONG);
    await tryAs('robin', WRONG);
    expect(await tries()).toBe(2);
    // Wrong tries at a browser the program knows are not held against the person.
    const own = robin.browser.copy();
    own.cookies.delete('sales-suite-session');
    await tryAs('robin', WRONG, own);
    expect(await tries()).toBe(2);

    // Thousands of wrong tries in a row, and the right password still gets in at a browser that nobody has seen, once no wait runs.
    await world.core.db.query('UPDATE team_people SET wrong_tries = 5000 WHERE user_id = $1', [robin.id]);
    later(world, 2 * 24 * 60 * MINUTE);
    expect((await tryAs('robin', OTHER_PASSWORD)).body).toEqual({ step: 'second-step' });
    await signIn(world, robin, own);
    expect(await tries()).toBe(0);

    // The twentieth in a row: the person and the admins find it behind the bell, and the history has a line. The next ones say nothing new that day.
    const before = [(await titles(robin)).length, (await titles(admin)).length];
    await world.core.db.query('UPDATE team_people SET wrong_tries = 18 WHERE user_id = $1', [robin.id]);
    const elsewhere = new Browser(world, { address: '203.0.113.77' });
    expect((await tryAs('robin', WRONG, elsewhere)).status).toBe(400);
    expect(await lines()).toBe(0);
    expect((await tryAs('robin', WRONG, elsewhere)).status).toBe(400);
    expect((await tryAs('robin', WRONG, elsewhere)).status).toBe(400);
    expect(await tries()).toBe(21);
    expect(await lines()).toBe(1);
    const [mine, theirs] = [await titles(robin), await titles(admin)];
    expect([mine.length - before[0]!, theirs.length - before[1]!]).toEqual([1, 1]);
    expect([mine[0], theirs[0]]).toEqual(['Somebody tries to sign in with your name', 'Somebody tries to sign in as Robin Birchwood']);
    const notice = ((await (await signIn(world, robin)).get('/notices')).body as { title: string; text: string }[])[0]!;
    expect(notice.text).toContain('the last one from the address 203.0.113.77');
    expect(notice.text).not.toContain(WRONG);
    // A day later it is said again.
    later(world, 25 * 60 * MINUTE);
    await world.core.db.query('UPDATE team_people SET wrong_tries = 30 WHERE user_id = $1', [robin.id]);
    expect((await tryAs('robin', WRONG, elsewhere)).status).toBe(400);
    expect(await lines()).toBe(2);
  });
});

describe('a browser that the person has signed in with before', () => {
  const NAME_WAITS = 'Too many sign-ins with this name were refused, here or elsewhere. Try again in 30 seconds. At a browser that you have signed in with before there is no wait.';

  it('is never made to wait by what others do: wrong passwords from many addresses, wrong codes with the right password, an address that is held up', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const home = { address: '198.51.100.40' };
    const own = await signIn(world, robin, new Browser(world, home));
    await own.post('/api/team/sign-out');
    const signInAtOwn = async (): Promise<void> => {
      expect((await tryAs('robin', OTHER_PASSWORD, own)).body).toEqual({ step: 'second-step' });
      expect((await own.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });
      await own.post('/api/team/sign-out');
    };

    // Four addresses use up their five free tries each: together they make the name wait, at every browser that nobody knows.
    for (let address = 1; address <= 4; address++) {
      for (let i = 0; i < 5; i++) expect((await tryAs('robin', WRONG, new Browser(world, { address: `203.0.113.${100 + address}` }))).status, `${address} ${i}`).toBe(400);
    }
    for (const address of ['203.0.113.105', '203.0.113.101', '127.0.0.1']) {
      expect(await tryAs('robin', OTHER_PASSWORD, new Browser(world, { address })), address).toMatchObject({ status: 429, body: { message: NAME_WAITS, waitSeconds: 30 } });
    }
    // A name that nobody has waits in the same words after the same tries.
    for (let address = 1; address <= 4; address++) for (let i = 0; i < 5; i++) await tryAs('nobody-there', WRONG, new Browser(world, { address: `203.0.113.${100 + address}` }));
    expect((await tryAs('nobody-there', WRONG, new Browser(world, { address: '203.0.113.105' }))).body).toEqual({ message: NAME_WAITS, waitSeconds: 30 });
    await signInAtOwn();

    // One address alone never gets that far, however long it goes on: an address that has not tried is let in the moment after its last try.
    later(world, 2 * 24 * 60 * MINUTE);
    const one = { address: '203.0.113.110' };
    for (let i = 0; i < 25; i++) {
      later(world, 31 * MINUTE);
      expect((await tryAs('robin', WRONG, new Browser(world, one))).status, `${i}`).toBe(400);
    }
    expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, { address: '203.0.113.111' }))).body).toEqual({ step: 'second-step' });

    // Somebody elsewhere has the password and guesses codes: the half sessions of browsers that nobody knows wait, the person's own does not.
    later(world, 2 * 24 * 60 * MINUTE);
    const thief = new Browser(world, { address: '203.0.113.120' });
    expect((await tryAs('robin', OTHER_PASSWORD, thief)).body).toEqual({ step: 'second-step' });
    for (let i = 0; i < 5; i++) expect((await thief.post('/api/team/second-step', { code: '000000' })).status).toBe(400);
    const other = new Browser(world, { address: '203.0.113.121' });
    expect((await tryAs('robin', OTHER_PASSWORD, other)).body).toEqual({ step: 'second-step' });
    expect(await other.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) })).toMatchObject({ status: 429, body: { message: 'Too many codes were not right. Try again in 30 seconds.', waitSeconds: 30 } });
    await signInAtOwn();
    // And the other way round: wrong codes at the person's own browser make nobody wait elsewhere.
    later(world, 2 * 24 * 60 * MINUTE);
    expect((await tryAs('robin', OTHER_PASSWORD, own)).body).toEqual({ step: 'second-step' });
    for (let i = 0; i < 5; i++) expect((await own.post('/api/team/second-step', { code: '000000' })).status).toBe(400);
    expect((await tryAs('robin', OTHER_PASSWORD, own)).body).toEqual({ step: 'second-step' });
    expect((await own.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) })).status).toBe(429);
    expect((await tryAs('robin', OTHER_PASSWORD, other)).body).toEqual({ step: 'second-step' });
    expect((await other.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });

    // The address of the person's own browser is held up by fifty made-up names: their own browser does not count for an address.
    later(world, 2 * 24 * 60 * MINUTE);
    for (let i = 0; i < 50; i++) await tryAs(`made-up-${i}`, WRONG, new Browser(world, home));
    expect(await tryAs('robin', OTHER_PASSWORD, new Browser(world, home))).toMatchObject({ status: 429, body: { message: 'Too many sign-ins from this network were refused. Try again in 30 seconds.' } });
    await signInAtOwn();
    // Nor is anything counted for the address there: sixty sign-ins at the own browser, wrong ones among them, leave it as it was.
    later(world, 2 * 60 * MINUTE);
    const rows = await count(world, 'team_tries');
    for (let i = 0; i < 3; i++) await tryAs('robin', WRONG, own);
    expect(await count(world, 'team_tries')).toBe(rows + 1);
    await signInAtOwn();
    expect(await count(world, 'team_tries')).toBe(rows);
  });
});

describe('one name from many networks at once', () => {
  it('has a limit for all of them together, also when every network has used up its free tries; a known browser is free of it, and no wait is longer than half an hour', async () => {
    const many = await teamWorld();
    try {
      const boss = await turnOn(many);
      const kim = await join(many, boss, { loginName: 'kim' });
      await kim.browser.post('/api/team/sign-out');
      const networks = Array.from({ length: 40 }, (_, i) => ({ address: `2001:db8:40:${(i + 1).toString(16)}::9` }));
      const { tries } = many.core.team;
      // Every network has used up its five free tries for the name: what a few rounds of tries sent at the same moment leave behind.
      for (const { address } of networks) {
        for (let i = 0; i < FOR_A_NAME.free; i++) await tries.count(many.core.db, { kind: 'name-at', name: 'kim', address: addressGroup(address)! }, FOR_A_NAME, many.clock.now);
      }
      const lookedAt: number[] = [];
      for (let round = 0; round < 12; round++) {
        later(many, 31 * MINUTE);
        const answers = await Promise.all(networks.map((from) => new Browser(many, from).post(SIGN_IN, { loginName: 'kim', password: WRONG })));
        for (const answer of answers) {
          expect([400, 429], `round ${round}`).toContain(answer.status);
          if (answer.status === 429) expect(answer.body.waitSeconds).toBeLessThanOrEqual(1800);
        }
        lookedAt.push(answers.filter((answer) => answer.status === 400).length);
        // In the middle of it the person signs in where they have signed in before, and that takes nothing off the counts of the others.
        await signIn(many, kim, kim.browser);
        await kim.browser.post('/api/team/sign-out');
      }
      // A password is looked at for a wrong try and for nothing else: five free ones for all these networks together, then one in half an hour.
      expect(lookedAt).toEqual([FOR_A_NAME.free, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
      // Whoever has not tried from their address is not held up by that wait: they have their own free tries, and the count from everywhere.
      expect((await new Browser(many, { address: '203.0.113.9' }).post(SIGN_IN, { loginName: 'kim', password: WRONG })).status).toBe(400);
      later(many, 31 * MINUTE);
      // Half an hour after the last try the right password gets in from one of those networks, and the counts for the name start anew.
      expect((await new Browser(many, networks[0]).post(SIGN_IN, { loginName: 'kim', password: kim.password })).body).toEqual({ step: 'second-step' });
      expect(await count(many, 'team_tries', 'key = ANY($1::text[])', [[tries.keyOf({ kind: 'name', name: 'kim' }), tries.keyOf({ kind: 'name-late', name: 'kim' })]])).toBe(0);
    } finally {
      await many.close();
    }
  }, 120_000);
});

describe('wrong codes at the second step', () => {
  it('end the half session after five, make the next sign-in wait, and tell the person once', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const began = world.clock.now.getTime();
    const browser = new Browser(world);
    await tryAs('robin', OTHER_PASSWORD, browser);
    for (let i = 0; i < 4; i++) {
      expect(await browser.post('/api/team/second-step', { code: '000000' })).toMatchObject({ status: 400, body: { message: expect.stringContaining('This code isn\'t right.') } });
      expect(await browser.step()).toBe('second-step');
    }
    expect((await browser.post('/api/team/second-step', { code: 'ABCDEF-ABCDEF-ABCDEF-ABCDEF' })).status).toBe(400);
    expect(await browser.step()).toBe('sign-in');
    expect((await browser.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) })).status).toBe(401);

    // The password still opens a half session, and the wait holds there too: a right code is not looked at, and the half session ends.
    await tryAs('robin', OTHER_PASSWORD, browser);
    const waiting = await browser.post('/api/team/second-step', { code: appCode(robin.secret, world.clock.now) });
    expect([waiting.status, waiting.headers['retry-after']]).toEqual([429, String(waiting.body.waitSeconds)]);
    expect(await browser.step()).toBe('sign-in');
    later(world, MINUTE);
    await tryAs('robin', OTHER_PASSWORD, browser);
    expect((await browser.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });

    const notices = ((await browser.get('/notices')).body as { title: string; at: string }[]).filter((notice) => Date.parse(notice.at) >= began);
    const titles = notices.map((notice) => notice.title);
    expect(titles.filter((title) => title === 'A sign-in with your password was stopped')).toHaveLength(1);
    await signIn(world, admin, admin.browser);
    const refused = (await admin.browser.get(`/team/log?what=sign-in-refused&who=${robin.id}`)).body.lines as { text: string }[];
    expect(refused.some((line) => line.text === 'The password was right, the code was not.')).toBe(true);
  });

  it('are counted when an authenticator is set up too', async () => {
    // The clock was moved by days: the admin's own session is long over.
    await signIn(world, admin, admin.browser);
    const { token } = await addPerson(admin, { loginName: 'casey', lastName: 'Coldwater' });
    const browser = new Browser(world);
    expect((await browser.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    expect((await browser.post('/api/team/authenticator')).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await browser.post('/api/team/authenticator/confirm', { code: '000000' })).status).toBe(400);
    expect(await browser.step()).toBe('set-up');
    expect((await browser.post('/api/team/authenticator/confirm', { code: '000000' })).status).toBe(400);
    expect(await browser.step()).toBe('sign-in');
    // The password they chose leads back to the set-up, after the wait.
    later(world, MINUTE);
    expect((await tryAs('casey', THIRD_PASSWORD, browser)).body).toEqual({ step: 'set-up' });
  });
});

describe('the present password, asked again from somebody who is signed in', () => {
  it('ends nothing while a wait runs: the right password a moment too early is told to wait, and the person stays in', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const person = (await personById(world.core.db, robin.id))!;
    await signIn(world, robin);
    for (let i = 0; i < 4; i++) await expect(passwordAgain(world.core, person, WRONG)).rejects.toThrow('The password isn\'t right.');
    await expect(passwordAgain(world.core, person, WRONG)).rejects.toBeInstanceOf(SignInFirst);
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(0);
    // A session that began in that moment, and the right password: nothing is looked at, and nothing ends.
    await startSession(world.core.db, { userId: robin.id, step: 'in', device: 'A browser', address: '127.0.0.1', now: world.clock.now });
    const hashes = world.core.team.passwords.hashes;
    const waiting = await passwordAgain(world.core, person, OTHER_PASSWORD).catch((error: unknown) => error);
    expect(waiting).toBeInstanceOf(WaitFirst);
    expect([(waiting as WaitFirst).waitSeconds, (waiting as WaitFirst).message]).toEqual([30, 'The present password was wrong too often. Try again in 30 seconds.']);
    expect(world.core.team.passwords.hashes).toBe(hashes);
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(1);
    later(world, 31_000);
    await expect(passwordAgain(world.core, person, OTHER_PASSWORD)).resolves.toBeUndefined();
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(1);
  });

  it('can\'t be guessed in an open session: after five wrong ones the person is out everywhere', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const [one, two] = [await signIn(world, robin), await signIn(world, robin)];
    for (let i = 0; i < 4; i++) expect(await one.send('PUT', '/api/team/password', { old: WRONG, next: THIRD_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    // A new password that can't be chosen is no try at the old one.
    expect((await one.send('PUT', '/api/team/password', { old: WRONG, next: 'short' })).status).toBe(400);
    expect(await one.step()).toBe('in');
    expect((await one.send('PUT', '/api/team/password', { old: WRONG, next: THIRD_PASSWORD })).status).toBe(401);
    expect([await one.step(), await two.step()]).toEqual(['sign-in', 'sign-in']);
    expect(await count(world, 'team_sessions', 'user_id = $1', [robin.id])).toBe(0);
    // The password is as it was, and whoever signs in again is asked it anew without a wait.
    const again = await signIn(world, robin);
    expect(await again.send('PUT', '/api/team/password', { old: WRONG, next: THIRD_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect(await again.step()).toBe('in');
  });
});

describe('tries from one address', () => {
  it('are limited whatever names they use, and a right sign-in is not held against the address', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    const there = { address: '203.0.113.9' };
    for (let i = 0; i < 50; i++) expect((await tryAs(`made-up-${i}`, WRONG, new Browser(world, there))).status).toBe(400);
    const waiting = await tryAs('made-up-50', WRONG, new Browser(world, there));
    expect([waiting.status, waiting.body.waitSeconds]).toEqual([429, 30]);
    expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, there))).status).toBe(429);
    // Elsewhere nobody notices, and this computer itself is never made to wait as an address.
    expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, { address: '203.0.113.10' }))).status).toBe(200);
    expect((await tryAs('robin', OTHER_PASSWORD)).status).toBe(200);
    // One computer has many IPv6 addresses: they count as one.
    for (let i = 0; i < 50; i++) await tryAs(`made-up-${i}`, WRONG, new Browser(world, { address: `2001:db8:1:2::${(i + 1).toString(16)}` }));
    expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, { address: '2001:db8:1:2:aaaa:bbbb:cccc:dddd' }))).status).toBe(429);
    expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, { address: '2001:db8:1:3::1' }))).status).toBe(200);

    later(world, 61 * MINUTE);
    const office = { address: '198.51.100.7' };
    for (let i = 0; i < 60; i++) expect((await tryAs('robin', OTHER_PASSWORD, new Browser(world, office))).status, String(i)).toBe(200);
    // The table of the counts keeps no address that could be read.
    expect((await teamTables(world))['team_tries']).not.toContain('203.0.113');
  });

  it('are limited for invitations and keys too', async () => {
    later(world, 61 * MINUTE);
    await signIn(world, admin, admin.browser);
    const there = new Browser(world, { address: '203.0.113.20' });
    for (let i = 0; i < 20; i++) expect((await there.post('/api/team/invitation/look', { token: `${'x'.repeat(42)}${i % 10}` })).status).toBe(404);
    expect(await there.post('/api/team/invitation/look', { token: 'x'.repeat(43) })).toMatchObject({ status: 429, body: { waitSeconds: 30 } });
    expect((await there.post('/api/team/invitation', { token: 'x'.repeat(43), password: THIRD_PASSWORD })).status).toBe(429);
    expect((await there.post('/api/team/invitation/look', { token: 'x'.repeat(43) })).body.message).toBe('Too many invitations or codes from this network were not right. Try again in 30 seconds.');
    // A good invitation is never made to wait, at that address neither: nobody can stand between an invitation and its person.
    const { token } = await addPerson(admin, { loginName: 'ellis', lastName: 'Elmhurst' });
    expect((await there.post('/api/team/invitation/look', { token })).status).toBe(200);
    expect((await new Browser(world, { address: '203.0.113.21' }).post('/api/team/invitation/look', { token })).status).toBe(200);
    // Looking at a good one costs nothing.
    const other = new Browser(world, { address: '203.0.113.22' });
    for (let i = 0; i < 30; i++) expect((await other.post('/api/team/invitation/look', { token })).status).toBe(200);
    expect((await there.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
  });

  it('lets the invitation after a reset work whatever was counted before, and counts its password for that invitation alone', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    await signIn(world, admin, admin.browser);
    const casey = await join(world, admin, { loginName: 'carey', lastName: 'Cedarholm' }, THIRD_PASSWORD, { address: '198.51.100.60' });
    // The person fumbled at their own browser, and strangers guessed at their name: waits everywhere.
    await casey.browser.post('/api/team/sign-out');
    for (let i = 0; i < 6; i++) await tryAs('carey', WRONG, casey.browser);
    for (let address = 1; address <= 5; address++) for (let i = 0; i < 5; i++) await tryAs('carey', WRONG, new Browser(world, { address: `203.0.113.${130 + address}` }));
    expect((await tryAs('carey', THIRD_PASSWORD, casey.browser)).status).toBe(429);
    expect((await tryAs('carey', THIRD_PASSWORD, new Browser(world, { address: '198.51.100.61' }))).status).toBe(429);

    // The authenticator is reset. Somebody else got hold of the invitation's text and guesses the password with it: five tries, then that invitation waits.
    const reset = await admin.browser.post('/team/people/' + casey.id + '/reset', { what: 'authenticator', ...proof(world, admin) });
    expect(reset.status).toBe(200);
    const token = tokenOf(reset.body.text);
    const guesser = new Browser(world, { address: '203.0.113.140' });
    for (let i = 0; i < 5; i++) expect(await guesser.post('/api/team/invitation', { token, password: WRONG })).toMatchObject({ status: 400, body: { message: 'The password isn\'t right.' } });
    expect(await guesser.post('/api/team/invitation', { token, password: WRONG })).toMatchObject({ status: 429, body: { message: 'The password was wrong too often for this invitation. Try again in 30 seconds.' } });
    // Nothing of that was counted for the name: after the reset's own wait the person takes it at once, sets up the app, and is in.
    later(world, 31_000);
    expect((await casey.browser.post('/api/team/invitation', { token, password: THIRD_PASSWORD })).body).toEqual({ step: 'set-up' });
    const { secret } = await setUp(world, casey.browser);
    expect(await casey.browser.step()).toBe('in');
    // And every wait of theirs is over: at their own browser and at one that nobody knows.
    await casey.browser.post('/api/team/sign-out');
    expect((await tryAs('carey', THIRD_PASSWORD, casey.browser)).body).toEqual({ step: 'second-step' });
    expect((await casey.browser.post('/api/team/second-step', { code: codeOf(world, { secret }) })).body).toEqual({ step: 'in' });
    expect((await tryAs('carey', THIRD_PASSWORD, new Browser(world, { address: '198.51.100.61' }))).body).toEqual({ step: 'second-step' });
  });
});

describe('the history of refused sign-ins', () => {
  const unknown = (): Promise<number> => count(world, 'team_log', "text = 'Somebody tried to sign in with a name that isn''t known.' AND at >= $1::timestamptz", [new Date(world.clock.now.getTime() - 5 * MINUTE).toISOString()]);

  it('takes the first fifty lines an hour from one address, and says so once when very many come from everywhere', async () => {
    later(world, 2 * 24 * 60 * MINUTE);
    for (let i = 0; i < 60; i++) expect((await tryAs(`written-${i}`, WRONG)).status).toBe(400);
    expect(await unknown()).toBe(50);
    // From everywhere together: the thousandth line of an hour is followed by one that says what is left out, and then by none.
    later(world, 2 * 24 * 60 * MINUTE);
    const all = world.core.team.tries.keyOf({ kind: 'lines', address: '*' });
    await world.core.db.query('INSERT INTO team_tries (key, count, last_at) VALUES ($1, 998, $2::timestamptz) ON CONFLICT (key) DO UPDATE SET count = 998, last_at = excluded.last_at, wait_until = NULL', [all, world.clock.now.toISOString()]);
    for (let i = 0; i < 5; i++) await tryAs(`many-${i}`, WRONG, new Browser(world, { address: `203.0.113.${150 + i}` }));
    expect(await unknown()).toBe(2);
    expect(await count(world, 'team_log', "text = 'So many sign-ins were refused in this hour that most of the next ones are not listed here.'")).toBe(1);
  });

  it('keeps those lines for half a year, and every other line for good', async () => {
    const days = (n: number): string => new Date(world.clock.now.getTime() - n * 24 * 60 * MINUTE).toISOString();
    await world.core.db.query(
      "INSERT INTO team_log (at, who, what, text) VALUES ($1::timestamptz, NULL, 'sign-in-refused', 'old refused'), ($2::timestamptz, NULL, 'sign-in-refused', 'newer refused'), ($3::timestamptz, NULL, 'sign-in', 'old sign-in')", [days(181), days(179), days(900)]);
    await tidyLog(world.core.db, world.clock.now);
    const left = (await world.core.db.query<{ text: string }>("SELECT text FROM team_log WHERE text IN ('old refused', 'newer refused', 'old sign-in') ORDER BY text")).rows.map((row) => row.text);
    expect(left).toEqual(['newer refused', 'old sign-in']);
  });
});

describe('the counts themselves', () => {
  it('let through exactly the free tries of many that come at once, and keep nothing that was typed', async () => {
    const quiet = await serverWorld();
    try {
      const tries = new Tries(Buffer.alloc(32, 3));
      const now = new Date('2026-12-21T17:00:00Z');
      const counted = { kind: 'name', name: 'somebody typed a password here' } as const;
      const verdicts = await Promise.all(Array.from({ length: 40 }, () => tries.count(quiet.core.db, counted, FOR_A_NAME, now)));
      expect(verdicts.filter((v) => v.allowed)).toHaveLength(5);
      expect(verdicts.filter((v) => !v.allowed && v.waitSeconds === 30)).toHaveLength(35);
      const { rows } = await quiet.core.db.query<{ key: string; count: number }>('SELECT key, count FROM team_tries');
      expect(rows).toEqual([{ key: expect.stringMatching(/^[0-9a-f]{64}$/), count: 5 }]);
      // Another key of the encrypted fields gives another row for the same name.
      expect(new Tries(Buffer.alloc(32, 4)).keyOf(counted)).not.toBe(rows[0]!.key);
      expect(await tries.waitOf(quiet.core.db, [counted], now)).toBe(30);
      await tries.giveBack(quiet.core.db, counted);
      expect(await tries.waitOf(quiet.core.db, [counted], now)).toBe(0);
      await tries.forget(quiet.core.db, [counted]);
      expect((await quiet.core.db.query('SELECT 1 FROM team_tries')).rows).toEqual([]);

      // Old rows go, and the table has a limit.
      await tries.count(quiet.core.db, { kind: 'name', name: 'old' }, FOR_A_NAME, new Date(now.getTime() - 3 * 24 * 60 * MINUTE));
      await tries.count(quiet.core.db, { kind: 'name', name: 'new' }, FOR_A_NAME, now);
      await tries.tidy(quiet.core.db, now);
      expect((await quiet.core.db.query('SELECT 1 FROM team_tries')).rows).toHaveLength(1);

      // A wait that still runs is never taken away to make room: ten thousand newer rows push out the oldest that waits for nothing.
      const [waits, rests] = [{ kind: 'name', name: 'waits' }, { kind: 'name', name: 'rests' }] as const;
      const earlier = new Date(now.getTime() - 20 * MINUTE);
      for (const counted of [waits, rests]) await tries.count(quiet.core.db, counted, FOR_A_NAME, earlier);
      await quiet.core.db.query("UPDATE team_tries SET wait_until = $2::timestamptz + interval '10 minutes' WHERE key = $1", [tries.keyOf(waits), now.toISOString()]);
      expect(await tries.waitOf(quiet.core.db, [waits], now)).toBeGreaterThan(0);
      await quiet.core.db.query("INSERT INTO team_tries (key, count, last_at) SELECT 'filler-' || n, 1, $1::timestamptz FROM generate_series(1, 10000) AS n", [now.toISOString()]);
      await tries.tidy(quiet.core.db, now);
      const kept = (await quiet.core.db.query<{ key: string }>('SELECT key FROM team_tries WHERE key = ANY($1::text[])', [[tries.keyOf(waits), tries.keyOf(rests)]])).rows.map((row) => row.key);
      expect(kept).toEqual([tries.keyOf(waits)]);
      // Ten thousand that wait for nothing, and the one that waits.
      expect((await quiet.core.db.query<{ n: number }>('SELECT count(*)::int AS n FROM team_tries')).rows[0]!.n).toBe(10_001);

      // Once in a while, for one of many who ask at the same moment.
      const told = { kind: 'told', userId: '005000000000001AAA', what: 'something' } as const;
      expect((await Promise.all(Array.from({ length: 8 }, () => tries.once(quiet.core.db, told, 3600, now)))).filter(Boolean)).toHaveLength(1);
      expect(await tries.once(quiet.core.db, told, 3600, new Date(now.getTime() + 3599_000))).toBe(false);
      expect(await tries.once(quiet.core.db, told, 3600, new Date(now.getTime() + 3600_000))).toBe(true);
      // What belongs to a person goes with a reset of that person, whatever browser it was counted at.
      await tries.count(quiet.core.db, { kind: 'codes', userId: '005000000000001AAA', device: 'some-browser' }, FOR_A_NAME, now);
      await tries.forgetPerson(quiet.core.db, '005000000000001AAA');
      expect((await quiet.core.db.query('SELECT 1 FROM team_tries WHERE user_id IS NOT NULL')).rows).toEqual([]);
    } finally {
      await quiet.close();
    }
  });

  it('know this computer, an inner network, and the group of an address', () => {
    expect(['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.8.9.10'].map(isThisComputer)).toEqual([true, true, true, true]);
    expect(['10.0.0.1', '', undefined, '203.0.113.1', '::ffff:10.0.0.1', '1127.0.0.1'].map(isThisComputer)).toEqual([false, false, false, false, false, false]);
    expect(['10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', '::ffff:192.168.1.1', 'fd00::1', 'fe80::1', '127.0.0.1'].map(isPrivateAddress)).toEqual(Array(9).fill(true));
    expect(['172.15.0.1', '172.32.0.1', '192.169.1.1', '11.0.0.1', '203.0.113.1', '2001:db8::1', '', 'unknown'].map(isPrivateAddress)).toEqual(Array(8).fill(false));
    expect(plainAddress('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect([addressGroup('127.0.0.1'), addressGroup(''), addressGroup('203.0.113.5'), addressGroup('::ffff:203.0.113.5'), addressGroup('not an address')]).toEqual([null, null, '203.0.113.5', '203.0.113.5', 'unknown']);
    expect(addressGroup('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(addressGroup('2001:0db8:0001:0002::9')).toBe('2001:db8:1:2::/64');
    expect(addressGroup('2001:db8::9')).toBe('2001:db8:0:0::/64');
  });
});

describe('the hashes of passwords', () => {
  it('are scrypt with a salt of their own, check in the same time for nobody, and are renewed when the cost changes', async () => {
    const passwords = new Passwords({ cost: 10 });
    const hash = await passwords.hash(PASSWORD);
    expect(hash).toMatch(/^\$scrypt\$ln=10,r=8,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(await passwords.hash(PASSWORD)).not.toBe(hash);
    expect(await passwords.check(PASSWORD, hash)).toEqual({ right: true, renew: false });
    expect(await passwords.check(`${PASSWORD} `, hash)).toEqual({ right: false, renew: false });
    expect(await passwords.check('', hash)).toEqual({ right: false, renew: false });
    // The same letter written as one character or as two is the same password.
    const composed = await passwords.hash('caf\u00e9 harbor violin sixty');
    expect((await passwords.check('cafe\u0301 harbor violin sixty', composed)).right).toBe(true);
    const before = passwords.hashes;
    for (const stored of [null, '', 'plain text', '$scrypt$ln=99,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '$2b$10$somethingelse']) {
      expect(await passwords.check(PASSWORD, stored), String(stored)).toEqual({ right: false, renew: false });
    }
    expect(passwords.hashes - before).toBe(5);
    expect(await new Passwords({ cost: 11 }).check(PASSWORD, hash)).toEqual({ right: true, renew: true });
    expect(new Passwords().cost).toBe(17);
  });

  it('judge a password by its length and by how easy it is to guess, with the person\'s own words', async () => {
    const passwords = new Passwords({ cost: 10 });
    const own = ['dana', 'ashdown', 'example office'];
    expect(await passwords.problemWith('elevenchars', own)).toBe('A password needs at least 12 characters.');
    expect(await passwords.problemWith('\u{1F600}'.repeat(11), own)).toBe('A password needs at least 12 characters.');
    expect(await passwords.problemWith('x'.repeat(257), own)).toBe('A password can have at most 256 characters.');
    for (const easy of ['password1234', 'qwertyuiopasdf', '123456789012', 'aaaaaaaaaaaaaaaa', 'danaashdown2026', 'Example Office 1']) expect(await passwords.problemWith(easy, own), easy).toMatch(/too easy to guess/);
    // A name, a season, a month or a city with the year and a sign, and the company or the program with them.
    const words = ownWords('dana', 'Dana Ashdown', 'dana@example.com', 'Example Office');
    for (const easy of ['Ashdown2026!!', 'Summer2026!!', 'December2026!', 'Chicago2026!!', 'Welcome2026!!', 'Changeme2026!', 'Letmein2026!!', 'ExampleOffice2026!', 'example.com2026', 'SalesSuite2026!', 'monday tuesday', '1984-12-24-1984']) expect(await passwords.problemWith(easy, words), easy).toMatch(/too easy to guess/);
    for (const fine of [PASSWORD, OTHER_PASSWORD, THIRD_PASSWORD, 'my dog likes cheese', 'rainy window coffee']) expect(await passwords.problemWith(fine, words), fine).toBeNull();
    for (const fine of [PASSWORD, OTHER_PASSWORD, 'Tr0ub4dor&3 horse staple', `${'correct horse battery staple '.repeat(8)}`.slice(0, 256)]) expect(await passwords.problemWith(fine, own), fine).toBeNull();
    // The own name and the team's with one word between them, and a sentence that everybody knows: long, and guessed first.
    for (const easy of ['dana loves example', 'Dana likes Ashdown', 'example office dana ashdown', 'thequickbrownfox', 'the quick brown fox', 'TheQuickBrownFox1!', 'dana.ashdown.example.2026']) expect(await passwords.problemWith(easy, words), easy).toMatch(/too easy to guess/);
    // The own name beside words that nobody guesses stays a good password.
    for (const fine of ['dana plum harbor violin sixty', 'Dana-Lantern-Harbor-57-quiet', 'Lantern-admin-Harbor-57-quiet', 'become compact comet falcon']) expect(await passwords.problemWith(fine, words), fine).toBeNull();
  });

  it('are worked out a few at a time, and whoever would wait too long is sent away', async () => {
    const passwords = new Passwords({ cost: 14, atOnce: 1, waiting: 2 });
    const all = await Promise.allSettled(Array.from({ length: 6 }, () => passwords.hash(PASSWORD)));
    expect(all.filter((one) => one.status === 'fulfilled')).toHaveLength(3);
    const refused = all.filter((one): one is PromiseRejectedResult => one.status === 'rejected');
    expect(refused).toHaveLength(3);
    for (const { reason } of refused) expect(reason).toBeInstanceOf(TooBusy);
    expect(passwords.mostAtOnce).toBe(1);
    expect((await passwords.check(PASSWORD, (all[0] as PromiseFulfilledResult<string>).value)).right).toBe(true);
  });

  it('serve whoever the program knows before strangers, who can\'t fill that line', async () => {
    const passwords = new Passwords({ cost: 13, atOnce: 1, waiting: 2 });
    const hash = await passwords.hash(PASSWORD);
    const order: string[] = [];
    const strangers = Array.from({ length: 5 }, (_, i) => passwords.check(WRONG, hash).then(() => order.push(`stranger ${i}`), (error: unknown) => order.push(error instanceof TooBusy ? 'sent away' : 'failed')));
    const known = passwords.check(PASSWORD, hash, true);
    void known.then(() => order.push('known'));
    await Promise.all([...strangers, known]);
    // One stranger is at work, two wait, two are sent away. The one the program knows was last to ask, and is served next.
    expect(await known).toEqual({ right: true, renew: false });
    expect(order).toEqual(['sent away', 'sent away', 'stranger 0', 'known', 'stranger 1', 'stranger 2']);
  });

  it('answer 503 with a time to try again when too many people sign in at once', async () => {
    const busy = await teamWorld({ core: { passwords: { cost: 15, atOnce: 1, waiting: 0 } } });
    try {
      await turnOn(busy);
      const answers = await Promise.all(Array.from({ length: 4 }, (_, i) => new Browser(busy).post(SIGN_IN, { loginName: `somebody-${i}`, password: WRONG })));
      const sent = answers.filter((a) => a.status === 503);
      expect(sent.length).toBeGreaterThanOrEqual(1);
      expect(answers.filter((a) => a.status === 400).length).toBeGreaterThanOrEqual(1);
      for (const answer of sent) expect([answer.body, answer.headers['retry-after']]).toEqual([{ message: 'Too many people sign in at this moment. Try again in a few seconds.' }, '5']);
    } finally {
      await busy.close();
    }
  });

  it('let a browser of before sign in while strangers fill their line, and count no try for an answer that looked at no password', async () => {
    const busy = await teamWorld({ core: { passwords: { cost: 17, atOnce: 1, waiting: 1 } } });
    try {
      const dana = await turnOn(busy);
      expect((await dana.browser.post('/api/team/sign-out', {})).status).toBe(200);
      // Strangers with made-up names: one hash is being worked out, one waits, and whoever comes then is sent away. `full`: from now on.
      let round = 0;
      const flood = (): { readonly full: Promise<void>; readonly over: Promise<unknown> } => {
        round += 1;
        const sent = Array.from({ length: 4 }, (_, i) => new Browser(busy).post(SIGN_IN, { loginName: `somebody-${round}-${i}`, password: WRONG }));
        return { full: new Promise((full) => { for (const one of sent) void one.then((answer) => { if (answer.status === 503) full(); }); }), over: Promise.all(sent) };
      };
      // The browser the admin has signed in with before does not stand in their line.
      let strangers = flood();
      await strangers.full;
      expect(await dana.browser.post(SIGN_IN, { loginName: 'dana', password: PASSWORD })).toMatchObject({ status: 200, body: { step: 'second-step' } });
      await strangers.over;
      // At a new browser the right password is sent away with the strangers, six times in a row. No password was looked at, so none
      // of these is a try, and the next one is looked at without a wait.
      const fresh = new Browser(busy);
      for (let i = 0; i < 6; i += 1) {
        strangers = flood();
        await strangers.full;
        expect((await fresh.post(SIGN_IN, { loginName: 'dana', password: PASSWORD })).status, String(i)).toBe(503);
        await strangers.over;
      }
      expect(await fresh.post(SIGN_IN, { loginName: 'dana', password: PASSWORD })).toMatchObject({ status: 200, body: { step: 'second-step' } });
    } finally {
      await busy.close();
    }
  });
});
