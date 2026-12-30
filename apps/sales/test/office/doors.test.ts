import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer as createHttps, request as httpsRequest, type Server as HttpsServer } from 'node:https';
import { connect as tcpConnect, createServer as createTcp, type Server as TcpServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { makeCertificate, officeCertificate, type OfficeCertificate } from '../../src/server/office/certificate.js';
import { DOOR_LIMITS, HELLO_PATH, OfficeDoor, type DoorLimits } from '../../src/server/office/door.js';
import { awayPage, awayWords, createJoinDoor, NEW_TEXT_WORDS, PUBLIC_NETWORK_WORDS, readJoined, writeJoined, type JoinDoor, type JoinDoorOptions } from '../../src/server/office/join.js';
import { trustOnly, type Joined } from '../../src/server/office/look.js';
import { AT_THE_MAIN_COMPUTER } from '../../src/server/office/office.js';
import { fromText } from '../../src/server/office/text.js';
import { teamOf } from '../../src/server/team/state.js';
import { addPerson, appCode, codeOf, later, PASSWORD, signIn, THIRD_PASSWORD } from '../server/sign-in/world.js';
import { FarBrowser, freePort, INNER, MAIN_AI, officeWorld, signInAt, takeInvitationAt, type FarMember, type OfficeWorld } from './world.js';

const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
async function until(what: () => boolean | Promise<boolean>, within = 15_000): Promise<void> {
  for (const end = Date.now() + within; Date.now() < end; await wait(50)) if (await what()) return;
  throw new Error('It did not happen in time.');
}

const folder = mkdtempSync(joinPath(tmpdir(), 'office-doors-'));
afterAll(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

interface Direct { readonly status: number; readonly text: string; readonly headers: IncomingMessage['headers'] }
/** A request straight to an office door, as a program would make it that has the text for joining but is not ours. */
function direct(port: number, cert: string, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Direct> {
  return new Promise((done, failed) => {
    const asked = httpsRequest({ host: '127.0.0.1', port, ...trustOnly(cert), agent: false, method, path, setHost: false, headers: { host: '127.0.0.1:4620', ...headers } }, (answer) => {
      let text = '';
      answer.on('data', (part) => { text += String(part); }).on('end', () => done({ status: answer.statusCode ?? 0, text, headers: answer.headers }));
    });
    asked.on('error', failed);
    asked.end();
  });
}

/** A joined computer in the same program: its small door on a port of its own. */
async function joinedComputer(joined: Joined, name: string, more: Partial<Pick<JoinDoorOptions, 'stop' | 'connected'>> = {}): Promise<{ door: JoinDoor; base: string; port: number; file: string }> {
  const port = await freePort(), file = joinPath(folder, `joined-${port}.json`);
  writeJoined(file, joined);
  const door = createJoinDoor({ port, joinedFile: file, desktopToken: 'token-of-the-joined-desktop', aiCommand: { node: 'C:\\here\\node.exe', script: 'C:\\here\\mcp.mjs' }, joined, computer: name, finder: { every: 150, ownAddresses: () => [] }, ...more });
  await door.listen();
  return { door, base: `http://127.0.0.1:${port}`, port, file };
}

describe('a team in an office: the real program behind both doors', () => {
  let world: OfficeWorld;
  let certificate: OfficeCertificate;
  let reception: Awaited<ReturnType<typeof joinedComputer>>;
  let joined: Joined;
  /** Somebody of the team who works at the joined computer, and is no admin. */
  let robin: FarMember;
  const stops = { count: 0 };

  beforeAll(async () => {
    // The office door opened by itself when the first admin had set up their authenticator.
    world = await officeWorld();
    certificate = await officeCertificate(world.folder);
    // The admin adds a person. The text the admin copies for them is what the joining computer reads.
    const invited = fromText((await addPerson(world.admin, { loginName: 'robin' })).text);
    if (!('connection' in invited)) throw new Error('The text for the new person could not be read.');
    const { once: token, ...connection } = invited.connection;
    joined = connection;
    reception = await joinedComputer(joined, 'RECEPTION', { stop: () => { stops.count += 1; } });
    // The person takes the invitation there: everything of it goes through both doors.
    robin = await takeInvitationAt(world, reception.base, token!, 'robin');
  });
  afterAll(async () => {
    await reception?.door.close();
    await world?.close();
  });

  const officePort = (): number => world.wanted;
  const adminCookie = (): string => [...world.admin.browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  /** A request on the main computer itself, from the browser of the admin who is signed in there. */
  const own = (path: string, headers: Record<string, string> = {}) => world.app.inject({ method: 'GET', url: path, headers: { host: '127.0.0.1:4620', cookie: adminCookie(), ...headers } });

  it('gives a joined computer the same pages and answers as the main computer itself', async () => {
    // Without a sign-in nobody is let in, and both doors say so in the same words.
    const [strangerThrough, strangerHere] = [await fetch(`${reception.base}/api/crm/session`), await world.app.inject({ method: 'GET', url: '/api/crm/session', headers: { host: '127.0.0.1:4620' } })];
    expect(strangerHere.statusCode).toBe(401);
    expect([strangerThrough.status, await strangerThrough.json()]).toEqual([401, strangerHere.json()]);
    // The same person, signed in at the joined computer and at the main computer itself.
    const atMain = await signIn(world, robin);
    const [through, here] = [await robin.browser.get('/api/crm/session'), await atMain.get('/api/crm/session')];
    expect(through.status).toBe(200);
    expect(here.status).toBe(200);
    expect(await through.json()).toEqual(here.body);
    expect(reception.door.finder.state).toBe('here');
  });

  it('saves what a joined computer sends, and the main computer has it', async () => {
    const saved = await robin.browser.post('/api/crm/records/Lead', { values: { LastName: 'Halloran', Company: 'Example Test Company' } });
    expect(saved.status).toBe(200);
    const { id } = await saved.json() as { id: string };
    const there = await own(`/api/crm/records/Lead/${id}?fields=LastName`);
    expect(there.json().values.LastName).toBe('Halloran');
  });

  it('answers at the office door only with TLS 1.3', async () => {
    const old = tlsConnect({ host: '127.0.0.1', port: officePort(), ...trustOnly(certificate.cert), minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' });
    const refused = await new Promise<Error | null>((done) => { old.once('error', done); old.once('secureConnect', () => done(null)); });
    old.destroy();
    expect(refused).not.toBeNull();
    const now = tlsConnect({ host: '127.0.0.1', port: officePort(), ...trustOnly(certificate.cert) });
    await once(now, 'secureConnect');
    expect(now.getProtocol()).toBe('TLSv1.3');
    now.destroy();
    // Plain http gets no page and no word.
    const plain = tcpConnect(officePort(), '127.0.0.1');
    plain.on('error', () => undefined);
    plain.write('GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:4620\r\n\r\n');
    let got = Buffer.alloc(0);
    plain.on('data', (part: Buffer) => { got = Buffer.concat([got, part]); });
    await once(plain, 'close');
    expect(got.includes('HTTP/')).toBe(false);
  });

  it('gives nothing to somebody without the id of the team, and nothing through a proxy', async () => {
    const team = { 'x-team': world.teamId };
    expect((await direct(officePort(), certificate.cert, '/api/health', team)).status).toBe(200);
    for (const headers of [{}, { 'x-team': '' }, { 'x-team': 'f'.repeat(32) }, { 'x-team': `${world.teamId}0` }, { 'x-team': world.teamId.slice(1) }] as Record<string, string>[]) {
      const answer = await direct(officePort(), certificate.cert, '/api/health', headers);
      expect([answer.status, JSON.parse(answer.text)]).toEqual([404, { message: 'There is nothing at this address.' }]);
    }
    // Somebody who is signed in is refused all the same when the request was passed on.
    const signedIn = { ...team, cookie: robin.browser.cookie };
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', signedIn)).status).toBe(200);
    for (const header of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'via', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']) {
      expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...signedIn, [header]: '203.0.113.9' })).status, header).toBe(403);
    }
  });

  it('never stops for another computer, and tells it nothing that is for the desktop program of this one', async () => {
    const team = { 'x-team': world.teamId };
    for (const path of ['/api/shutdown', '/%61pi/shutdown', '/api/shutdown?x=1']) {
      const answer = await direct(officePort(), certificate.cert, path, { ...team, 'x-desktop-token': world.desktopToken }, 'POST');
      expect(answer.status, path).toBe(404);
    }
    expect(world.stopped.count).toBe(0);
    // The same request on this computer itself does stop it: the token is right.
    expect((await world.app.inject({ method: 'POST', url: '/api/shutdown', headers: { host: '127.0.0.1:4620', 'x-desktop-token': world.desktopToken } })).statusCode).toBe(202);
    expect(world.stopped.count).toBe(1);
    const far = JSON.parse((await direct(officePort(), certificate.cert, '/api/health', { ...team, 'x-desktop-token': world.desktopToken })).text) as Record<string, unknown>;
    expect(far['office']).toBeUndefined();
    expect((await own('/api/health', { 'x-desktop-token': world.desktopToken })).json().office).toEqual({ on: true, keepAwake: false, others: expect.any(Number) });
    // A page in the browser of the main computer learns nothing about the office from this answer either.
    expect((await own('/api/health')).json().office).toBeUndefined();
    // How an AI program connects holds paths of the main computer, with the name of an account there. The joined computer answers
    // that question itself, with its own. However the address is written, nobody who is signed in gets those of the main computer through its door.
    for (const path of ['/api/this-computer?x=1', '/api/%74his-computer']) {
      const answer = await robin.browser.get(path);
      expect([answer.status, await answer.json()], path).toEqual([200, { ai: null }]);
    }
    const asked = await direct(officePort(), certificate.cert, '/api/this-computer', { ...team, cookie: robin.browser.cookie });
    expect([asked.status, JSON.parse(asked.text)]).toEqual([200, { ai: null }]);
    expect(asked.text).not.toContain('dana');
    // At the main computer itself they are told, as ever.
    expect((await own('/api/this-computer')).json()).toEqual({ ai: MAIN_AI });
  });

  it('checks at the office door where a request comes from, like on this computer itself', async () => {
    const team = { 'x-team': world.teamId, cookie: robin.browser.cookie };
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', team)).status).toBe(200);
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...team, host: 'evil.example:4620' })).status).toBe(403);
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...team, origin: 'https://evil.example' })).status).toBe(403);
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...team, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });

  it('says hello to a joined computer with its present addresses, and lists only the computers somebody signed in at', async () => {
    const team = { 'x-team': world.teamId };
    const hello = JSON.parse((await direct(officePort(), certificate.cert, '/office/hello', { ...team, 'x-computer': 'ONLY-THE-ID' })).text) as Record<string, unknown>;
    expect(hello).toEqual({ ok: true, app: 'sales-suite', version: expect.any(String), name: 'FRONT-DESK', at: ['127.0.0.1'], port: officePort() });
    expect((await direct(officePort(), certificate.cert, '/office/hello')).status).toBe(404);
    // Whoever has the id of the team, a former colleague too, can send any name: with a wrong cookie, and to what needs no sign-in.
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...team, 'x-computer': 'NOT-SIGNED-IN', cookie: 'sales-suite-session=made-up' })).status).toBe(401);
    expect((await direct(officePort(), certificate.cert, '/api/team/state', { ...team, 'x-computer': 'SIGN-IN-PAGE' })).status).toBe(200);
    expect((await direct(officePort(), certificate.cert, '/api/health', { ...team, 'x-computer': 'HEALTH' })).status).toBe(200);
    // Somebody who is signed in works at a computer with a name of its own.
    expect((await direct(officePort(), certificate.cert, '/api/crm/session', { ...team, 'x-computer': 'BACK\u00e9-OFFICE', cookie: robin.browser.cookie })).status).toBe(200);
    const view = await world.core.office.view();
    expect(view).toMatchObject({ mode: 'office', canTurnOn: true, computerName: 'FRONT-DESK', reachable: true, problem: null, waits: null });
    // A program that gives no name is listed all the same, once somebody is signed in there.
    expect(view.computers.map((one) => one.name).sort()).toEqual(['A computer', 'BACK-OFFICE', 'RECEPTION']);
    expect(view.computers.every((one) => one.address === '127.0.0.1')).toBe(true);
  });

  it('keeps the session from every script, knows from which computer somebody works, and signs them out through both doors', async () => {
    const invited = await addPerson(world.admin, { loginName: 'casey', firstName: 'Casey', lastName: 'Thornbury' });
    const browser = new FarBrowser(reception.base);
    const taken = await browser.post('/api/team/invitation', { token: invited.token, password: THIRD_PASSWORD });
    expect(taken.status).toBe(200);
    // The cookie of the session came back through both doors, and no page's script can read it.
    expect(taken.headers.getSetCookie().find((line) => line.startsWith('sales-suite-session='))).toMatch(/; HttpOnly/i);
    expect((await browser.get('/api/crm/session')).status).toBe(401);
    const { secret } = await (await browser.post('/api/team/authenticator')).json() as { secret: string };
    later(world);
    expect((await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) })).status).toBe(200);
    const session = await (await browser.get('/api/crm/session')).json() as { user?: { id: string; name: string } };
    expect([session.user?.id, session.user?.name]).toEqual([invited.id, 'Casey Thornbury']);
    // The main computer knows from which computer of the office they work.
    const { rows } = await world.core.db.query<{ device: string }>("SELECT device FROM team_sessions WHERE user_id = $1 AND step = 'in'", [invited.id]);
    expect(rows.map((row) => row.device)).toEqual(['The Sales Suite program on RECEPTION']);
    // Signed out there, the same browser is asked to sign in again, and the main computer has ended the session.
    expect((await browser.post('/api/team/sign-out', {})).status).toBe(200);
    expect((await browser.get('/api/crm/session')).status).toBe(401);
    expect((await world.core.db.query('SELECT 1 FROM team_sessions WHERE user_id = $1', [invited.id])).rows).toEqual([]);
  }, 30_000);

  it('answers the admin who sets up an authenticator at a joined computer, and cuts nobody else off', async () => {
    // A second admin takes their invitation at the joined computer. The moment they confirm the authenticator, the part that
    // keeps people tells the office that an admin can sign in: the door is open already, and has to stay as it is.
    const invited = await addPerson(world.admin, { loginName: 'second.admin', role: 'admin', firstName: 'Avery', lastName: 'Quillfeather' });
    const { version } = await (await robin.browser.get('/api/crm/changes?since=0')).json() as { version: number };
    // Somebody else's request is under way through the same door meanwhile.
    const waiting = robin.browser.get(`/api/crm/changes?since=${version}`).then((answer) => answer.status, () => 'cut');
    await wait(200);
    const browser = new FarBrowser(reception.base);
    expect((await browser.post('/api/team/invitation', { token: invited.token, password: THIRD_PASSWORD })).status).toBe(200);
    const { secret } = await (await browser.post('/api/team/authenticator')).json() as { secret: string };
    later(world);
    const confirmed = await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) });
    // The answer holds the recovery codes, which are shown this once.
    expect(confirmed.status).toBe(200);
    const { codes } = await confirmed.json() as { codes: string[] };
    expect(codes.length).toBeGreaterThanOrEqual(5);
    expect((await browser.get('/api/crm/session')).status).toBe(200);
    expect(await Promise.race([waiting, wait(400).then(() => 'still open')])).toBe('still open');
    // It ends in its own time, with an answer.
    expect((await robin.browser.post('/api/crm/records/Lead', { values: { LastName: 'Quince', Company: 'Example Test Company' } })).status).toBe(200);
    expect(await waiting).toBe(200);
    expect(reception.door.finder.state).toBe('here');
  }, 30_000);

  it('does at the main computer only what changes whom the door lets in, also for an admin', async () => {
    const far = await signInAt(world, reception.base, world.admin);
    // The page of the office is told where it is shown: at another computer it offers none of these, and says where they are done.
    const elsewhere = await far.get('/api/crm/team/office');
    expect([elsewhere.status, (await elsewhere.json() as { atMainComputer?: boolean }).atMainComputer]).toEqual([200, false]);
    expect((await world.admin.browser.get('/team/office')).body).toMatchObject({ atMainComputer: true, waits: null, otherNetworks: [] });
    const refused = async (answer: Response): Promise<void> => { expect([answer.status, (await answer.json() as { message: string }).message]).toEqual([403, AT_THE_MAIN_COMPUTER]); };
    await refused(await far.post('/api/crm/team/office/here'));
    await refused(await far.post('/api/crm/team/office/here', { same: true }));
    await refused(await far.post('/api/crm/team/office/network'));
    await refused(await far.post('/api/crm/team/office/network', { range: '127.0.0.0/8' }));
    await refused(await far.post('/api/crm/team/office/new-connection', { password: PASSWORD, code: codeOf(world, world.admin) }));
    // Where the backups go is chosen at the main computer: its folders are not another computer's to name.
    await refused(await far.ask('PUT', '/api/crm/team/backup', { folder: '\\\\elsewhere\\share', hour: 2, keep: 14 }));
    // Somebody who is no admin gets no further here than anywhere else, and nobody who is not signed in.
    for (const path of ['/api/crm/team/office/here', '/api/crm/team/office/network', '/api/crm/team/office/new-connection']) {
      expect((await world.app.inject({ method: 'POST', url: path, headers: { host: '127.0.0.1:4620', origin: 'http://127.0.0.1:4620', 'content-type': 'application/json' }, payload: '{}' })).statusCode, path).toBe(401);
      const atMain = await signIn(world, robin);
      expect((await atMain.post(path, {})).status, path).toBe(403);
    }
    // At the main computer the admin is answered. There is nothing to say here: this computer made the team, in this network.
    const lo = { card: 'lo', address: '127.0.0.1', range: '127.0.0.0/8' };
    const said = { here: vi.spyOn(world.core.office, 'confirmHere'), same: vi.spyOn(world.core.office, 'confirmSame'), network: vi.spyOn(world.core.office, 'confirmNetwork') };
    for (const [path, body] of [['/team/office/here', {}], ['/team/office/here', { same: true }], ['/team/office/here', { same: true, networks: [lo, { card: 'half' }, 'no network'] }], ['/team/office/here', { networks: [lo] }], ['/team/office/network', {}], ['/team/office/network', { range: '127.0.0.0/8' }], ['/team/office/network', lo], ['/team/office/network', { range: 'no range', card: 7, address: 'no address' }]] as const) {
      const answer = await world.admin.browser.post(path, body);
      expect([answer.status, answer.body.waits, answer.body.reachable, answer.body.atMainComputer], `${path} ${JSON.stringify(body)}`).toEqual([200, null, true, true]);
    }
    // Each answer of the page reaches what it means, with the networks that its question named and nothing that is no network.
    expect(said.here.mock.calls).toEqual([[[]], [[lo]]]);
    expect(said.same.mock.calls).toEqual([[[]], [[lo]]]);
    expect(said.network.mock.calls).toEqual([[{}], [{ range: '127.0.0.0/8' }], [lo], [{}]]);
    for (const spy of Object.values(said)) spy.mockRestore();
    // The data of the team names this computer as its main computer, by the fingerprint of its certificate and nothing else.
    const { rows: [named] } = await world.core.db.query<{ value: unknown }>("SELECT value FROM team_settings WHERE key = 'office-main-computer'");
    expect(named?.value).toMatch(/^[0-9A-Fa-f:]{32,}$/);
    expect((await world.admin.browser.get('/team/log?what=office-changed')).body.lines).toEqual([]);
    // A new connection wants the password and a code once more, like turning the team off.
    expect((await world.admin.browser.post('/team/office/new-connection', {})).status).toBeGreaterThanOrEqual(400);
    expect((await world.admin.browser.post('/team/office/new-connection', { password: 'not the password', code: codeOf(world, world.admin) })).status).toBeGreaterThanOrEqual(400);
    expect((await world.core.office.joinText(null))).toBe(await world.core.office.joinText(null));
    expect(fromText(await world.core.office.joinText(null))).toMatchObject({ connection: { id: world.teamId, cert: certificate.cert } });
  }, 30_000);

  it('keeps the small door of a joined computer for that computer alone', async () => {
    const { base, port } = reception;
    const ask = (path: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ status: number; text: string }>((done, failed) => {
      // By hand: `fetch` would not let a test set these headers.
      const socket = tcpConnect(port, '127.0.0.1');
      let got = '';
      socket.on('data', (part) => { got += String(part); }).on('error', failed).on('close', () => done({ status: Number(got.slice(9, 12)), text: got }));
      socket.write(`${method} ${path} HTTP/1.1\r\n${Object.entries({ host: `127.0.0.1:${port}`, connection: 'close', cookie: robin.browser.cookie, ...headers }).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
    });
    // Every request here brings the cookie of somebody who is signed in: what is refused is refused for where it comes from.
    expect((await ask('/api/crm/session')).status).toBe(200);
    expect((await ask('/api/crm/session', { cookie: 'sales-suite-session=made-up' })).status).toBe(401);
    expect((await ask('/api/crm/session', { host: `localhost:${port}` })).status).toBe(200);
    expect((await ask('/api/crm/session', { host: 'evil.example' })).status).toBe(403);
    expect((await ask('/api/crm/session', { host: `127.0.0.1:${port + 1}` })).status).toBe(403);
    expect((await ask('/api/crm/session', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await ask('/api/crm/session', { origin: `http://127.0.0.1:${port + 1}` })).status).toBe(403);
    for (const site of ['cross-site', 'same-site']) for (const path of ['/api/crm/session', '/%61pi/crm/session', '/API/crm/session', '//api/crm/session', '/api/health', '/api/%zz']) {
      expect((await ask(path, { 'sec-fetch-site': site })).status, `${site} ${path}`).toBe(403);
    }
    // A link from another website to a page is fine; a request of the page itself is too.
    expect((await ask('/sales', { 'sec-fetch-site': 'cross-site' })).status).not.toBe(403);
    expect((await ask('/api/crm/session', { 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    // Something that passes requests on to this door would open the team to wherever it listens.
    for (const header of ['x-forwarded-for', 'forwarded', 'via', 'x-real-ip']) expect((await ask('/api/crm/session', { [header]: '203.0.113.9' })).status, header).toBe(403);
    expect((await fetch(`${base}/api/this-computer`)).status).toBe(200);
    expect(await (await fetch(`${base}/api/this-computer`)).json()).toEqual({ ai: { node: 'C:\\here\\node.exe', script: 'C:\\here\\mcp.mjs' }, joined: true, mainName: 'FRONT-DESK' });
    expect(await (await fetch(`${base}/api/health`)).json()).toEqual({ ok: true, app: 'sales-suite', version: expect.any(String), busy: false, busyText: null, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: expect.any(String) });
  });

  it('stops the small door only for the desktop program of its own computer, and never the main computer', async () => {
    const { base } = reception;
    expect((await fetch(`${base}/api/shutdown`, { method: 'POST' })).status).toBe(403);
    expect((await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': world.desktopToken } })).status).toBe(403);
    expect((await fetch(`${base}/api/shutdown`, { method: 'GET', headers: { 'x-desktop-token': 'token-of-the-joined-desktop' } })).status).toBe(403);
    expect(stops.count).toBe(0);
    expect((await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': 'token-of-the-joined-desktop' } })).status).toBe(202);
    await until(() => stops.count === 1);
    expect(world.stopped.count).toBe(1);
  });

  it('shows nothing of what is said to somebody who records the traffic', async () => {
    const taken: Buffer[] = [];
    const relay: TcpServer = createTcp((near) => {
      const far = tcpConnect(officePort(), '127.0.0.1');
      near.on('data', (part: Buffer) => { taken.push(part); }).pipe(far);
      far.on('data', (part: Buffer) => { taken.push(part); }).pipe(near);
      near.on('error', () => undefined);
      far.on('error', () => undefined);
    }).listen(0, '127.0.0.1');
    await once(relay, 'listening');
    const listener = await joinedComputer({ ...joined, port: (relay.address() as { port: number }).port }, 'LISTENED-TO');
    try {
      // Everything of a new person crosses the recorded line: the token of the invitation, the password, the secret of the authenticator,
      // the codes, the cookie of the session, and what the person saves.
      const invited = await addPerson(world.admin, { loginName: 'known.sign-in.name', firstName: 'Kim', lastName: 'Larkspur' });
      const kim = await takeInvitationAt(world, listener.base, invited.token, 'known.sign-in.name', THIRD_PASSWORD);
      const again = await signInAt(world, listener.base, kim);
      const saved = await again.post('/api/crm/records/Lead', { values: { LastName: 'KNOWN-TEXT-12345', Company: 'Example Test Company', Email: 'known.sign-in.name@example.com' } });
      expect(saved.status).toBe(200);
      const read = await (await again.get(`/api/crm/records/Lead/${(await saved.json() as { id: string }).id}?fields=LastName`)).text();
      expect(read).toContain('KNOWN-TEXT-12345');
      const sessions = [kim.browser, again].map((browser) => browser.cookies.get('sales-suite-session') ?? '');
      for (const session of sessions) expect(session.length).toBeGreaterThan(20);
      const all = Buffer.concat(taken);
      expect(all.length).toBeGreaterThan(2000);
      // (The greeting of TLS names the program, `sales-suite-office.internal`, and nothing else: no computer, no team, no person.)
      for (const known of ['KNOWN-TEXT-12345', ...sessions, 'sales-suite-session', invited.token, THIRD_PASSWORD, kim.secret, 'known.sign-in.name', 'Larkspur', 'Sales Suite', 'FRONT-DESK', 'Example Office', 'LastName', '/api/crm', '/api/team', world.teamId, 'LISTENED-TO', 'HTTP/1.1']) expect(all.includes(known), known).toBe(false);
      // The certificate itself can't be collected by listening either.
      expect(all.includes(Buffer.from(certificate.cert, 'base64').subarray(0, 40))).toBe(false);
    } finally {
      await listener.door.close();
      relay.close();
    }
  });

  it('refuses a false main computer with the same team, the same name and the same address, and sends it nothing', async () => {
    const other = await makeCertificate();
    let asked = 0;
    const falsePort = await freePort();
    const falseDoor = new OfficeDoor({ pem: other.pem, teamId: world.teamId, lets: () => true, hello: () => ({ ok: true, app: 'sales-suite', version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1'], port: falsePort }), handle: (_req, res) => { asked += 1; res.end('{}'); }, seen: () => { asked += 1; } });
    expect(await falseDoor.open([INNER], falsePort)).toBe(falsePort);
    const fooled = await joinedComputer({ ...joined, port: falsePort, at: ['127.0.0.1'] }, 'FOOLED');
    // The browser there still has the cookie of a session.
    const browser = robin.browser.at(fooled.base);
    try {
      expect(fooled.door.finder.state).toBe('away');
      const answer = await browser.post('/api/crm/records/Lead', { values: { LastName: 'SECRET' } });
      expect([answer.status, await answer.json()]).toEqual([503, { message: 'FRONT-DESK does not answer. It may be switched off or asleep.', error: 'FRONT-DESK does not answer. It may be switched off or asleep.' }]);
      const page = await fetch(`${fooled.base}/sales`);
      expect(page.status).toBe(503);
      const html = await page.text();
      expect(html).toContain("The main computer FRONT-DESK doesn't answer.");
      expect(html).toContain('Something answers at its last address, but it is not the main computer of your team.');
      expect(html).toContain('<meta http-equiv="refresh" content="5">');
      expect(html).not.toMatch(/<script/i);
      expect(asked).toBe(0);
      expect(await (await fetch(`${fooled.base}/api/health`)).json()).toMatchObject({ ok: true, main: 'away', mainName: 'FRONT-DESK' });
      // The false one first, the right one later at the same place: found by itself, without a new text.
      await falseDoor.close();
      const right = new OfficeDoor({ pem: certificate.pem, teamId: world.teamId, lets: () => true, hello: () => ({ ok: true, app: 'sales-suite', version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1'], port: falsePort }), handle: (req, res) => world.app.routing(req, res) });
      try {
        expect(await right.open([INNER], falsePort)).toBe(falsePort);
        await until(() => fooled.door.finder.state === 'here');
        expect((await browser.get('/api/crm/session')).status).toBe(200);
        expect(asked).toBe(0);
      } finally {
        await right.close();
      }
    } finally {
      await fooled.door.close();
      await falseDoor.close();
    }
  }, 60_000);

  it('closes at once when the team is turned off, also with a request under way, and comes back without a new text', async () => {
    const { door } = reception;
    const { version } = await (await robin.browser.get('/api/crm/changes?since=0')).json() as { version: number };
    expect(version).toBeGreaterThanOrEqual(0);
    const waiting = robin.browser.get(`/api/crm/changes?since=${version}`).then((answer) => answer.status, () => 'cut');
    await wait(300);
    const from = performance.now();
    await world.core.office.closed();
    expect(performance.now() - from).toBeLessThan(1000);
    // Looked at from outside: nothing listens any more.
    const knock = tcpConnect(officePort(), '127.0.0.1');
    const [error] = await once(knock, 'error') as [NodeJS.ErrnoException];
    expect(error.code).toBe('ECONNREFUSED');
    expect(['cut', 503, 502]).toContain(await waiting);
    await until(() => door.finder.state === 'away');
    expect((await robin.browser.get('/api/crm/session')).status).toBe(503);
    expect((await world.core.office.view()).reachable).toBe(false);
    expect((await own('/api/health', { 'x-desktop-token': world.desktopToken })).json().office).toMatchObject({ on: false });
    // The main computer itself goes on working.
    expect((await own('/api/crm/session')).statusCode).toBe(200);
    await world.core.office.opened();
    await until(() => door.finder.state === 'here');
    // The person at the joined computer is still signed in.
    expect((await robin.browser.get('/api/crm/session')).status).toBe(200);
  }, 60_000);

  it('is found again on another port when a program took the usual one', async () => {
    const { door, file } = reception;
    await world.core.office.closed();
    await until(() => door.finder.state === 'away');
    const squatter = createTcp().listen(world.wanted, '127.0.0.1');
    await once(squatter, 'listening');
    try {
      await world.core.office.opened();
      // The door took the first free one of its own ports, and says so in the text for joining.
      const read = fromText(await world.core.office.joinText(null));
      const port = 'connection' in read ? read.connection.port : 0;
      expect(port).toBeGreaterThanOrEqual(4621);
      expect(port).toBeLessThanOrEqual(4631);
      await until(() => door.finder.state === 'here');
      expect((await robin.browser.get('/api/crm/session')).status).toBe(200);
      expect(readJoined(file)!.port).toBe(port);
      world.wanted = port;
    } finally {
      squatter.close();
    }
  }, 60_000);

  it('gives the text for joining, which holds what a joining program needs and no key', async () => {
    const text = await world.core.office.joinText(null);
    const read = fromText(text);
    expect('connection' in read && read.connection).toEqual({ v: 1, id: world.teamId, cert: certificate.cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port: world.wanted, program: expect.any(String) });
    const invited = fromText(await world.core.office.joinText('q7Zr0mW3kXv9LtB2nHc5YdPa8sEuJf1GiKoNxMwTzVb'));
    expect('connection' in invited && invited.connection.once).toBe('q7Zr0mW3kXv9LtB2nHc5YdPa8sEuJf1GiKoNxMwTzVb');
    expect((await own('/api/crm/team/office/connection')).json()).toEqual({ text });
    expect((await own('/api/crm/team/office')).json()).toMatchObject({ mode: 'office', computerName: 'FRONT-DESK', keepAwake: false });
    // Only an admin gets the text and changes the office. Somebody else of the team is refused, and so is whoever is not signed in.
    for (const path of ['/api/crm/team/office', '/api/crm/team/office/connection']) {
      expect((await robin.browser.get(path)).status, path).toBe(403);
      expect((await fetch(`${reception.base}${path}`)).status, path).toBe(401);
    }
    expect((await robin.browser.ask('PUT', '/api/crm/team/office', { keepAwake: true })).status).toBe(403);
    expect((await own('/api/crm/team/office')).json()).toMatchObject({ keepAwake: false });
    const put = await world.app.inject({ method: 'PUT', url: '/api/crm/team/office', headers: { host: '127.0.0.1:4620', origin: 'http://127.0.0.1:4620', 'content-type': 'application/json', cookie: adminCookie() }, payload: JSON.stringify({ keepAwake: true }) });
    expect(put.json()).toMatchObject({ keepAwake: true });
    expect(JSON.parse(readFileSync(joinPath(world.folder, 'office-here.json'), 'utf8'))).toMatchObject({ keepAwake: true, port: world.wanted });
    expect((await own('/api/health', { 'x-desktop-token': world.desktopToken })).json().office).toMatchObject({ on: true, keepAwake: true });
    // The log of the server holds neither the id of the team nor the text.
    expect(readFileSync(joinPath(world.folder, 'office', 'office.pem'), 'utf8')).toContain('PRIVATE KEY');
  });

  // The last one here: afterwards the team has another id and another certificate.
  it('makes a new connection: nobody who joined before gets in, until they have joined again with a new text and signed in again', async () => {
    const stolen = await signInAt(world, reception.base, robin);
    expect((await stolen.get('/api/crm/session')).status).toBe(200);
    const oldKey = readFileSync(joinPath(world.folder, 'office', 'office.pem'), 'utf8');
    const made = await world.admin.browser.post('/team/office/new-connection', { password: PASSWORD, code: codeOf(world, world.admin) });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ mode: 'office', computers: [], waits: null });
    const read = fromText(await world.core.office.joinText(null));
    if (!('connection' in read)) throw new Error('The new text could not be read.');
    const { connection } = read;
    expect(connection.id).not.toBe(world.teamId);
    expect(connection.id).toMatch(/^[0-9a-f]{32}$/);
    expect(connection.cert).not.toBe(certificate.cert);
    expect((await teamOf(world.core.db)).id).toBe(connection.id);
    expect(readFileSync(joinPath(world.folder, 'office', 'office.pem'), 'utf8')).not.toBe(oldKey);
    // It stands in the history, with who did it.
    const { lines } = (await world.admin.browser.get('/team/log?what=office-changed')).body as { lines: { text: string; who: { name: string } | null }[] };
    expect(lines.map((line) => line.text)).toEqual(['Dana Ashdown made a new connection for the team. Everybody has to leave the team, join again with a new text and sign in again.']);
    expect(lines[0]!.who?.name).toBe('Dana Ashdown');

    // The computer that joined before: something answers at the address, but it can't prove to be its main computer.
    await until(() => reception.door.finder.state === 'away');
    expect((await stolen.get('/api/crm/session')).status).toBe(503);
    await until(async () => (await (await fetch(`${reception.base}/sales`)).text()).includes('Something answers at its last address, but it is not the main computer of your team.'));
    // Whoever kept the old id and takes the new certificate from the door itself gets nothing, not even the page of the sign-in.
    for (const path of ['/office/hello', '/api/health', '/api/team/state', '/api/crm/session']) expect((await direct(officePort(), connection.cert, path, { 'x-team': world.teamId, cookie: stolen.cookie })).status, path).toBe(404);
    // And who has learned the new id as well is no longer signed in: the session of the stolen computer is over.
    expect((await direct(officePort(), connection.cert, '/api/crm/session', { 'x-team': connection.id, cookie: stolen.cookie })).status).toBe(401);
    expect((await direct(officePort(), connection.cert, '/api/crm/session', { 'x-team': connection.id, cookie: robin.browser.cookie })).status).toBe(401);
    // The admin who did it stays signed in at the main computer.
    expect((await own('/api/crm/session')).statusCode).toBe(200);

    // With the new text, and after signing in again, everything works as before.
    const again = await joinedComputer(connection, 'RECEPTION');
    try {
      expect(again.door.finder.state).toBe('here');
      const back = await signInAt(world, again.base, robin);
      expect((await back.get('/api/crm/session')).status).toBe(200);
      expect((await world.core.office.view()).computers.map((one) => one.name)).toEqual(['RECEPTION']);
    } finally {
      await again.door.close();
    }
  }, 60_000);
});

/** Can a connection on this computer come from a second inner address? Then two computers can be told apart without a network. */
const SECOND = await new Promise<boolean>((done) => {
  const probe = createTcp((socket) => socket.destroy()).listen({ host: '127.0.0.1', port: 0 }, () => {
    const tried = tcpConnect({ host: '127.0.0.1', port: (probe.address() as { port: number }).port, localAddress: '127.0.0.2' });
    const end = (so: boolean): void => { tried.destroy(); probe.close(); done(so); };
    tried.once('connect', () => end(true)).once('error', () => end(false));
  });
});

describe('the limits of the office door', () => {
  const TEAM = 'team-0123456789abcdef';
  let certificate: OfficeCertificate;
  const doors: OfficeDoor[] = [];
  const sockets: Socket[] = [];
  beforeAll(async () => { certificate = await makeCertificate(); });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.destroy();
    for (const door of doors.splice(0)) await door.close();
  });

  /** A door of its own, with limits that a test can wait for. Whatever is not named stays out of the way. */
  async function doorWith(limits: Partial<DoorLimits>): Promise<{ door: OfficeDoor; port: number }> {
    const port = await freePort();
    const door = new OfficeDoor({
      pem: certificate.pem, teamId: TEAM, lets: () => true, hello: () => ({}), limits: { ...DOOR_LIMITS, greeting: 60_000, headers: 60_000, most: 500, mostFromOne: 500, few: 500, fewFromOne: 500, moment: 60_000, ...limits },
      handle: (_req, res) => { res.writeHead(200, { 'content-length': '2' }); res.end('ok'); },
    });
    doors.push(door);
    expect(await door.open([INNER], port)).toBe(port);
    return { door, port };
  }
  /** Resolves with how the connection ended: closed by the door within the time, or still open. */
  const fate = (socket: Socket, within: number): Promise<'closed' | 'open'> => new Promise((done) => {
    if (socket.destroyed) { done('closed'); return; }
    const timer = setTimeout(() => done('open'), within);
    socket.once('close', () => { clearTimeout(timer); done('closed'); });
  });
  /** A connection that says nothing at all. */
  async function silent(port: number, from = '127.0.0.1'): Promise<Socket> {
    const socket = tcpConnect({ host: '127.0.0.1', port, localAddress: from });
    socket.on('error', () => undefined);
    sockets.push(socket);
    // The door may have put it out already: that is an answer too.
    await Promise.race([once(socket, 'connect'), once(socket, 'close')]).catch(() => undefined);
    return socket;
  }
  /** One request with the id of the team on a connection that stays open. True: it was answered. */
  function ask(socket: TLSSocket): Promise<boolean> {
    return new Promise((done) => {
      let got = '';
      const end = (so: boolean): void => { clearTimeout(timer); socket.off('data', read); socket.off('close', gone); done(so); };
      const read = (part: Buffer): void => { got += String(part); if (got.startsWith('HTTP/1.1 200') && got.endsWith('ok')) end(true); };
      const gone = (): void => end(false);
      const timer = setTimeout(end, 5000, false);
      socket.on('data', read).once('close', gone);
      if (socket.destroyed) { end(false); return; }
      socket.write(`GET /x HTTP/1.1\r\nhost: 127.0.0.1:4620\r\nx-team: ${TEAM}\r\n\r\n`);
    });
  }
  /** A computer of the team: it has greeted and shown the id. Null: the door did not let it in. */
  async function known(port: number, from = '127.0.0.1'): Promise<TLSSocket | null> {
    // The address it comes from is an option of the connection underneath.
    const socket = tlsConnect({ host: '127.0.0.1', port, localAddress: from, ...trustOnly(certificate.cert) } as ConnectionOptions);
    socket.on('error', () => undefined);
    sockets.push(socket);
    await Promise.race([once(socket, 'secureConnect'), once(socket, 'close')]).catch(() => undefined);
    return !socket.destroyed && await ask(socket) ? socket : null;
  }

  it('ends a connection that has greeted and then says nothing, or lets its request drip in', async () => {
    const { door, port } = await doorWith({ headers: 800, check: 200 });
    const from = performance.now();
    const quiet = tlsConnect({ host: '127.0.0.1', port, ...trustOnly(certificate.cert) }), dripping = tlsConnect({ host: '127.0.0.1', port, ...trustOnly(certificate.cert) });
    for (const socket of [quiet, dripping]) { socket.on('error', () => undefined); sockets.push(socket); }
    await Promise.all([once(quiet, 'secureConnect'), once(dripping, 'secureConnect')]);
    // Neither needs the id of the team for this, or anything else that only the team has.
    dripping.write('GET /x HTTP/1.1\r\nhost: 127.0.0.1:4620\r\nx-slow: ');
    const drip = setInterval(() => { if (!dripping.destroyed) dripping.write('a'); }, 100);
    try {
      expect(await Promise.all([fate(quiet, 8000), fate(dripping, 8000)])).toEqual(['closed', 'closed']);
    } finally {
      clearInterval(drip);
    }
    expect(performance.now() - from).toBeGreaterThan(700);
    await until(() => door.openConnections === 0);
    // A computer of the team that waits between two requests is not meant: its connection stays.
    const kept = (await known(port))!;
    await wait(1500);
    expect(await ask(kept)).toBe(true);
  }, 30_000);

  it('gives the greeting of TLS only so long', async () => {
    const { door, port } = await doorWith({ greeting: 600 });
    const from = performance.now();
    const never = await silent(port);
    expect(await fate(never, 6000)).toBe('closed');
    expect(performance.now() - from).toBeGreaterThan(500);
    await until(() => door.openConnections === 0);
    // With time enough, the same connection stays until it is its turn for another reason.
    const patient = await doorWith({});
    expect(await fate(await silent(patient.port), 1500)).toBe('open');
  }, 30_000);

  it('lets one computer hold only so many connections, and the others still get in', async () => {
    // Nothing else ends these connections: neither the time for the greeting nor the room for strangers.
    const { door, port } = await doorWith({ mostFromOne: 6 });
    const held = await Promise.all(Array.from({ length: 6 }, () => known(port)));
    expect(held.every((one) => one !== null)).toBe(true);
    expect([door.openConnections, door.strangers]).toEqual([6, 0]);
    // One more from the same computer is put out at once, and nobody of the six with it.
    expect(await fate(await silent(port), 1500)).toBe('closed');
    expect(await known(port)).toBeNull();
    expect(door.openConnections).toBe(6);
    for (const one of held) expect(await ask(one!)).toBe(true);
    // When one of them ends, there is room again.
    held[0]!.destroy();
    await until(() => door.openConnections === 5);
    expect(await known(port)).not.toBeNull();
  }, 30_000);

  it.skipIf(!SECOND)('counts each computer by itself, and holds only so many connections in all', async () => {
    const one = await doorWith({ mostFromOne: 3 });
    for (let i = 0; i < 3; i++) expect(await known(one.port)).not.toBeNull();
    expect(await known(one.port)).toBeNull();
    // Another computer is not kept out by the first one.
    for (let i = 0; i < 3; i++) expect(await known(one.port, '127.0.0.2')).not.toBeNull();
    expect(await known(one.port, '127.0.0.2')).toBeNull();
    expect(one.door.openConnections).toBe(6);

    const all = await doorWith({ most: 6 });
    const held = [...await Promise.all(Array.from({ length: 3 }, () => known(all.port))), ...await Promise.all(Array.from({ length: 3 }, () => known(all.port, '127.0.0.2')))];
    expect(held.every((socket) => socket !== null)).toBe(true);
    expect(await fate(await silent(all.port), 1500)).toBe('closed');
    expect(await known(all.port, '127.0.0.2')).toBeNull();
    expect(all.door.openConnections).toBe(6);
    for (const socket of held) expect(await ask(socket!)).toBe(true);
  }, 30_000);

  it('gives little room to connections that have not shown the id of the team: the oldest goes first, a computer of the team never', async () => {
    const { door, port } = await doorWith({ fewFromOne: 3, moment: 300 });
    const team = (await known(port))!;
    expect([door.openConnections, door.strangers]).toEqual([1, 0]);
    // Four at once: a page that opens many connections in one moment is not cut, each shows the id with its first request.
    const first = await Promise.all(Array.from({ length: 4 }, () => silent(port)));
    // The system takes a connection for the door; the door itself hears of it a moment later.
    await until(() => door.strangers === 4);
    expect(await Promise.all(first.map((socket) => fate(socket, 100)))).toEqual(['open', 'open', 'open', 'open']);
    // After a moment of silence they are strangers. The next one that comes puts the oldest out, down to the room strangers have.
    await wait(400);
    const next = await silent(port);
    await until(() => first[0]!.destroyed && first[1]!.destroyed);
    expect([first[2]!.destroyed, first[3]!.destroyed, next.destroyed]).toEqual([false, false, false]);
    expect(door.strangers).toBe(3);
    // However many come, and however long: the room stays small, and the computer of the team keeps its connection.
    for (let i = 0; i < 12; i++) { await silent(port); await wait(i % 4 === 3 ? 350 : 10); }
    await wait(350);
    await silent(port);
    await until(() => door.strangers <= 3);
    expect(door.openConnections).toBeLessThanOrEqual(4);
    expect(await ask(team)).toBe(true);
    // A stranger that shows the id is none any more.
    const late = tlsConnect({ host: '127.0.0.1', port, ...trustOnly(certificate.cert) });
    late.on('error', () => undefined);
    sockets.push(late);
    await once(late, 'secureConnect');
    const before = door.strangers;
    expect(await ask(late)).toBe(true);
    expect(door.strangers).toBe(before - 1);
  }, 30_000);

  it.skipIf(!SECOND)('gives strangers from all computers together only so much room', async () => {
    const { door, port } = await doorWith({ few: 4, moment: 300 });
    const here = [await silent(port), await silent(port)], there = [await silent(port, '127.0.0.2'), await silent(port, '127.0.0.2')];
    await wait(400);
    // From ten addresses or from one: the oldest of them all goes.
    await silent(port, '127.0.0.2');
    await until(() => here[0]!.destroyed);
    expect([here[1]!.destroyed, there[0]!.destroyed, there[1]!.destroyed]).toEqual([false, false, false]);
    expect(door.strangers).toBe(4);
  }, 30_000);

  it('puts a stranger out for a newcomer when the door is full, so that silence never keeps the team out', async () => {
    const { door, port } = await doorWith({ mostFromOne: 5 });
    // Five silent connections fill the room of one address, all of them only just come.
    const flood = await Promise.all(Array.from({ length: 5 }, () => silent(port)));
    await until(() => door.openConnections === 5);
    expect([door.openConnections, door.strangers]).toEqual([5, 5]);
    // A computer of the team behind the same address gets in at once.
    const team: TLSSocket[] = [];
    for (let i = 0; i < 5; i++) {
      const one = await known(port);
      expect(one, `connection ${i + 1}`).not.toBeNull();
      team.push(one!);
    }
    expect(flood.every((socket) => socket.destroyed)).toBe(true);
    expect([door.openConnections, door.strangers]).toEqual([5, 0]);
    // Now the room is full of the team itself: nobody of them is put out for anybody.
    expect(await fate(await silent(port), 1500)).toBe('closed');
    for (const one of team) expect(await ask(one)).toBe(true);
  }, 30_000);

  it.skipIf(!SECOND)('does the same when the whole door is full', async () => {
    const { door, port } = await doorWith({ most: 4 });
    const flood = [await silent(port), await silent(port, '127.0.0.2'), await silent(port), await silent(port, '127.0.0.2')];
    const team = await known(port, '127.0.0.2');
    expect(team).not.toBeNull();
    // The oldest of all strangers went, whichever address it came from.
    expect(flood.map((socket) => socket.destroyed)).toEqual([true, false, false, false]);
    expect([door.openConnections, door.strangers]).toEqual([4, 3]);
  }, 30_000);
});

describe('what the small door of a joined computer sends on, seen by the main computer', () => {
  const TEAM = 'team-0123456789abcdef';
  let main: HttpsServer;
  let computer: Awaited<ReturnType<typeof joinedComputer>>;
  const got: { readonly method: string; readonly url: string; readonly headers: IncomingMessage['headers']; readonly again: boolean }[] = [];
  const used = new WeakSet<object>();
  /** The next request that comes on a connection that was used before is cut off without an answer: the other side closed it at that very moment. */
  let cutNext = false;

  beforeAll(async () => {
    const certificate = await makeCertificate();
    let port = 0;
    // Not the office door, which strips and refuses a few things itself: a server that shows exactly what arrives.
    main = createHttps({ key: certificate.pem, cert: certificate.pem, minVersion: 'TLSv1.3' }, (req, res) => {
      if (req.url === HELLO_PATH) { res.setHeader('connection', 'close'); res.end(JSON.stringify({ ok: true, app: 'sales-suite', version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1'], port })); return; }
      const again = used.has(req.socket);
      used.add(req.socket);
      got.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, again });
      if (cutNext && again) { cutNext = false; req.socket.destroy(); return; }
      req.resume().on('end', () => {
        res.writeHead(200, [['Content-Type', 'application/json'], ['Proxy-Authenticate', 'Basic realm="main"'], ['Keep-Alive', 'timeout=1234'], ['X-Of-The-Answer', 'kept']] as never);
        res.end('{"ok":true}');
      });
    }).listen({ host: '127.0.0.1', port: 0 });
    await once(main, 'listening');
    port = (main.address() as { port: number }).port;
    computer = await joinedComputer({ v: 1, id: TEAM, cert: certificate.cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port, program: '1.0.0' }, 'RECEPTION');
  });
  afterAll(async () => {
    await computer?.door.close();
    main?.closeAllConnections();
    main?.close();
  });

  /** By hand: `fetch` would not let a test set these headers, and hides some of the answer's. */
  const raw = (lines: readonly string[]) => new Promise<string>((done, failed) => {
    const socket = tcpConnect(computer.port, '127.0.0.1');
    let text = '';
    socket.on('data', (part) => { text += String(part); }).on('error', failed).on('close', () => done(text));
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  });

  it('sends on nothing that only counts on this computer or on one connection, in either direction', async () => {
    got.length = 0;
    const answer = await raw([
      'GET /x HTTP/1.1', `host: 127.0.0.1:${computer.port}`, 'connection: close, x-named-in-connection', 'proxy-authorization: Basic c2VjcmV0', 'proxy-connection: keep-alive', 'te: trailers', 'keep-alive: timeout=77',
      'x-desktop-token: token-of-the-joined-desktop', 'x-team: made-up', 'x-computer: made-up', 'cookie: sales-suite-session=abc', 'x-of-the-page: kept',
    ]);
    expect(answer).toMatch(/^HTTP\/1\.1 200 /);
    expect(got).toHaveLength(1);
    const { headers } = got[0]!;
    // The token that stops this computer's own program never leaves it.
    expect(headers['x-desktop-token']).toBeUndefined();
    for (const name of ['proxy-authorization', 'proxy-connection', 'te', 'keep-alive']) expect(headers[name], name).toBeUndefined();
    expect(headers['connection']).not.toContain('close');
    expect(headers).toMatchObject({ host: '127.0.0.1:4620', 'x-team': TEAM, 'x-computer': 'RECEPTION', cookie: 'sales-suite-session=abc', 'x-of-the-page': 'kept' });
    // And back: what the main computer said about its own connection is not said about this one.
    expect(answer).toMatch(/x-of-the-answer: kept/i);
    expect(answer).not.toMatch(/proxy-authenticate/i);
    expect(answer).not.toMatch(/timeout=1234/);
  });

  it('keeps a connection to the main computer for the next request, instead of greeting anew each time', async () => {
    got.length = 0;
    for (let i = 0; i < 4; i++) {
      expect(await (await fetch(`${computer.base}/one-after-the-other`)).text()).toBe('{"ok":true}');
      await wait(50);
    }
    expect(got.map((one) => one.again)).toEqual([expect.any(Boolean), true, true, true]);
  });

  it('answers nothing that was passed on to it, and asks the main computer nothing for it', async () => {
    got.length = 0;
    for (const header of ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'via', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip']) {
      const answer = await raw(['GET /api/crm/session HTTP/1.1', `host: 127.0.0.1:${computer.port}`, 'connection: close', `${header}: 203.0.113.9`]);
      expect(answer, header).toMatch(/^HTTP\/1\.1 403 /);
      expect(answer, header).toContain('This program answers only to this computer itself.');
    }
    expect(got).toEqual([]);
  });

  it('never sends twice what changes something, when a connection breaks at the moment it is used again', async () => {
    /** One question that is answered whole, so that its connection is kept for the next request. Then the main computer closes exactly that one. */
    const breakTheNext = async (): Promise<void> => {
      const warm = await fetch(`${computer.base}/warm`);
      expect([warm.status, await warm.text()]).toEqual([200, '{"ok":true}']);
      await wait(100);
      got.length = 0;
      cutNext = true;
    };
    await breakTheNext();
    const saved = await fetch(`${computer.base}/save`, { method: 'POST', body: 'a record' });
    // The page is told that it did not work, and decides itself. The main computer saw the request once.
    expect(saved.status).toBe(503);
    expect(got.filter((one) => one.url === '/save').map((one) => [one.method, one.again])).toEqual([['POST', true]]);
    for (const method of ['PUT', 'PATCH', 'DELETE']) {
      await breakTheNext();
      expect((await fetch(`${computer.base}/change`, { method })).status, method).toBe(503);
      expect(got.filter((one) => one.url === '/change').map((one) => one.again), method).toEqual([true]);
    }
    // A question changes nothing: it is asked once more, on a new connection, and the page notices nothing.
    await breakTheNext();
    expect((await fetch(`${computer.base}/read`)).status).toBe(200);
    expect(got.filter((one) => one.url === '/read').map((one) => one.again)).toEqual([true, false]);
    await until(() => computer.door.finder.state === 'here');
  }, 30_000);
});

describe('a computer that takes the address of the main computer while it still counts as there', () => {
  it('gets no request and no word, whatever the small door was about to send', async () => {
    const TEAM = 'team-0123456789abcdef';
    const [right, wrong] = [await makeCertificate(), await makeCertificate()];
    const port = await freePort();
    let reached = 0;
    const taken: Buffer[] = [];
    const serve = (pem: string, count: boolean): HttpsServer => createHttps({ key: pem, cert: pem, minVersion: 'TLSv1.3' }, (req, res) => {
      if (count) reached += 1;
      if (req.url === HELLO_PATH) { res.setHeader('connection', 'close'); res.end(JSON.stringify({ ok: true, app: 'sales-suite', version: '1.0.0', name: 'FRONT-DESK', at: ['127.0.0.1'], port })); return; }
      req.on('data', (part: Buffer) => { if (count) taken.push(part); }).on('end', () => res.end('{"ok":true}'));
    });
    const main = serve(right.pem, false).listen({ host: '127.0.0.1', port });
    await once(main, 'listening');
    const own = await freePort(), file = joinPath(folder, `joined-${own}.json`);
    const joined: Joined = { v: 1, id: TEAM, cert: right.cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port, program: '1.0.0' };
    writeJoined(file, joined);
    // It looks for the main computer once a minute only: for the whole of this test it believes that it is there.
    const small = createJoinDoor({ port: own, joinedFile: file, desktopToken: null, aiCommand: null, joined, computer: 'RECEPTION', finder: { every: 60_000, ownAddresses: () => [] } });
    await small.listen();
    let impostor: HttpsServer | null = null;
    try {
      expect(small.finder.state).toBe('here');
      expect((await fetch(`http://127.0.0.1:${own}/api/crm/session`)).status).toBe(200);
      // The real one goes, and another computer answers at its address: the same team, the same name, another key.
      main.closeAllConnections();
      main.close();
      await once(main, 'close');
      impostor = serve(wrong.pem, true).listen({ host: '127.0.0.1', port });
      await once(impostor, 'listening');
      expect(small.finder.place).toEqual({ host: '127.0.0.1', port });
      const sent = await fetch(`http://127.0.0.1:${own}/api/crm/records/Lead`, { method: 'POST', body: JSON.stringify({ values: { LastName: 'KNOWN-SECRET-TEXT' } }), headers: { 'content-type': 'application/json', cookie: 'sales-suite-session=KNOWN-SECRET-COOKIE', origin: `http://127.0.0.1:${own}` } });
      expect(sent.status).toBe(503);
      expect((await fetch(`http://127.0.0.1:${own}/api/crm/session`, { headers: { cookie: 'sales-suite-session=KNOWN-SECRET-COOKIE' } })).status).toBe(503);
      await wait(300);
      // No greeting was finished with it, so it was asked nothing and read nothing.
      expect(reached).toBe(0);
      expect(Buffer.concat(taken).length).toBe(0);
    } finally {
      await small.close();
      impostor?.closeAllConnections();
      impostor?.close();
      main.close();
    }
  }, 30_000);
});

describe('the page for a main computer that does not answer', () => {
  it('says what is known, and more the longer it lasts', () => {
    const lines = (awayFor: number, other = false, platform: NodeJS.Platform = 'win32') => awayWords('FRONT-DESK', awayFor, other, platform).lines;
    expect(awayWords('FRONT-DESK', 0, false, 'win32')).toEqual({ title: "The main computer FRONT-DESK doesn't answer.", lines: ["It is off or asleep, or Sales Suite isn't open there. This page goes on by itself as soon as it is back."] });
    expect(lines(120_000)).toHaveLength(2);
    expect(lines(120_000)[1]).toContain('Both computers have to be in the same network.');
    // After ten minutes: the team may have moved, and only the admin knows where to.
    expect(lines(600_000)).toHaveLength(4);
    expect(lines(120_000)[1]).toContain('look there under Settings, Office, whether others can reach it');
    expect(lines(600_000)[2]).toBe('If your team has moved to a new main computer or to a server, your admin tells you. For a new main computer you get a new text: choose File, Leave the team, then File, Join a team. A server you open in your browser.');
    // And its address may have changed: a new text from the admin has the new one. The menu entry is named, so that somebody finds it.
    expect(lines(599_000)).not.toContain(NEW_TEXT_WORDS);
    expect(lines(600_000)[3]).toBe(NEW_TEXT_WORDS);
    expect(NEW_TEXT_WORDS).toBe('If its address has changed, ask your admin for a new text: File, "New text from the admin…".');
    // In a network that Windows calls public and that is not searched, both are said at once: how to change that, and the way without it.
    expect(awayWords('FRONT-DESK', 0, false, 'win32', true, true).lines).toEqual([lines(0)[0], PUBLIC_NETWORK_WORDS, NEW_TEXT_WORDS]);
    expect(PUBLIC_NETWORK_WORDS).toContain('Windows Settings, Network & internet, your connection, Private network');
    expect(awayPage('FRONT-DESK', 0, false, 'win32', true, true)).toContain('New text from the admin…');
    expect(awayPage('FRONT-DESK', 0, false, 'win32', true)).not.toContain('New text from the admin…');
    expect(lines(0, true).at(-1)).toContain('but it is not the main computer of your team');
    expect(lines(0, false, 'darwin').at(-1)).toContain('Local Network');
  });

  it('says that this computer itself has no network, when that is what is the matter', async () => {
    expect(awayWords('FRONT-DESK', 700_000, true, 'darwin', false)).toEqual({ title: "This computer isn't connected to a network.", lines: ["So it can't reach the main computer FRONT-DESK. This page goes on by itself as soon as the network is back."] });
    const page = awayPage('FRONT-<DESK>', 0, false, 'win32', false);
    expect(page).toContain("<h1 role=\"status\">This computer isn't connected to a network.</h1>");
    expect(page).toContain('FRONT-&lt;DESK&gt;');
    expect(page).not.toMatch(/<script/i);
    // The small door asks its own computer, at the moment the page is wanted.
    const { cert } = await makeCertificate();
    const nowhere = { v: 1, id: 'team-0123456789abcdef', cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port: await freePort(), program: '1.0.0' } as const;
    let connected = false;
    const alone = await joinedComputer(nowhere, 'RECEPTION', { connected: () => connected });
    try {
      const first = await fetch(`${alone.base}/sales`);
      expect([first.status, await first.text()]).toEqual([503, expect.stringContaining("This computer isn't connected to a network.")]);
      connected = true;
      expect(await (await fetch(`${alone.base}/sales`)).text()).toContain("The main computer FRONT-DESK doesn't answer.");
    } finally {
      await alone.door.close();
    }
  }, 30_000);
});

describe('the two doors by themselves', () => {
  let certificate: OfficeCertificate;
  let door: OfficeDoor;
  let port: number;
  let computer: Awaited<ReturnType<typeof joinedComputer>>;
  const TEAM = 'team-0123456789abcdef';
  let gone = 0;
  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.url === '/wait') { req.socket.once('close', () => { gone += 1; }); return; }
    if (req.url === '/stream') { res.write('one'); setTimeout(() => res.end('two'), 400); return; }
    if (req.url === '/cut') { res.writeHead(200, { 'content-length': '1000' }); res.write('half of it'); setTimeout(() => req.socket.destroy(), 100); return; }
    if (req.url === '/cookies') { res.writeHead(200, [['Set-Cookie', 'a=1; Path=/'], ['Set-Cookie', 'b=2; Path=/'], ['Connection', 'keep-alive'], ['Keep-Alive', 'timeout=5']] as never); res.end('ok'); return; }
    let bytes = 0;
    req.on('data', (part: Buffer) => { bytes += part.length; }).on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ bytes, headers: req.headers, protocol: (req.socket as import('node:tls').TLSSocket).getProtocol(), from: req.socket.remoteAddress }));
    });
  };

  beforeAll(async () => {
    certificate = await makeCertificate();
    port = await freePort();
    door = new OfficeDoor({ pem: certificate.pem, teamId: TEAM, lets: () => true, handle, hello: () => ({ ok: true, app: 'sales-suite', version: '9.9.9', name: 'FRONT-DESK', at: ['127.0.0.1'], port }) });
    expect(await door.open([INNER], port)).toBe(port);
    computer = await joinedComputer({ v: 1, id: TEAM, cert: certificate.cert, at: ['127.0.0.1'], name: 'FRONT-DESK', port, program: '1.0.0' }, 'RECEPTION');
  });
  afterAll(async () => {
    await computer?.door.close();
    await door?.close();
  });

  it('passes on what the page sent, and nothing that only counts on one computer', async () => {
    const answer = await fetch(`${computer.base}/a?q=1`, { method: 'POST', body: 'hello', headers: { origin: computer.base, cookie: 'sales-suite-session=abc', authorization: 'Bearer key-of-an-ai', 'x-ai': '1', 'x-desktop-token': 'token-of-the-joined-desktop', 'x-team': 'made-up', 'x-computer': 'made-up', 'x-by-itself': '1' } });
    const { headers, bytes, protocol } = await answer.json() as { headers: Record<string, string>; bytes: number; protocol: string };
    expect(protocol).toBe('TLSv1.3');
    expect(bytes).toBe(5);
    expect(headers).toMatchObject({ host: '127.0.0.1:4620', origin: 'http://127.0.0.1:4620', cookie: 'sales-suite-session=abc', authorization: 'Bearer key-of-an-ai', 'x-ai': '1', 'x-team': TEAM, 'x-computer': 'RECEPTION', 'x-by-itself': '1' });
    expect(headers['x-desktop-token']).toBeUndefined();
    expect(Object.keys(headers).filter((name) => name.startsWith('x-forwarded') || name === 'forwarded' || name === 'via')).toEqual([]);
  });

  it('carries large and chunked uploads, an answer in parts, and two cookies as two', async () => {
    const big = Buffer.alloc(9_000_000, 1);
    expect((await (await fetch(`${computer.base}/up`, { method: 'POST', body: big })).json() as { bytes: number }).bytes).toBe(big.length);
    const chunked = await (await fetch(`${computer.base}/up`, { method: 'POST', body: new Blob(['abc']).stream(), duplex: 'half' } as RequestInit)).json() as { bytes: number; headers: Record<string, string> };
    expect([chunked.bytes, chunked.headers['transfer-encoding']]).toEqual([3, 'chunked']);
    const stream = await fetch(`${computer.base}/stream`), reader = stream.body!.getReader(), from = performance.now();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('one');
    expect(performance.now() - from).toBeLessThan(300);
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('two');
    const cookies = await fetch(`${computer.base}/cookies`);
    expect(cookies.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(cookies.headers.get('keep-alive')).not.toBe('timeout=5');
  });

  it('ends a request at the main computer when the page goes away, and never shows half an answer as a whole one', async () => {
    const stop = new AbortController();
    const asked = fetch(`${computer.base}/wait`, { signal: stop.signal }).catch(() => 'cut');
    await wait(300);
    stop.abort();
    expect(await asked).toBe('cut');
    await until(() => gone === 1);
    const half = await fetch(`${computer.base}/cut`);
    await expect(half.text()).rejects.toThrow();
  });

  it('strips at the office door what only the desktop program of the main computer may send, and cleans the name', async () => {
    const answer = JSON.parse((await direct(port, certificate.cert, '/x', { 'x-team': TEAM, 'x-desktop-token': 'stolen', 'x-computer': '  <b>RECEPTION\u00e9\u00ff</b>  ' })).text) as { headers: Record<string, string> };
    expect(answer.headers['x-desktop-token']).toBeUndefined();
    expect(answer.headers['x-computer']).toBe('<b>RECEPTION</b>');
    expect(answer.headers['x-team']).toBe(TEAM);
  });

  it('believes no other certificate, whatever the computer itself trusts', async () => {
    const other = await makeCertificate();
    await expect(direct(port, other.cert, '/x', { 'x-team': TEAM })).rejects.toThrow();
    // Without the name in the certificate nothing is believed either.
    const { ca } = trustOnly(certificate.cert);
    const nameless = httpsRequest({ host: '127.0.0.1', port, ca, agent: false, path: '/x' });
    const [error] = await once(nameless, 'error') as [NodeJS.ErrnoException];
    expect(error.code).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    nameless.destroy();
  });

  it('holds fifty connections of one computer as it comes, and no more', async () => {
    expect(DOOR_LIMITS).toMatchObject({ greeting: 10_000, headers: 20_000, most: 500, mostFromOne: 50, few: 100, fewFromOne: 10 });
    // Fifty-five that say nothing, one after the other. The joined computer keeps a connection or two of its own meanwhile.
    const held: Socket[] = [];
    for (let i = 0; i < 55; i++) {
      const socket = tcpConnect(port, '127.0.0.1');
      socket.on('error', () => undefined);
      held.push(socket);
      await Promise.race([once(socket, 'connect'), once(socket, 'close')]).catch(() => undefined);
      expect(door.openConnections).toBeLessThanOrEqual(50);
    }
    // The door was full of strangers who had only just come: the oldest of them went for each newcomer.
    await until(() => held.filter((socket) => socket.destroyed).length >= 5);
    expect(held.slice(-5).every((socket) => !socket.destroyed)).toBe(true);
    // And the team gets in all the same, through the joined computer and by itself.
    expect((await fetch(`${computer.base}/x`)).status).toBe(200);
    expect((await direct(port, certificate.cert, '/x', { 'x-team': TEAM })).status).toBe(200);
    expect(door.openConnections).toBeLessThanOrEqual(50);
    for (const socket of held) socket.destroy();
    await until(() => door.openConnections < 10);
  });

  it('tells the joined computer when the main computer runs a newer version', async () => {
    await until(() => computer.door.finder.hello !== null);
    expect(await (await fetch(`${computer.base}/api/health`)).json()).toMatchObject({ main: 'here', mainVersion: '9.9.9' });
    expect(readJoined(computer.file)).toMatchObject({ program: '9.9.9' });
  });

  it('opens on no address that was not given, and closes with everything that is open', async () => {
    const second = new OfficeDoor({ pem: certificate.pem, teamId: TEAM, handle, hello: () => ({}) });
    expect(await second.open([])).toBeNull();
    expect(second.port).toBeNull();
    // Without the rule of a test, this computer's inner address is no network: whoever connects from it is dropped before TLS.
    const strict = await freePort();
    expect(await second.open([INNER], strict)).toBe(strict);
    await expect(direct(strict, certificate.cert, '/x', { 'x-team': TEAM })).rejects.toThrow();
    await second.close();
    const asked = fetch(`${computer.base}/wait`).then((answer) => answer.status, () => 'cut');
    await wait(300);
    const from = performance.now();
    await door.close();
    expect(performance.now() - from).toBeLessThan(500);
    expect(door.openConnections).toBe(0);
    expect(['cut', 503]).toContain(await asked);
  });
});
