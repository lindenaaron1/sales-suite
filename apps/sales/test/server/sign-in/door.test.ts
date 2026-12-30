import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allRoutes } from '../../../src/server/routes/index.js';
import { addPerson, appCode, Browser, codeOf, count, join, later, OTHER_PASSWORD, PASSWORD, proof, signIn, teamTables, teamWorld, THIRD_PASSWORD, turnOn, type Member, type TeamWorld } from './world.js';

const SESSION = 'sales-suite-session';
const DEVICE = 'sales-suite-device';

let world: TeamWorld;
let admin: Member;
let robin: Member;
/** Each kind of visitor who is not in. */
let stranger: Browser, half: Browser, settingUp: Browser, gone: Browser;
let goneId: string;

beforeAll(async () => {
  world = await teamWorld({ leads: 2 });
  admin = await turnOn(world);
  robin = await join(world, admin, { loginName: 'robin' });
  stranger = new Browser(world);
  half = new Browser(world);
  await half.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
  const invited = await addPerson(admin, { loginName: 'casey', lastName: 'Coldwater' });
  settingUp = new Browser(world);
  await settingUp.post('/api/team/invitation', { token: invited.token, password: THIRD_PASSWORD });
  // Somebody who was signed in with both steps and is switched off.
  const devon = await join(world, admin, { loginName: 'devon', lastName: 'Dunmore' });
  gone = devon.browser;
  goneId = devon.id;
  await admin.browser.post(`/team/people/${devon.id}/off`, { giveTo: null });
});
afterAll(() => world.close());

describe('who is not signed in with both steps', () => {
  it('is told so by the state, and by nothing else', async () => {
    expect((await stranger.get('/api/team/state')).body).toEqual({ mode: 'office', step: 'sign-in', team: 'Example Office' });
    expect(await half.step()).toBe('second-step');
    expect(await settingUp.step()).toBe('set-up');
    expect(await gone.step()).toBe('sign-in');
    expect(await admin.browser.step()).toBe('in');
  });

  it('gets "sign in first" from every other route of the program, whatever it sends, and changes nothing', async () => {
    const routes = allRoutes(world.core, null);
    expect(routes.length).toBeGreaterThan(150);
    const before = { tables: await teamTables(world), leads: await count(world, 'o_lead') };
    for (const [who, browser] of [['a stranger', stranger], ['half signed in', half], ['setting up', settingUp], ['switched off', gone]] as const) {
      for (const { method, path } of routes) {
        const answer = await browser.send(method, path.replace(/:[A-Za-z]+/g, 'x').replace('*', 'x'), method === 'GET' || method === 'DELETE' ? undefined : { values: { LastName: 'Made up' }, object: 'Lead', key: 'k', value: 1 });
        expect([answer.status, answer.body], `${who}: ${method} ${path}`).toEqual([401, { message: 'Sign in first.' }]);
      }
      expect((await browser.get('/api/this-computer')).status, who).toBe(401);
    }
    expect({ tables: await teamTables(world), leads: await count(world, 'o_lead') }).toEqual(before);
    // The steps are as they were: asking about the program moved nobody on, and ended nobody's half session.
    expect([await half.step(), await settingUp.step()]).toEqual(['second-step', 'set-up']);
  });

  it('finds the same closed door behind an address that is written another way', async () => {
    // What the server reads as the route is closed like the route; what it reads as another address finds nothing, for anybody.
    const written: [string, number][] = [
      ['/%61pi/crm/session', 401], ['/api/crm/%73ession', 401], ['/api/crm/session?x=1', 401], ['/api/crm/session#x', 401], ['/api/crm/../crm/session', 401],
      ['/api//crm/session', 404], ['/api/crm/session/', 404], ['/API/crm/session', 404], ['/api/crm/session%00', 404], ['/api/crm/session;x=1', 404],
    ];
    for (const [path, status] of written) {
      const answer = await stranger.ask('GET', path);
      expect(answer.status, path).toBe(status);
      expect(JSON.stringify(answer.body), path).not.toContain('Dana');
      if (status === 404) expect((await admin.browser.ask('GET', path)).status, path).toBe(404);
    }
    expect((await stranger.send('HEAD', '/api/crm/session')).status).toBe(401);
    expect((await stranger.send('OPTIONS', '/api/crm/session')).status).toBe(404);
  });

  it('reaches of the sign-in only what its step allows', async () => {
    const wrong = { old: 'not the password at all', next: THIRD_PASSWORD };
    /** The status for a stranger, half signed in, setting up, signed in (not an admin) and switched off. */
    const expected: [string, string, unknown, number[]][] = [
      ['POST', '/api/team/second-step', { code: '000000' }, [401, 400, 401, 401, 401]],
      ['PUT', '/api/team/password', wrong, [401, 401, 401, 400, 401]],
      ['POST', '/api/team/invitation/look', { token: 'x'.repeat(43) }, [404, 404, 404, 404, 404]],
      ['POST', '/api/team/invitation', { token: 'x'.repeat(43), password: THIRD_PASSWORD }, [404, 404, 404, 404, 404]],
      ['POST', '/api/team/claim', { code: 'x', team: 'T', name: 'N', loginName: 'someone', password: THIRD_PASSWORD }, [404, 404, 404, 404, 404]],
      ['POST', '/api/team/authenticator/confirm', { code: '000000' }, [401, 401, 400, 400, 401]],
      ['POST', '/api/team/recovery-codes', { password: 'not the password at all', code: '000000' }, [401, 401, 401, 400, 401]],
      ['POST', '/api/team/authenticator', {}, [401, 401, 200, 400, 401]],
    ];
    const visitors = [stranger, half, settingUp, robin.browser, gone];
    for (const [method, path, body, statuses] of expected) {
      for (const [i, browser] of visitors.entries()) expect((await browser.send(method, path, body)).status, `${method} ${path} as visitor ${i}`).toBe(statuses[i]);
    }
    expect([await half.step(), await settingUp.step(), await robin.browser.step()]).toEqual(['second-step', 'set-up', 'in']);
    // Signing in with a name nobody has is open to all of them and moves none of them.
    for (const [i, browser] of visitors.entries()) expect((await browser.post('/api/team/sign-in', { loginName: `nobody-${i}`, password: PASSWORD })).status).toBe(400);
    expect([await half.step(), await settingUp.step(), await robin.browser.step()]).toEqual(['second-step', 'set-up', 'in']);
  });

  it('is not let on by a switched-off person\'s password, code, recovery code or session', async () => {
    expect(gone.cookies.has(SESSION)).toBe(false);
    expect(await count(world, 'team_sessions', 'user_id = $1', [goneId])).toBe(0);
    expect(await gone.post('/api/team/sign-in', { loginName: 'devon', password: OTHER_PASSWORD })).toMatchObject({ status: 400, body: { message: 'The name or the password isn\'t right.' } });
    expect(gone.cookies.has(SESSION)).toBe(false);
  });
});

describe('who is signed in but is not an admin', () => {
  it('sees their own sessions and keys, and nothing of the team\'s people or history', async () => {
    const { browser } = robin;
    const closed: [string, string, unknown?][] = [
      ['GET', '/team/people'], ['POST', '/team/people', { lastName: 'New', loginName: 'newone', role: 'admin' }], ['PATCH', `/team/people/${robin.id}`, { role: 'admin' }], ['POST', `/team/people/${robin.id}/invite`], ['DELETE', `/team/people/${robin.id}/invite`],
      ['POST', `/team/people/${admin.id}/reset`, { what: 'password' }], ['POST', `/team/people/${admin.id}/off`, { giveTo: null }], ['POST', `/team/people/${goneId}/on`], ['GET', `/team/people/${admin.id}/sessions`],
      ['GET', '/team/log'], ['GET', '/team/ai-keys?all=1'], ['POST', '/team/office/on', { team: 'T', name: 'N', loginName: 'someone', password: THIRD_PASSWORD }], ['POST', '/team/office/on/confirm', { code: '000000' }], ['POST', '/team/office/on/finish'], ['GET', '/team/office/earlier'],
      ['POST', '/team/office/off', { password: OTHER_PASSWORD, code: '000000' }],
    ];
    for (const [method, path, body] of closed) {
      expect(await browser.send(method, path, method === 'GET' ? undefined : body ?? {}), `${method} ${path}`).toMatchObject({ status: 403, body: { message: 'Only an admin can do this.' } });
    }
    expect((await browser.get('/team/sessions')).body).toHaveLength(1);
    expect((await browser.get('/team/ai-keys')).body).toEqual([]);
    expect((await world.core.db.query('SELECT role_id FROM team_people WHERE user_id = $1', [robin.id])).rows).toEqual([{ role_id: 'rep' }]);
  });
});

describe('the answer to a sign-in that is refused', () => {
  it('is the same for a name nobody has, a wrong password, somebody switched off, invited, or with a reset password, after the same work', async () => {
    await addPerson(admin, { loginName: 'invited', lastName: 'Elmhurst' });
    const reset = await join(world, admin, { loginName: 'reset', lastName: 'Fairlane' });
    expect((await admin.browser.post(`/team/people/${reset.id}/reset`, { what: 'password', ...proof(world, admin) })).status).toBe(200);
    const tries: [string, string][] = [['nobody-at-all', PASSWORD], ['robin', 'not the password at all'], ['devon', OTHER_PASSWORD], ['invited', OTHER_PASSWORD], ['reset', OTHER_PASSWORD], ['', ''], ['robin', '']];
    const answers = [];
    for (const [loginName, password] of tries) {
      const browser = new Browser(world);
      const hashes = world.core.team.passwords.hashes;
      const answer = await browser.post('/api/team/sign-in', { loginName, password });
      answers.push({ status: answer.status, body: answer.body, cookies: browser.lines, step: await browser.step(), hashes: world.core.team.passwords.hashes - hashes, type: answer.headers['content-type'] });
    }
    for (const answer of answers) expect(answer).toEqual({ status: 400, body: { message: 'The name or the password isn\'t right.' }, cookies: [], step: 'sign-in', hashes: 1, type: answers[0]!.type });
    // What was typed into the name field is in no table and no line of the log.
    const kept = JSON.stringify(await teamTables(world)) + JSON.stringify(world.log);
    expect(kept).not.toContain('nobody-at-all');
    for (const kind of [{ loginName: 5, password: PASSWORD }, { loginName: 'robin' }, { password: PASSWORD }, { loginName: ['robin'], password: PASSWORD }, {}]) {
      expect((await new Browser(world).post('/api/team/sign-in', kind)).status).toBe(400);
    }
  });
});

describe('the cookies', () => {
  it('are named for this program, closed to scripts and to other websites, and new at each step', async () => {
    const browser = new Browser(world);
    await browser.post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD });
    const halfToken = browser.cookies.get(SESSION)!;
    expect(browser.line(SESSION)).toMatch(/^sales-suite-session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
    expect(browser.cookies.has(DEVICE)).toBe(false);
    const stolen = browser.copy();

    expect((await browser.post('/api/team/second-step', { code: codeOf(world, robin) })).body).toEqual({ step: 'in' });
    const token = browser.cookies.get(SESSION)!;
    expect(token).not.toBe(halfToken);
    expect(browser.line(SESSION)).toMatch(/^sales-suite-session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);
    expect(browser.line(DEVICE)).toMatch(/^sales-suite-device=[A-Za-z0-9_.-]+; Max-Age=15552000; Path=\/; HttpOnly; SameSite=Strict$/);
    // The token of the half session is worth nothing from this moment.
    expect((await stolen.get('/session')).status).toBe(401);
    expect(await stolen.step()).toBe('sign-in');
    expect(stolen.cookies.has(SESSION)).toBe(false);

    // Neither token is kept: the table has a hash of it, and lists show an id of their own.
    const rows = JSON.stringify(await teamTables(world));
    for (const secret of [token, halfToken, browser.cookies.get(DEVICE)!]) expect(rows).not.toContain(secret);
    const [mine] = (await browser.get('/team/sessions')).body.filter((row: { current: boolean }) => row.current);
    expect(mine).toMatchObject({ device: 'Chrome on Windows', address: '127.0.0.1', current: true });
    expect(token).not.toContain(mine.id);

    expect((await browser.post('/api/team/sign-out')).body).toEqual({ ok: true });
    expect(browser.line(SESSION)).toMatch(/^sales-suite-session=; .*Expires=Thu, 01 Jan 1970/);
    expect(browser.cookies.has(SESSION)).toBe(false);
    // The mark of the device stays: it lets nobody in.
    expect(browser.cookies.has(DEVICE)).toBe(true);
    expect((await browser.get('/session')).status).toBe(401);
    // Whoever kept the cookie gets nowhere with it: the row went first.
    const kept = new Browser(world);
    kept.cookies.set(SESSION, token);
    expect((await kept.get('/session')).status).toBe(401);
    expect((await kept.get('/team/sessions')).status).toBe(401);
  });

  it('of somebody else, of another program or made up let nobody in, and a session that leads nowhere is taken away', async () => {
    const made = new Browser(world);
    made.cookies.set(SESSION, randomBytes(32).toString('base64url'));
    expect((await made.get('/session')).status).toBe(401);
    expect(made.line(SESSION)).toMatch(/^sales-suite-session=; /);
    for (const value of ['', 'x', '../../etc', 'a'.repeat(5000), '%00', `${admin.browser.cookies.get(SESSION)!}x`, admin.browser.cookies.get(SESSION)!.slice(0, 42), admin.id, 'true']) {
      const browser = new Browser(world);
      browser.cookies.set(SESSION, value);
      expect((await browser.get('/session')).status, value.slice(0, 20)).toBe(401);
      expect(await browser.step()).toBe('sign-in');
    }
    // The name a server would use counts for nothing in an office, and the mark of a device is no session.
    const other = new Browser(world);
    other.cookies.set('__Host-sales-suite-session', admin.browser.cookies.get(SESSION)!);
    other.cookies.set('session', admin.browser.cookies.get(SESSION)!);
    other.cookies.set(DEVICE, admin.browser.cookies.get(DEVICE)!);
    expect((await other.get('/session')).status).toBe(401);
    const marked = new Browser(world);
    marked.cookies.set(SESSION, admin.browser.cookies.get(DEVICE)!);
    expect((await marked.get('/session')).status).toBe(401);
    expect(await admin.browser.step()).toBe('in');
  });

  it('are not sent along by a request that is half a sign-in: a new sign-in leaves the session it came with', async () => {
    const browser = await signIn(world, robin);
    const before = browser.cookies.get(SESSION)!;
    await browser.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD });
    expect(await browser.step()).toBe('second-step');
    const old = new Browser(world);
    old.cookies.set(SESSION, before);
    expect((await old.get('/session')).status).toBe(401);
  });

  it('that come twice with the name of the session are believed neither, and the browser is told to drop its own', async () => {
    const browser = await signIn(world, robin);
    const own = browser.cookies.get('sales-suite-session')!;
    expect((await browser.get('/session')).status).toBe(200);
    // Something else at this address put a cookie of the same name beside the browser's own: which of the two is whose can't be told.
    // A space before the sign of equality changes nothing: the reader of cookies drops it, so the name is the same.
    for (const cookie of [
      `sales-suite-session=${own}; sales-suite-session=${own}`, `sales-suite-session=planted-by-another-program; sales-suite-session=${own}`, `sales-suite-session=${own};sales-suite-session=planted`,
      `sales-suite-session =planted-by-another-program; sales-suite-session=${own}`, `sales-suite-session=${own}; sales-suite-session  = planted`,
    ]) {
      expect((await browser.get('/session', { cookie })).status, cookie.slice(0, 40)).toBe(401);
      expect(browser.line('sales-suite-session')).toMatch(/^sales-suite-session=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
      expect(browser.cookies.has('sales-suite-session')).toBe(false);
      expect((await browser.post('/api/team/sign-out', {}, { cookie })).status).toBe(200);
    }
    // Nothing was ended by it: the session is the person's, and a cookie whose name only begins the same way is another cookie.
    expect((await browser.get('/session', { cookie: `sales-suite-session=${own}; sales-suite-session-of-before=x; other=sales-suite-session=y` })).status).toBe(200);
  });
});

describe('where a request comes from', () => {
  it('must be this program\'s own address and page', async () => {
    const { browser } = admin;
    for (const host of ['evil.example.com', '127.0.0.1:9999', 'localhost', '127.0.0.1', '192.168.1.5:4620', '']) {
      expect((await browser.get('/session', { host })).status, host).toBe(403);
      expect((await browser.get('/api/team/state', { host })).status, host).toBe(403);
      expect((await browser.get('/api/health', { host })).status, host).toBe(403);
    }
    for (const origin of ['http://evil.example.com', 'null', 'https://127.0.0.1:4620', 'http://127.0.0.1:4621', 'http://127.0.0.1:4620.evil.example.com', 'file://']) {
      expect((await browser.get('/session', { origin })).status, origin).toBe(403);
      expect((await browser.post('/api/team/sign-out', {}, { origin })).status, origin).toBe(403);
      expect((await new Browser(world).post('/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD }, { origin })).status, origin).toBe(403);
    }
    for (const site of ['cross-site', 'same-site']) {
      expect((await browser.get('/session', { 'sec-fetch-site': site, origin: undefined })).status).toBe(403);
      expect((await browser.get('/api/team/state', { 'sec-fetch-site': site, origin: undefined })).status).toBe(403);
      expect((await browser.post('/api/team/sign-out', {}, { 'sec-fetch-site': site })).status).toBe(403);
    }
    expect((await browser.get('/session', { host: 'localhost:4620', origin: 'http://localhost:4620' })).status).toBe(200);
    expect(await browser.step()).toBe('in');
  });

  it('is named with every step of the sign-in: without an origin only a question is answered', async () => {
    expect((await stranger.get('/api/team/state', { origin: undefined })).status).toBe(200);
    expect((await admin.browser.get('/session', { origin: undefined })).status).toBe(200);
    const steps: [string, string, unknown][] = [
      ['POST', '/api/team/sign-in', { loginName: 'robin', password: OTHER_PASSWORD }], ['POST', '/api/team/sign-out', {}], ['POST', '/api/team/invitation/look', { token: 'x' }], ['POST', '/api/team/invitation', { token: 'x', password: PASSWORD }],
      ['PUT', '/api/team/password', { old: PASSWORD, next: THIRD_PASSWORD }], ['POST', '/api/team/authenticator', {}], ['POST', '/api/team/authenticator/confirm', { code: '000000' }], ['POST', '/api/team/recovery-codes', { password: PASSWORD, code: '000000' }],
    ];
    for (const [method, path, body] of steps) {
      expect(await admin.browser.send(method, path, body, { origin: undefined }), path).toMatchObject({ status: 403, body: { message: 'Only the pages of Sales Suite do this.' } });
    }
    expect(await admin.browser.step()).toBe('in');
    expect((await admin.browser.get('/session')).status).toBe(200);
  });
});

describe('what the sign-in reads', () => {
  it('is a small JSON object and nothing else', async () => {
    const browser = new Browser(world);
    const path = '/api/team/sign-in';
    expect((await browser.send('POST', path, 'loginName=robin', { 'content-type': 'application/x-www-form-urlencoded' })).status).toBe(415);
    expect((await browser.send('POST', path, 'robin', { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await browser.send('POST', path, '--x\r\nContent-Disposition: form-data; name="loginName"\r\n\r\nrobin\r\n--x--\r\n', { 'content-type': 'multipart/form-data; boundary=x' })).status).toBeGreaterThanOrEqual(400);
    expect((await browser.send('POST', path, '["robin"]', { 'content-type': 'application/json' })).status).toBe(415);
    expect((await browser.send('POST', path, '"robin"', { 'content-type': 'application/json' })).status).toBe(415);
    expect(await browser.send('POST', path, '{"loginName":', { 'content-type': 'application/json' })).toMatchObject({ status: 400, body: { message: 'The request could not be read.' } });
    expect(await browser.send('POST', path, { loginName: 'robin', password: 'x'.repeat(17_000) })).toMatchObject({ status: 413, body: { message: 'This is too large to send.' } });
    // A name or a password of any length that fits is one refused try, never an error of the program.
    expect((await browser.post(path, { loginName: 'n'.repeat(5000), password: 'p'.repeat(9000) })).status).toBe(400);
    // The one character that no table can keep is taken out of everything that is sent, here as everywhere.
    expect((await new Browser(world).post(path, { loginName: 'nobody\u0000here', password: `${OTHER_PASSWORD}\u0000` })).status).toBe(400);
    expect(world.log.filter((line) => line['level'] === 'error')).toEqual([]);
  });
});

describe('an AI program at the sign-in', () => {
  it('gets nowhere: not as a stranger, not with a key, not on the session of a browser', async () => {
    const key = (await admin.browser.post('/team/ai-keys', { label: 'Desk', ...proof(world, admin) })).body.key as string;
    const program = new Browser(world);
    const withKey = { authorization: `Bearer ${key}`, 'x-ai': '1', origin: undefined, 'sec-fetch-site': undefined };
    expect((await program.get('/api/team/state', { 'x-ai': '1' })).status).toBe(401);
    expect((await program.post('/api/team/sign-in', { loginName: 'dana', password: PASSWORD }, { 'x-ai': '1' })).status).toBe(401);
    for (const [method, path, body] of [['GET', '/api/team/state', undefined], ['POST', '/api/team/sign-in', { loginName: 'dana', password: PASSWORD }], ['POST', '/api/team/sign-out', {}], ['POST', '/api/team/recovery-codes', { password: PASSWORD, code: appCode(admin.secret, world.clock.now) }], ['PUT', '/api/team/password', { old: PASSWORD, next: THIRD_PASSWORD }], ['POST', '/api/team/authenticator', {}]] as const) {
      const answer = await program.send(method, path, body, withKey);
      expect([answer.status, answer.body.error], path).toEqual([403, 'An AI program can\'t do this. The person does it in Sales Suite.']);
    }
    expect((await program.get('/api/this-computer', withKey)).status).toBe(403);
    expect(program.lines).toEqual([]);
    // A browser's session with the mark of an AI program: refused, and the session is as it was.
    expect((await admin.browser.get('/session', { 'x-ai': '1' })).status).toBe(401);
    expect((await admin.browser.get('/ai', { 'x-ai': '1' })).status).toBe(401);
    later(world);
    expect((await admin.browser.get('/session')).status).toBe(200);
  });
});
