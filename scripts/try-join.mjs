// Tries the built program of a computer that joined a team: `node server.mjs join-text` and `node server.mjs join`,
// each as its own program. Everything stays on 127.0.0.1, and no Docker is needed. Needs `npm run build:server` first.
// First against a door with nothing behind it, which shows what a joined computer sends and what it does with a false
// main computer. Then against the real program with a team: a person turns the team on, invites somebody, and that
// person takes the invitation and signs in through the built program, as at a real second computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { addPerson, Browser, nextCode, signIn, stepOf, takeInvitation, turnOn } from './office-machines/person.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(root, 'dist', 'server', 'server.mjs'))) throw new Error('Run `npm run build:server` first.');

// A person's name can have a space and an accent in it, and with it every path.
const folder = mkdtempSync(join(tmpdir(), 'Sales Süite join '));
cpSync(join(root, 'dist', 'server'), join(folder, 'server'), { recursive: true });
const serverFile = join(folder, 'server', 'server.mjs');
const joinedFile = join(folder, 'joined.json');
const TOKEN = 'made-up-desktop-token';
const KNOWN = 'a-known-text-of-the-team-4711';

const freePort = () => new Promise((done, failed) => {
  const probe = createServer();
  probe.once('error', failed);
  probe.listen({ host: '127.0.0.1', port: 0 }, () => { const { port } = probe.address(); probe.close(() => done(port)); });
});

// The two programs that stand in for a main computer, built like the server. The one with the real program needs the
// packages of this folder and the files the server reads while it runs, so it is built into dist.
const tries = join(root, 'dist', 'office-try');
rmSync(tries, { recursive: true, force: true });
mkdirSync(tries, { recursive: true });
for (const name of ['door-only', 'machine']) {
  await build({
    absWorkingDir: root, entryPoints: [`scripts/office-machines/${name}.ts`], outfile: join(tries, `${name}.mjs`), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning',
    define: { SALES_SUITE_VERSION: JSON.stringify('1.0.0') }, external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'pg-native'],
    banner: { js: "import { createRequire as createRequireHere } from 'node:module';\nconst require = createRequireHere(import.meta.url);" },
  });
}
for (const part of ['migrations', 'seed']) cpSync(join(root, 'dist', 'server', part), join(tries, part), { recursive: true });
const doorOnly = join(tries, 'door-only.mjs');

const children = new Set();
function start(file, words, env = {}) {
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const child = spawn(process.execPath, [file, ...words], { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], env: { ...(PATH && { PATH }), ...(SystemRoot && { SystemRoot, TEMP, TMP }), ...env } });
  const run = { child, out: '', lines: [], waiting: [], ended: new Promise((done) => child.once('exit', (code, signal) => { children.delete(child); done(code ?? signal); })) };
  children.add(child);
  let rest = '';
  child.stdout.on('data', (part) => {
    run.out += part;
    rest += part;
    for (let at = rest.indexOf('\n'); at >= 0; at = rest.indexOf('\n')) {
      const line = rest.slice(0, at).trim();
      rest = rest.slice(at + 1);
      if (!line) continue;
      const waiting = run.waiting.shift();
      if (waiting) waiting(line); else run.lines.push(line);
    }
  });
  child.stderr.on('data', (part) => { run.out += part; });
  run.line = () => new Promise((done, failed) => {
    const line = run.lines.shift();
    if (line !== undefined) { done(JSON.parse(line)); return; }
    const late = setTimeout(() => failed(new Error(`No line in time:\n${run.out}`)), 30_000);
    run.waiting.push((text) => { clearTimeout(late); done(JSON.parse(text)); });
  });
  run.tell = (word) => { child.stdin.write(`${word}\n`); return run.line(); };
  return run;
}

/** One request to the small door. `fetch` doesn't let anybody set some of these headers. */
const ask = (port, path, { method = 'GET', headers = {}, body } = {}) => new Promise((done, failed) => {
  const out = request({ host: '127.0.0.1', port, path, method, headers: { ...(body !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }), ...headers } }, (back) => {
    let text = '';
    back.setEncoding('utf8');
    back.on('data', (part) => { text += part; });
    back.on('end', () => done({ status: back.statusCode, headers: back.headers, text, json: () => JSON.parse(text) }));
    back.on('aborted', () => done({ status: back.statusCode, headers: back.headers, text, cut: true }));
    back.on('error', () => done({ status: back.statusCode, headers: back.headers, text, cut: true }));
  });
  out.on('error', failed);
  out.end(body);
});

async function until(what, check, limit = 60_000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await check().catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited in vain for: ${what}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}

const done = [];
const step = (text) => { done.push(text); console.log(`ok  ${text}`); };

try {
  const TEAM = 'team-id-0123456789abcdef';
  const doorPort = await freePort(), pagePort = await freePort();
  const main = start(doorOnly, [TEAM, 'FRONT-DESK', String(doorPort)]);
  const { text, port } = await main.line();
  assert.equal(port, doorPort);

  // The text: a cut one, one that isn't ours, and the right one.
  const giveText = async (given, file = joinedFile) => {
    const run = start(serverFile, ['join-text', file]);
    run.child.stdin.end(given);
    const answer = await run.line();
    assert.equal(await run.ended, 0);
    return answer;
  };
  const cut = await giveText(text.slice(0, text.length - 40));
  assert.equal(cut.ok, false);
  assert.equal(cut.message, "Part of this text is missing or changed. Copy it again, from the first sign to the last.");
  assert.equal(existsSync(joinedFile), false);
  const other = await giveText('Hello, here is the text you asked for.');
  assert.equal(other.ok, false);
  step('join-text refuses a cut text and a text that is not ours, and writes nothing');

  const inMail = `Hi,\r\nhere it is:\r\n\r\n> ${text.split('\n').join('\r\n> ')}\r\n\r\nBest`;
  const right = await giveText(inMail);
  assert.deepEqual(right, { ok: true, name: 'FRONT-DESK', once: 'one-time-token-1234' });
  const written = readFileSync(joinedFile, 'utf8');
  assert.equal(written.includes('one-time-token-1234'), false, 'the one-time token is never written down');
  assert.equal(JSON.parse(written).id, TEAM);
  step('join-text reads the text out of a quoted e-mail, writes the file without the one-time token, and answers with it');

  // The joined program.
  const env = { PORT: String(pagePort), JOINED_FILE: joinedFile, DESKTOP_TOKEN: TOKEN };
  let joined = start(serverFile, ['join'], env);
  const health = await until('the main computer to be found', async () => { const answer = (await ask(pagePort, '/api/health')).json(); return answer.main === 'here' ? answer : null; });
  assert.deepEqual({ ...health, version: 'x' }, { ok: true, app: 'sales-suite', version: 'x', busy: false, busyText: null, joined: true, main: 'here', mainName: 'FRONT-DESK', mainVersion: '9.9.9' });
  step('join answers /api/health itself and has found the main computer');

  const posted = await ask(pagePort, '/api/crm/records?x=1', { method: 'POST', body: JSON.stringify({ LastName: 'Example' }), headers: { host: `127.0.0.1:${pagePort}`, origin: `http://127.0.0.1:${pagePort}`, cookie: 'session=abc', 'x-desktop-token': TOKEN } });
  assert.equal(posted.status, 201);
  const reached = posted.json();
  assert.equal(reached.method, 'POST');
  assert.equal(reached.url, '/api/crm/records?x=1');
  assert.equal(reached.body, JSON.stringify({ LastName: 'Example' }));
  assert.equal(reached.headers['x-team'], TEAM);
  assert.equal(reached.headers.host, '127.0.0.1:4620');
  assert.equal(reached.headers.origin, 'http://127.0.0.1:4620');
  assert.equal(reached.headers.cookie, 'session=abc');
  assert.equal('x-desktop-token' in reached.headers, false, 'the token of this computer never reaches the main computer');
  assert.equal(typeof reached.headers['x-computer'], 'string');
  assert.equal(reached.seen.length, 1);
  assert.match(String(posted.headers['set-cookie']), /session=abc/);
  step('a request with a body goes through to the main computer and its answer comes back, cookie included');

  assert.equal((await ask(pagePort, '/api/crm/records', { headers: { 'x-forwarded-for': '203.0.113.9' } })).status, 403);
  assert.equal((await ask(pagePort, '/api/crm/records', { headers: { host: 'example.com' } })).status, 403);
  assert.equal((await ask(pagePort, '/api/crm/records', { headers: { origin: 'https://example.com' } })).status, 403);
  assert.equal((await ask(pagePort, '/api/shutdown', { method: 'POST' })).status, 403);
  assert.equal((await ask(pagePort, '/api/shutdown', { method: 'POST', headers: { 'x-desktop-token': 'wrong' } })).status, 403);
  step('the small door refuses a proxy header, another host, another origin, and a stop without its own token');

  const half = await ask(pagePort, '/api/cut');
  assert.equal(half.cut, true, 'an answer that breaks off is not shown as a whole one');
  step('a cut answer of the main computer breaks off at the page too');

  // Off and on.
  await main.tell('close');
  await until('the main computer to count as away', async () => (await ask(pagePort, '/api/health')).json().main === 'away');
  const api = await ask(pagePort, '/api/crm/records');
  assert.equal(api.status, 503);
  assert.match(api.json().message, /FRONT-DESK does not answer/);
  const page = await ask(pagePort, '/');
  assert.equal(page.status, 503);
  assert.match(page.text, /The main computer FRONT-DESK doesn(&#39;|')t answer\./);
  assert.equal(page.text.includes('<script'), false);
  step('main computer off: the pages of the program say so (503), and health still answers');

  await main.tell('open');
  await until('the main computer to be found again', async () => (await ask(pagePort, '/api/health')).json().main === 'here');
  assert.equal((await ask(pagePort, '/')).status, 200);
  step('main computer on again: found again without doing anything');

  // A false main computer: the same id, name, address and port, another certificate.
  await main.tell('close');
  const falseMain = start(doorOnly, [TEAM, 'FRONT-DESK', String(doorPort), join(folder, 'reached-false.txt')]);
  assert.equal((await falseMain.line()).port, doorPort);
  await until('the false main computer to be refused', async () => (await ask(pagePort, '/api/health')).json().main === 'away');
  await new Promise((r) => setTimeout(r, 12_000));
  assert.equal((await ask(pagePort, '/api/health')).json().main, 'away');
  const refused = await ask(pagePort, '/api/crm/records', { method: 'POST', body: JSON.stringify({ password: KNOWN }) });
  assert.equal(refused.status, 503);
  assert.equal(refused.text.includes(KNOWN), false);
  assert.equal(readFileSync(join(folder, 'reached-false.txt'), { encoding: 'utf8', flag: 'a+' }), '', 'nothing reached the false main computer');
  const told = await ask(pagePort, '/');
  assert.match(told.text, /Something answers at its last address, but it is not the main computer of your team/);
  step('a false main computer with the same id, name, address and port but another certificate gets no request, and the page says something else answers');
  falseMain.child.stdin.write('end\n');
  await falseMain.ended;
  await main.tell('open');
  await until('the right main computer to be found again', async () => (await ask(pagePort, '/api/health')).json().main === 'here');
  step('after the false one is gone, the right main computer is found again');

  // A text of another team doesn't change the file.
  const stranger = start(doorOnly, ['another-team-id-99999999', 'BACK-ROOM', String(await freePort())]);
  const { text: otherText } = await stranger.line();
  const no = await giveText(otherText);
  assert.equal(no.ok, false);
  assert.match(no.message, /another team/);
  assert.equal(readFileSync(joinedFile, 'utf8').includes('another-team-id'), false);
  stranger.child.stdin.write('end\n');
  await stranger.ended;
  step('a text of another team is refused while this computer has joined one');

  // Stopped by its own desktop program only.
  assert.equal((await ask(pagePort, '/api/shutdown', { method: 'POST', headers: { 'x-desktop-token': TOKEN } })).status, 202);
  assert.equal(await joined.ended, 0);
  step('the desktop program stops it with its token');

  // Started while the main computer is away: it comes up and finds it later.
  await main.tell('close');
  joined = start(serverFile, ['join'], env);
  const early = await until('the joined program to answer', async () => (await ask(pagePort, '/api/health')).json());
  assert.equal(early.main, 'away');
  assert.equal(early.mainName, 'FRONT-DESK');
  await main.tell('open');
  await until('the main computer to be found', async () => (await ask(pagePort, '/api/health')).json().main === 'here');
  step('started while the main computer is off: it starts all the same, and finds it when it is on');

  // Without the file there is nothing to start.
  const none = start(serverFile, ['join'], { ...env, PORT: String(await freePort()), JOINED_FILE: join(folder, 'none.json') });
  assert.notEqual(await none.ended, 0);
  assert.equal(none.out.includes(TEAM), false);
  step('without a file that says which team, it does not start');

  assert.equal(joined.out.includes(TEAM), false, 'the id of the team is not in the log');
  assert.equal(joined.out.includes(TOKEN), false, 'the token is not in the log');
  step('neither the id of the team nor the token of the desktop program is in what the program writes out');

  // ---- The real program with a team behind the door, and people who really sign in. ----
  assert.equal((await ask(pagePort, '/api/shutdown', { method: 'POST', headers: { 'x-desktop-token': TOKEN } })).status, 202);
  await joined.ended;
  main.child.stdin.write('end\n');
  await main.ended;

  const [teamPages, teamDoor, secondPort] = [await freePort(), await freePort(), await freePort()];
  const machine = start(join(tries, 'machine.mjs'), [join(folder, 'main data'), String(teamPages), String(teamDoor)]);
  await until('the main computer to start', async () => machine.out.includes('"ready":true'), 180_000);
  let ahead = 0;
  const clock = () => Date.now() + ahead;
  /** A browser at a computer: the pages of the main computer itself, or the small door of a joined one. */
  const browserAt = (port, host = `127.0.0.1:${port}`) => new Browser(async (method, path, body, headers) => {
    const answer = await ask(port, path, { method, headers: { host, ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: answer.status, text: answer.text, cookies: answer.headers['set-cookie'] ?? [] };
  }, `http://${host}`);
  const atMain = () => browserAt(teamPages, '127.0.0.1:4620');
  const listens = (port) => new Promise((yes) => { const socket = connect({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); yes(true); }).once('error', () => yes(false)); });
  const message = (answer) => answer.json().message;
  const PASSWORDS = { dana: 'plum harbor violin sixty', robin: 'candle orbit meadow thirteen', morgan: 'lantern copper thistle ninety' };

  // One person, with data: nobody signs in, and no door is open.
  const alone = atMain();
  assert.deepEqual((await alone.sure('GET', '/api/team/state')), { mode: 'solo', step: 'in', team: null });
  const before = (await alone.sure('POST', '/api/crm/records/Lead', { values: { LastName: 'Halloran', Company: 'Example Test Company' } })).id;
  assert.equal(await listens(teamDoor), false);
  step('one person works without a sign-in, and no door for other computers is open');

  // The person turns team mode on, in three steps. Until the last one nothing changes: nobody signs in, and no door opens.
  const dana = await turnOn(alone, clock, { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORDS.dana }, async () => {
    assert.deepEqual(await atMain().sure('GET', '/api/team/state'), { mode: 'solo', step: 'in', team: null }, 'with a password and an authenticator the program is still the one person\'s');
    assert.equal(await listens(teamDoor), false, 'and the door stays shut');
  });
  assert.equal((await atMain().get('/api/crm/session')).status, 401, 'from now on everybody signs in, on the main computer too');
  assert.equal(await listens(teamDoor), true);
  assert.equal((await alone.sure('GET', `/api/crm/records/Lead/${before}?fields=LastName`)).values.LastName, 'Halloran');
  const office = await alone.sure('GET', '/api/crm/team/office');
  assert.deepEqual({ mode: office.mode, reachable: office.reachable, computers: office.computers }, { mode: 'office', reachable: true, computers: [] });
  step('team mode is turned on with data in the program: nothing changes before the last of its three steps; from then on everybody signs in, the data is there, and the door is open');

  // The admin adds a person. The text goes to the built program of a second computer.
  const invited = await addPerson(alone, { loginName: 'robin', firstName: 'Robin', lastName: 'Birchwood' });
  const secondFile = join(folder, 'joined second.json');
  const read = await giveText(invited.text, secondFile);
  assert.equal(read.ok, true);
  assert.equal(read.name, 'FRONT-DESK');
  assert.match(read.once, /^[\w-]{20,}$/);
  assert.equal(readFileSync(secondFile, 'utf8').includes(read.once), false, 'the token of the invitation is never written down');
  const teamId = JSON.parse(readFileSync(secondFile, 'utf8')).id;
  const second = start(serverFile, ['join'], { PORT: String(secondPort), JOINED_FILE: secondFile, DESKTOP_TOKEN: TOKEN });
  await until('the second computer to find the main computer', async () => (await ask(secondPort, '/api/health')).json().main === 'here');
  const nobody = browserAt(secondPort);
  assert.equal(await stepOf(nobody), 'sign-in');
  assert.equal((await nobody.get('/api/crm/session')).status, 401);
  assert.equal((await nobody.get(`/api/crm/records/Lead/${before}`)).status, 401);
  assert.equal((await nobody.post('/api/crm/records/Lead', { values: { LastName: 'Nobody' } })).status, 401);
  step('a second computer joins with the text of an invitation: before anybody signs in there it gets no record and saves none');

  const robin = await takeInvitation(browserAt(secondPort), clock, read.once, { loginName: 'robin', password: PASSWORDS.robin });
  assert.equal(await stepOf(robin.browser), 'in');
  const saved = (await robin.browser.sure('POST', '/api/crm/records/Lead', { values: { LastName: 'Larkspur', Company: 'Example Test Company' } })).id;
  assert.equal((await alone.sure('GET', `/api/crm/records/Lead/${saved}?fields=LastName`)).values.LastName, 'Larkspur');
  assert.deepEqual((await alone.sure('GET', '/api/crm/team/office')).computers.length, 1);
  step('the person takes the invitation there, chooses a password, sets up the authenticator and works: the main computer has what they save');

  // The same invitation a second time, and one whose three days are over.
  for (const path of ['/api/team/invitation/look', '/api/team/invitation']) {
    const again = await browserAt(secondPort).post(path, { token: read.once, password: 'gravel lantern sparrow ninety' });
    assert.equal(again.status, 404, path);
    assert.match(message(again), /^This invitation can't be used\. It was used already, is too old, or was replaced by a newer one\./);
  }
  const late = await giveText((await addPerson(alone, { loginName: 'kim', firstName: 'Kim', lastName: 'Larkspur' })).text, join(folder, 'joined third.json'));
  assert.equal((await browserAt(secondPort).post('/api/team/invitation/look', { token: late.once })).status, 200, 'the invitation is good while it is new');
  // The main computer also writes what its office says; the answer to the word is the line with the new time.
  machine.lines.length = 0;
  machine.child.stdin.write('later 4\n');
  for (let line = await machine.line(); ; line = await machine.line()) if ('ahead' in line) { ahead = line.ahead; break; }
  assert.equal(ahead, 4 * 86_400_000);
  for (const path of ['/api/team/invitation/look', '/api/team/invitation']) {
    const old = await browserAt(secondPort).post(path, { token: late.once, password: 'gravel lantern sparrow ninety' });
    assert.equal(old.status, 404, path);
    assert.match(message(old), /^This invitation can't be used\./);
  }
  step('an invitation that was used is refused, and so is one that is four days old (the clock of the main computer was moved forward)');

  // After four days everybody signs in again: a wrong password, a wrong code, then the right ones.
  assert.equal((await robin.browser.get('/api/crm/session')).status, 401, 'the session of four days ago is over');
  const attempt = browserAt(secondPort);
  const wrong = await attempt.post('/api/team/sign-in', { loginName: 'robin', password: 'not the password of robin' });
  assert.equal(wrong.status, 400);
  assert.equal(message(wrong), "The name or the password isn't right.");
  assert.equal((await attempt.sure('POST', '/api/team/sign-in', { loginName: 'robin', password: PASSWORDS.robin })).step, 'second-step');
  assert.equal((await attempt.get('/api/crm/session')).status, 401, 'the password alone lets nobody in');
  const guess = await nextCode(robin, clock);
  const wrongCode = await attempt.post('/api/team/second-step', { code: String((Number(guess) + 1) % 1_000_000).padStart(6, '0') });
  assert.equal(wrongCode.status, 400);
  assert.match(message(wrongCode), /^This code isn't right\./);
  robin.browser = await signIn(browserAt(secondPort), clock, robin);
  assert.equal((await robin.browser.sure('GET', `/api/crm/records/Lead/${saved}?fields=LastName`)).values.LastName, 'Larkspur');
  assert.equal((await robin.browser.get('/api/crm/team/office/connection')).status, 403, 'only an admin gets the text for joining');
  assert.equal((await robin.browser.sure('POST', '/api/team/sign-out')).ok, true);
  assert.equal((await robin.browser.get('/api/crm/session')).status, 401);
  step('signing in through the second computer: a wrong password and a wrong code are refused, the password alone lets nobody in, and after signing out nothing answers');

  // Team mode off: the admin proves themself again, the door shuts at once, and the data stays for the one person.
  dana.browser = await signIn(atMain(), clock, dana);
  robin.browser = await signIn(browserAt(secondPort), clock, robin);
  assert.equal((await dana.browser.post('/api/crm/team/office/off', { password: 'not the password of dana', code: '000000' })).status, 400);
  assert.equal(await listens(teamDoor), true);
  assert.equal((await dana.browser.sure('POST', '/api/crm/team/office/off', { password: dana.password, code: await nextCode(dana, clock) })).ok, true);
  assert.equal(await listens(teamDoor), false, 'the door is shut when the answer comes');
  await until('the second computer to say that the main computer does not answer', async () => (await ask(secondPort, '/api/health')).json().main === 'away');
  assert.equal((await robin.browser.get('/api/crm/session')).status, 503);
  const afterwards = atMain();
  assert.deepEqual(await afterwards.sure('GET', '/api/team/state'), { mode: 'solo', step: 'in', team: null });
  for (const [id, name] of [[before, 'Halloran'], [saved, 'Larkspur']]) assert.equal((await afterwards.sure('GET', `/api/crm/records/Lead/${id}?fields=LastName`)).values.LastName, name);
  step('team mode off: asked for the password and a code, the door shuts at once, the second computer says so, and the one person has every record');

  machine.child.stdin.write('end\n');
  await machine.ended;
  assert.equal((await ask(secondPort, '/api/shutdown', { method: 'POST', headers: { 'x-desktop-token': TOKEN } })).status, 202);
  await second.ended;

  // The data folder goes to another computer while the team is off: what the folder remembers names another machine.
  // The program starts there for one person, and a team is turned on while it runs.
  const noteFile = join(folder, 'main data', 'office-here.json');
  const note = JSON.parse(readFileSync(noteFile, 'utf8'));
  assert.ok(typeof note.cert === 'string' && Object.keys(note.machine ?? {}).length > 0, 'the main computer wrote down its certificate and its machine');
  const another = (id) => createHash('sha256').update(id).digest('hex');
  writeFileSync(noteFile, JSON.stringify({ ...note, machine: Object.fromEntries(Object.entries(note.machine).map(([kind, id]) => [kind, Array.isArray(id) ? id.map(another) : another(id)])) }));
  const [movedPages, movedDoor] = [await freePort(), await freePort()];
  const moved = start(join(tries, 'machine.mjs'), [join(folder, 'main data'), String(movedPages), String(movedDoor)]);
  await until('the program to start on the other computer', async () => moved.out.includes('"ready":true'), 180_000);
  const there = browserAt(movedPages, '127.0.0.1:4620');
  assert.deepEqual(await there.sure('GET', '/api/team/state'), { mode: 'solo', step: 'in', team: null });
  assert.equal(await listens(movedDoor), false);
  const morgan = await turnOn(there, () => Date.now(), { team: 'Example Office', name: 'Morgan Fairweather', loginName: 'morgan', password: PASSWORDS.morgan });
  const asks = await there.sure('GET', '/api/crm/team/office');
  assert.deepEqual({ mode: asks.mode, reachable: asks.reachable, waits: asks.waits }, { mode: 'office', reachable: false, waits: 'main-computer' });
  assert.equal(await listens(movedDoor), false, 'no door opens with the certificate of another computer');
  assert.equal((await there.get('/api/crm/team/office/connection')).status, 409, 'and it gives no text for joining');
  await new Promise((r) => setTimeout(r, 3_000));
  assert.equal(await listens(movedDoor), false, 'nor a moment later');
  assert.equal(JSON.parse(readFileSync(noteFile, 'utf8')).cert, note.cert);
  // An admin says there that this is the main computer now: it makes a certificate of its own, and its door opens.
  const said = await there.sure('POST', '/api/crm/team/office/here', { networks: asks.otherNetworks });
  assert.equal(said.waits, null);
  await until('the door of the new main computer to open', () => listens(movedDoor));
  assert.match((await there.sure('GET', '/api/crm/team/office/connection')).text, /^SalesSuiteTeam1\//);
  assert.notEqual(JSON.parse(readFileSync(noteFile, 'utf8')).cert, note.cert, 'the certificate of the other computer is given up');
  step('the data folder went to another computer while the team was off, and a team was turned on there: no door opened with the old certificate and no text was given until an admin said that this is the main computer now');
  moved.child.stdin.write('end\n');
  await moved.ended;

  for (const secret of [teamId, read.once, late.once, PASSWORDS.dana, PASSWORDS.robin, PASSWORDS.morgan, dana.secret, robin.secret, morgan.secret, TOKEN]) {
    assert.equal(machine.out.includes(secret), false, 'nothing secret is in what the main computer writes out');
    assert.equal(moved.out.includes(secret), false, 'nor in what it writes out on another computer');
    assert.equal(second.out.includes(secret), false, 'nothing secret is in what the second computer writes out');
  }
  step('neither program wrote a password, a secret of an authenticator, a token or the id of the team into its output');

  console.log(`\nAll ${done.length} steps passed.`);
} finally {
  for (const child of children) child.kill();
  await new Promise((r) => setTimeout(r, 300));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  rmSync(tries, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
