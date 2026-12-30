// Tries a team in one office with containers as the computers. The main computer runs the built server on a PostgreSQL
// of its own; two computers join with real invitations and their people sign in with a password and an authenticator;
// a visitor without a text sits in the office network, tries every port and opens hundreds of silent connections; a
// stranger sits in another network; somebody records the traffic; a false main computer takes the address; the main
// computer is carried into another private network; the data moves to a new main computer with a backup, and then with a
// copy of the whole data folder, while the old one still runs; and the old one makes a new connection, as after a lost backup.
// Needs Docker (images node:22-slim, postgres:16 and alpine) and `npm run build:server`.
//   node scripts/try-office.mjs           the whole run; everything it made is removed at the end
//   node scripts/try-office.mjs --clean   only removes what an earlier run left behind
//   node scripts/try-office.mjs --keep    leaves the containers for a look
// Every container and network it makes has a name that begins with "office-try-".
// The only thing that is not done as a person does it: the end date of one invitation is moved into the past in the
// database of the main computer, because nobody waits three days in a try.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { addPerson, Browser, nextCode, signIn, stepOf, takeInvitation, turnOn } from './office-machines/person.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = process.env.OFFICE_TRY_IMAGE ?? 'node:22-slim', DATABASE_IMAGE = process.env.OFFICE_TRY_DATABASE_IMAGE ?? 'postgres:16';
// Only for its tool `ip`, which gives the visitor more addresses.
const HELPER_IMAGE = process.env.OFFICE_TRY_HELPER_IMAGE ?? 'alpine:latest';
// A computer in two networks goes out through the one whose name comes first. So the names put the private ones first.
const LAN = 'office-try-lan', STREET = 'office-try-street', CAFE = 'office-try-cafe';
const NAME = 'FRONT-DESK', NEW_NAME = 'NEW-DESK', TEAM_NAME = 'Example Office';
const MAIN = '172.30.0.10', MOVED = '172.30.0.77', MOVED_OFF = '172.30.0.78', MOVED_ALONE = '172.30.0.79', NEW = '172.30.0.88', RELAY = '172.30.0.30', JOIN1 = '172.30.0.21', GUEST = '172.30.0.50', ON_STREET = '203.0.113.10';
const IN_CAFE = '192.168.77.10', GUEST_IN_CAFE = '192.168.77.50';
const machines = ['main', 'main-db', 'new', 'new-db', 'false', 'join1', 'join2', 'relay', 'guest', 'stranger'].map((name) => `office-try-${name}`);
const [main, mainDb, fresh, freshDb, falseMain, join1, join2, relay, guest, stranger] = machines;
const AI = { node: '/usr/local/bin/node', script: '/app/mcp.mjs' };
const AT_THE_MAIN_COMPUTER = 'This is done at the main computer of the team itself.';
const SERVER = '/app/server.mjs', TOOLS = '/tools';
// Made up for this try. The database answers inside its own computer only.
const DATABASE = 'postgres://postgres:made-up-password-of-the-try@127.0.0.1:5432/sales';
const TOKEN = 'the-token-of-this-computer';
const PASSWORDS = { dana: 'plum harbor violin sixty', robin: 'candle orbit meadow thirteen', kim: 'gravel lantern sparrow ninety' };
const NO_INVITATION = /^This invitation can't be used\. It was used already, is too old, or was replaced by a newer one\./;

function docker(words, { input, check = true, limit = 120_000 } = {}) {
  const run = spawnSync('docker', words, { input, encoding: 'utf8', timeout: limit, windowsHide: true });
  if (check && run.status !== 0) throw new Error(`docker ${words.slice(0, 4).join(' ')} …: ${(run.stderr || run.stdout || String(run.error ?? run.status)).trim().slice(0, 600)}`);
  return (run.stdout ?? '').trim();
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, check, limit = 120_000) {
  for (const end = Date.now() + limit; ;) {
    let value = null;
    try { value = await check(); } catch { /* tried again */ }
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited in vain for: ${what}`);
    await wait(1000);
  }
}
const done = [];
const step = (text) => { done.push(text); console.log(`ok  ${text}`); };

function clean() {
  // The databases go with what they wrote.
  for (const name of machines) docker(['rm', '-f', '-v', name], { check: false });
  for (const name of [LAN, STREET, CAFE]) docker(['network', 'rm', name], { check: false });
  rmSync(join(root, 'dist', 'office-try'), { recursive: true, force: true });
}

/** One line of JSON from a helper inside a container. */
function inside(container, words, options) {
  const out = docker(['exec', ...(options?.input !== undefined ? ['-i'] : []), ...(options?.env ?? []).flatMap((one) => ['-e', one]), container, 'node', ...words], { check: false, ...options });
  try { return JSON.parse(out.split(/\r?\n/).at(-1) ?? ''); } catch { return { error: out.slice(0, 300) || 'no answer' }; }
}
const ask = (container, method, url, body, headers) => inside(container, [`${TOOLS}/ask.mjs`, 'http', method, url, body === undefined ? '' : JSON.stringify(body), JSON.stringify(headers ?? {})]);
/** A browser at the program of one computer, which answers at its inner address there. */
const browserAt = (container) => new Browser((method, path, body, headers) => ask(container, method, `http://127.0.0.1:4620${path}`, body, headers));
const health = (container) => { const answer = ask(container, 'GET', 'http://127.0.0.1:4620/api/health'); return answer.text === undefined ? {} : JSON.parse(answer.text); };
const openPorts = (from, host, first = 4620, last = 4631) => [...inside(from, [`${TOOLS}/ask.mjs`, 'ports', host, String(first), String(last)]).open, ...inside(from, [`${TOOLS}/ask.mjs`, 'ports', host, '5432', '5432']).open];
const message = (answer) => { try { return JSON.parse(answer.text).message; } catch { return ''; } };
/** Every port of a computer, tried from another one. */
const scan = (from, host) => inside(from, [`${TOOLS}/attack.mjs`, 'scan', host], { limit: 900_000 }).open;
/** What listens on a computer at an address that another computer could reach: everything but its inner addresses. */
const listensOutward = (container) => inside(container, [`${TOOLS}/attack.mjs`, 'listen']).listen.filter((one) => !/^(tcp|udp) (127\.|::1:)/.test(one));

function computer(name, hostname, network, ip) {
  docker(['run', '-d', '--name', name, '--hostname', hostname, '--network', network, '--ip', ip, IMAGE, 'sleep', 'infinity'], { limit: 600_000 });
  docker(['exec', name, 'mkdir', '-p', '/data', '/backup']);
  // Each computer is a machine of its own: the id of its system tells it from the others.
  docker(['exec', name, 'sh', '-c', `echo ${createHash('sha256').update(`machine ${name}`).digest('hex').slice(0, 32)} > /etc/machine-id`]);
  // The built program and the helpers, on the disk of the computer itself.
  docker(['cp', join(root, 'dist', 'server'), `${name}:/app`]);
  docker(['cp', join(root, 'scripts', 'office-machines'), `${name}:${TOOLS}`]);
}
/** The database of a main computer: in the network of that computer, and listening on its inner address only. */
async function database(name, of) {
  docker(['rm', '-f', '-v', name], { check: false });
  docker(['run', '-d', '--name', name, '--network', `container:${of}`, '-e', 'POSTGRES_PASSWORD=made-up-password-of-the-try', '-e', 'POSTGRES_DB=sales', DATABASE_IMAGE, '-c', 'listen_addresses=127.0.0.1'], { limit: 600_000 });
  await ready(name);
}
/** One statement in the database of a main computer, asked where the program asks: at the inner address, with the password. */
const sql = (name, statement, check = true) => docker(['exec', '-e', 'PGPASSWORD=made-up-password-of-the-try', name, 'psql', '-U', 'postgres', '-d', 'sales', '-h', '127.0.0.1', '-tAc', statement], { check, limit: 20_000 });
const ready = (name) => until(`the database in ${name}`, () => sql(name, 'SELECT 1', false) === '1', 180_000);
const serverEnv = [`DATABASE_URL=${DATABASE}`, 'DATA_FOLDER=/data', 'PORT=4620', `DESKTOP_TOKEN=${TOKEN}`, `MCP_NODE=${AI.node}`, `MCP_SCRIPT=${AI.script}`];
/** A command of the server itself, such as `backup` or `restore`. */
function command(container, words) {
  const run = spawnSync('docker', ['exec', ...serverEnv.flatMap((one) => ['-e', one]), container, 'node', SERVER, ...words], { encoding: 'utf8', timeout: 600_000, windowsHide: true });
  return { code: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}
function startServer(container) {
  docker(['exec', '-d', ...serverEnv.flatMap((one) => ['-e', one]), container, 'sh', '-c', `node ${SERVER} >> /data/server.log 2>&1`]);
  return until(`the program of ${container} to start`, () => health(container).app === 'sales-suite', 300_000);
}
function startJoin(container) {
  docker(['exec', '-d', '-e', 'PORT=4620', '-e', 'JOINED_FILE=/data/joined.json', '-e', `DESKTOP_TOKEN=${TOKEN}`, container, 'sh', '-c', `node ${SERVER} join >> /data/join.log 2>&1`]);
  return until(`the program of ${container} to start`, () => health(container).joined === true);
}
/** The program of a computer is stopped by its own desktop program. */
async function stopProgram(container) {
  assert.equal(ask(container, 'POST', 'http://127.0.0.1:4620/api/shutdown', undefined, { 'x-desktop-token': TOKEN }).status, 202);
  await until(`the program of ${container} to end`, () => health(container).app === undefined);
}
/** What the person does at "Join a team": the text goes to the program, which writes down the main computer and starts for it. */
async function joinTeam(container, text) {
  const answer = inside(container, [SERVER, 'join-text', '/data/joined.json'], { input: text });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  await startJoin(container);
  await until(`${container} to find the main computer`, () => health(container).main === 'here');
  return answer;
}
/** What the text for "Join a team" holds. */
function inText(text) {
  const body = /^SalesSuiteTeam1\/([A-Za-z0-9+/=]+)\/[0-9a-f]{8}\/end$/.exec(text.replace(/\s+/g, ''))?.[1] ?? '';
  return JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
}
const saveLead = async (browser, lastName) => (await browser.sure('POST', '/api/crm/records/Lead', { values: { LastName: lastName, Company: 'Example Test Company' } })).id;
const leadOf = async (browser, id) => { const answer = await browser.get(`/api/crm/records/Lead/${id}?fields=LastName`); return answer.status === 200 ? answer.json().values.LastName : answer.status; };
/** The person is signed in at this computer: with the session they have, or anew when it is over. */
async function atWork(person, container, clock) {
  const state = await person.browser.get('/api/team/state');
  if (state.status === 200 && state.json().step === 'in') return person.browser;
  person.browser = await signIn(browserAt(container), clock, person);
  return person.browser;
}
const office = async (admin) => admin.sure('GET', '/api/crm/team/office');
/** The page of the team asks until the main computer has looked at its network and says what the page waits for. */
const officeWhen = (admin, what, check, limit = 120_000) => until(what, async () => { const view = await office(admin); return check(view) ? view : null; }, limit);
const history = async (admin) => (await admin.sure('GET', '/api/crm/team/log')).lines;
/**
 * The joined computer has its main computer again: it says so, and what a page asks there is answered by the main computer.
 * Its word alone is not enough right after the main computer moved: until its next look it still believes the old address.
 */
const worksAgain = (what, container, limit = 240_000) => until(what, async () => health(container).main === 'here' && (await browserAt(container).get('/api/team/state')).status === 200, limit);
const moveMain = (to) => { docker(['network', 'disconnect', LAN, main]); docker(['network', 'connect', '--ip', to, LAN, main]); };

clean();
if (process.argv.includes('--clean')) process.exit(0);
if (!existsSync(join(root, 'dist', 'server', 'server.mjs'))) throw new Error('Run `npm run build:server` first.');
const stick = mkdtempSync(join(tmpdir(), 'office-try-'));

try {
  // The false main computer: the real door with a certificate of its own, built like the server.
  const out = join(root, 'dist', 'office-try');
  mkdirSync(out, { recursive: true });
  await build({
    absWorkingDir: root, entryPoints: ['scripts/office-machines/door-only.ts'], outfile: join(out, 'door-only.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning',
    define: { SALES_SUITE_VERSION: JSON.stringify('1.0.0') }, external: ['pg-native'],
    banner: { js: "import { createRequire as createRequireHere } from 'node:module';\nconst require = createRequireHere(import.meta.url);" },
  });

  docker(['network', 'create', '--subnet', '172.30.0.0/24', LAN]);
  docker(['network', 'create', '--subnet', '203.0.113.0/24', STREET]);
  docker(['network', 'create', '--subnet', '192.168.77.0/24', CAFE]);
  computer(main, NAME, LAN, MAIN);
  docker(['network', 'connect', '--ip', ON_STREET, STREET, main]);
  computer(join1, 'RECEPTION', LAN, JOIN1);
  computer(join2, 'BACK-OFFICE', LAN, '172.30.0.22');
  computer(relay, 'LISTENER', LAN, RELAY);
  // A visitor's laptop: in the office network, without a text of the team. Later it also sits in the café.
  computer(guest, 'VISITOR', LAN, GUEST);
  docker(['network', 'connect', '--ip', GUEST_IN_CAFE, CAFE, guest]);
  computer(stranger, 'STRANGER', STREET, '203.0.113.50');
  await database(mainDb, main);
  await startServer(main);
  // The clock of the containers, for the codes of the authenticator apps.
  const ahead = inside(main, ['-e', 'console.log(Date.now())']) - Date.now();
  assert.ok(Number.isFinite(ahead));
  const clock = () => Date.now() + ahead;

  // One person, with data: nobody signs in, and nothing of the program or its database can be reached from another computer.
  const alone = browserAt(main);
  assert.deepEqual(await alone.sure('GET', '/api/team/state'), { mode: 'solo', step: 'in', team: null });
  const before = await saveLead(alone, 'KNOWN-TEXT-BEFORE');
  assert.deepEqual(openPorts(join1, MAIN), []);
  assert.deepEqual(openPorts(stranger, ON_STREET), []);
  assert.deepEqual(scan(guest, MAIN), []);
  assert.deepEqual(scan(stranger, ON_STREET), []);
  assert.deepEqual(listensOutward(main), []);
  step('one person: not one of the 65535 ports is open on an address of that computer, tried from its own network and from another one: not the program (4620), not the database (5432); and nothing listens there but on the inner address');

  // Team mode on, with that data in the program.
  const dana = await turnOn(alone, clock, { team: TEAM_NAME, name: 'Dana Ashdown', loginName: 'dana', password: PASSWORDS.dana });
  assert.equal(await leadOf(dana.browser, before), 'KNOWN-TEXT-BEFORE');
  assert.equal((await browserAt(main).get('/api/crm/session')).status, 401, 'on the main computer too everybody signs in now');
  const view = await officeWhen(dana.browser, 'the door of the main computer to open', (one) => one.reachable);
  assert.deepEqual({ mode: view.mode, waits: view.waits, otherNetwork: view.otherNetwork, name: view.computerName }, { mode: 'office', waits: null, otherNetwork: false, name: NAME });
  assert.deepEqual(scan(guest, MAIN), [4621]);
  assert.deepEqual(scan(stranger, ON_STREET), [], 'no door on the address that is not in a private network');
  assert.deepEqual(openPorts(stranger, MAIN), [], 'and the private address is out of reach from the other network');
  assert.deepEqual(listensOutward(main), [`tcp ${MAIN}:4621`]);
  assert.deepEqual((await dana.browser.sure('GET', '/api/crm/ai')).command, AI, 'at the main computer itself an AI program is told its paths');
  step('team mode on with data in the program: the record is there, everybody signs in, and of 65535 ports one (4621) is open, on the private address only; the pages (4620) and the database (5432) stay closed to every other computer');

  // Two computers join with real invitations. Each person chooses a password and sets up an authenticator there.
  const invitations = { robin: await addPerson(dana.browser, { loginName: 'robin', firstName: 'Robin', lastName: 'Birchwood' }), kim: await addPerson(dana.browser, { loginName: 'kim', firstName: 'Kim', lastName: 'Larkspur' }) };
  const { id: TEAM, cert: CERT } = inText(invitations.robin.text);
  const joinedRobin = await joinTeam(join1, invitations.robin.text);
  assert.equal(joinedRobin.name, NAME);
  assert.equal((await browserAt(join1).get('/api/crm/session')).status, 401, 'joining alone lets nobody in');
  assert.deepEqual((await office(dana.browser)).computers, [], 'a computer that only has the text is not in the list: nobody has signed in there');
  const robin = await takeInvitation(browserAt(join1), clock, joinedRobin.once, { loginName: 'robin', password: PASSWORDS.robin });
  const kim = await takeInvitation(browserAt(join2), clock, (await joinTeam(join2, invitations.kim.text)).once, { loginName: 'kim', password: PASSWORDS.kim });
  const [first, second] = [await saveLead(robin.browser, 'KNOWN-TEXT-ONE'), await saveLead(kim.browser, 'KNOWN-TEXT-TWO')];
  assert.deepEqual([await leadOf(dana.browser, first), await leadOf(dana.browser, second)], ['KNOWN-TEXT-ONE', 'KNOWN-TEXT-TWO']);
  assert.equal(await leadOf(robin.browser, first), 'KNOWN-TEXT-ONE');
  // What a person may see is decided on the main computer, for a joined computer like for any other.
  assert.notEqual(await leadOf(robin.browser, second), 'KNOWN-TEXT-TWO');
  assert.deepEqual((await office(dana.browser)).computers.map((one) => one.name).sort(), ['BACK-OFFICE', 'RECEPTION']);
  step('two computers join with real invitations, their people sign in there with a password and an authenticator, each saves a record, the admin sees both, and the main computer lists both computers, each only after somebody signed in there');

  // What a joined computer is, seen from the network and from its own pages.
  assert.deepEqual(scan(guest, JOIN1), []);
  assert.deepEqual(listensOutward(join1), []);
  assert.equal((await robin.browser.sure('GET', '/api/crm/ai')).command, null, 'the paths of the main computer stay there');
  const thisComputer = JSON.parse(ask(join1, 'GET', 'http://127.0.0.1:4620/api/this-computer').text);
  assert.deepEqual([thisComputer.joined, thisComputer.mainName], [true, NAME]);
  step('a joined computer: not one of its 65535 ports is open to the network, nothing listens there but on the inner address, and its pages are not told the paths of the main computer');

  // An invitation that was used, and one whose time is over.
  for (const path of ['/api/team/invitation/look', '/api/team/invitation']) {
    const again = await browserAt(join2).post(path, { token: joinedRobin.once, password: 'another password forty two' });
    assert.equal(again.status, 404, path);
    assert.match(message(again), NO_INVITATION);
  }
  const late = await addPerson(dana.browser, { loginName: 'lee', firstName: 'Lee', lastName: 'Dunmore' });
  const lateToken = inText(late.text).once;
  assert.equal((await browserAt(join2).post('/api/team/invitation/look', { token: lateToken })).status, 200, 'the invitation is good while it is new');
  assert.match(late.id, /^[A-Za-z0-9]{10,40}$/);
  assert.equal(sql(mainDb, `UPDATE team_invitations SET expires = now() - interval '1 minute' WHERE user_id = '${late.id}' AND used_at IS NULL RETURNING 1`).split(/\s+/)[0], '1');
  for (const path of ['/api/team/invitation/look', '/api/team/invitation']) {
    const old = await browserAt(join2).post(path, { token: lateToken, password: 'another password forty two' });
    assert.equal(old.status, 404, path);
    assert.match(message(old), NO_INVITATION);
  }
  step('an invitation that was used is refused, and so is one whose time is over (its end was moved into the past in the database), both with one plain sentence');

  // What a stranger in the same network gets at the office door.
  const strangerAsks = (options) => inside(join2, [`${TOOLS}/ask.mjs`, 'tls', MAIN, '4621', JSON.stringify(options)]);
  assert.equal(strangerAsks({}).status, 404, 'without the id of the team there is nothing');
  assert.equal(strangerAsks({ headers: { 'x-team': 'wrong-team-id-00000000' } }).status, 404);
  assert.equal(strangerAsks({ headers: { 'x-team': TEAM } }).status, 200, 'the short health answer');
  assert.equal(strangerAsks({ path: '/api/crm/session', headers: { 'x-team': TEAM } }).status, 401, 'with the id of the team and without a sign-in there is still nothing');
  assert.equal(strangerAsks({ path: `/api/crm/records/Lead/${first}`, headers: { 'x-team': TEAM, cookie: 'sales-suite-session=made-up' } }).status, 401);
  assert.equal(strangerAsks({ headers: { 'x-team': TEAM, 'x-forwarded-for': '203.0.113.9' } }).status, 403, 'nothing through a proxy');
  assert.equal(strangerAsks({ path: '/api/shutdown', headers: { 'x-team': TEAM, 'x-desktop-token': TOKEN } }).status, 404, 'no other computer stops the main computer');
  assert.ok(strangerAsks({ headers: { 'x-team': TEAM }, maxVersion: 'TLSv1.2' }).error, 'TLS 1.2 is refused');
  assert.ok(ask(join2, 'GET', `http://${MAIN}:4621/api/health`).error, 'no plain http at the office door');
  assert.deepEqual(openPorts(join2, JOIN1), [], 'the program of a joined computer answers on that computer only');
  // Somebody who knows the id of the team gives a name of their own: without a sign-in it is in no list.
  assert.equal(strangerAsks({ path: '/api/crm/session', headers: { 'x-team': TEAM, 'x-computer': 'NOBODY-KNOWS-ME' } }).status, 401);
  assert.deepEqual((await office(dana.browser)).computers.map((one) => one.name).sort(), ['BACK-OFFICE', 'RECEPTION']);
  // What changes whom the door lets in is done at the main computer itself, also by an admin.
  const danaElsewhere = await signIn(browserAt(join1), clock, dana);
  for (const [path, body] of [['/api/crm/team/office/here', {}], ['/api/crm/team/office/network', {}], ['/api/crm/team/office/new-connection', { password: dana.password, code: '000000' }]]) {
    const refused = await danaElsewhere.post(path, body);
    assert.deepEqual([refused.status, message(refused)], [403, AT_THE_MAIN_COMPUTER], path);
  }
  step('at the office door: nothing without the id of the team, no record without a sign-in, nothing through a proxy, no stop from outside, TLS 1.3 only, no plain http, no name in the list without a sign-in, and no admin at another computer changes whom the door lets in');

  // A visitor in the office network, with ten addresses more, opens 500 connections that greet and then say nothing.
  const many = Array.from({ length: 10 }, (_one, i) => `172.30.0.${101 + i}`);
  docker(['run', '--rm', '--network', `container:${guest}`, '--cap-add', 'NET_ADMIN', HELPER_IMAGE, 'sh', '-c', `card=$(ip -o -4 addr show | awk '/ ${GUEST.replaceAll('.', '\\.')}\\// { print $2 }'); for one in ${many.join(' ')}; do ip addr add $one/24 dev $card || exit 1; done`], { limit: 300_000 });
  docker(['exec', '-d', guest, 'node', `${TOOLS}/attack.mjs`, 'flood', MAIN, '4621', many.join(','), '50']);
  const during = [];
  for (const end = Date.now() + 45_000; Date.now() < end; await wait(2000)) during.push(health(join1).main, health(join2).main);
  const inTheFlood = await saveLead(await atWork(robin, join1, clock), 'KNOWN-TEXT-IN-THE-FLOOD');
  assert.equal(await leadOf(await atWork(kim, join2, clock), second), 'KNOWN-TEXT-TWO');
  assert.equal(await leadOf(dana.browser, inTheFlood), 'KNOWN-TEXT-IN-THE-FLOOD');
  const flood = JSON.parse(docker(['exec', guest, 'cat', '/data/flood.json']));
  assert.ok(flood.open >= 300, `the visitor's connections reached the door: ${JSON.stringify(flood)}`);
  assert.ok(flood.closed >= 300, `and the door put the silent ones out: ${JSON.stringify(flood)}`);
  assert.deepEqual([...new Set(during)], ['here'], 'no joined computer lost the main computer');
  docker(['exec', guest, 'sh', '-c', 'for one in /proc/[0-9]*; do if tr "\\0" " " < $one/cmdline 2>/dev/null | grep -q "attack.mjs[ ]flood"; then kill ${one#/proc/}; fi; done'], { check: false });
  step(`a visitor without a text opened ${flood.open} silent connections from ten addresses: the door put ${flood.closed} of them out, both joined computers stayed with the main computer the whole time (${during.length} looks), and their people went on working`);

  // Somebody records everything between a joined computer and the main computer, a sign-in included.
  docker(['exec', '-d', relay, 'node', `${TOOLS}/relay.mjs`, MAIN, '4621', '/data/taken.bin']);
  await stopProgram(join2);
  // As if the main computer had last been seen where the listener sits.
  const through = JSON.parse(docker(['exec', join2, 'cat', '/data/joined.json']));
  docker(['exec', '-i', join2, 'sh', '-c', 'cat > /data/joined.json'], { input: JSON.stringify({ ...through, at: [RELAY] }) });
  await startJoin(join2);
  await until('join2 to find the main computer through the listener', () => health(join2).main === 'here');
  kim.browser = await signIn(browserAt(join2), clock, kim);
  const listened = await saveLead(kim.browser, 'KNOWN-TEXT-12345');
  assert.equal(await leadOf(kim.browser, listened), 'KNOWN-TEXT-12345');
  const session = kim.browser.cookies.get('sales-suite-session');
  assert.ok(session?.length > 20);
  const taken = inside(relay, [`${TOOLS}/ask.mjs`, 'find', '/data/taken.bin', 'KNOWN-TEXT-12345', session, 'sales-suite-session', PASSWORDS.kim, 'Larkspur', 'Sales Suite', NAME, TEAM_NAME, 'LastName', '/api/crm', '/api/team', TEAM, 'BACK-OFFICE', 'HTTP/1.1']);
  assert.ok(taken.bytes > 2000, JSON.stringify(taken));
  assert.deepEqual(taken.found, []);
  step(`the recorded traffic of a sign-in and a saved record (${taken.bytes} bytes) holds no known text: not the password, the cookie of the session, a name, the id of the team or the address of a page`);

  // The main computer gets another address while the others are connected.
  moveMain(MOVED);
  await until('the main computer to open its door at the new address', () => openPorts(join1, MOVED).includes(4621));
  await worksAgain('join1 to find the main computer at its new address', join1, 240_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), first), 'KNOWN-TEXT-ONE');
  assert.deepEqual(openPorts(join1, MAIN), []);
  step('the main computer got another address while it was on: it opened its door there by itself, and the joined computer found it again by itself');

  // Paused, as a computer that sleeps: the page says so in one sentence, and goes on by itself.
  docker(['pause', main]);
  await until('join1 to notice the silence', () => health(join1).main === 'away');
  const away = await robin.browser.get('/api/crm/records/Lead');
  assert.equal(away.status, 503);
  assert.match(message(away), new RegExp(`^${NAME} does not answer`));
  assert.match((await browserAt(join1).get('/')).text, /The main computer FRONT-DESK doesn(&#39;|')t answer\./);
  docker(['unpause', main]);
  await worksAgain('join1 to go on', join1);
  step('the main computer slept and woke: the joined computer said so in one sentence and went on by itself');

  // A false main computer: the same team id, the same name, the same address, another certificate.
  docker(['network', 'disconnect', LAN, main]);
  docker(['run', '-d', '--name', falseMain, '--hostname', NAME, '--network', LAN, '--ip', MOVED, IMAGE, 'sleep', 'infinity']);
  docker(['exec', falseMain, 'mkdir', '-p', '/data', TOOLS]);
  docker(['cp', join(out, 'door-only.mjs'), `${falseMain}:${TOOLS}/door-only.mjs`]);
  docker(['exec', falseMain, 'sh', '-c', 'echo -n > /data/reached.txt']);
  docker(['exec', '-d', falseMain, 'sh', '-c', `node ${TOOLS}/door-only.mjs ${TEAM} ${NAME} 4621 /data/reached.txt > /data/door.log 2>&1 < /dev/null`]);
  await until('the false main computer to open its door', () => openPorts(join1, MOVED).includes(4621));
  await until('join1 to refuse the false main computer', () => health(join1).main === 'away');
  await wait(15_000);
  assert.equal(health(join1).main, 'away');
  assert.equal((await robin.browser.post('/api/crm/records/Lead', { values: { LastName: 'KNOWN-TEXT-FOR-NOBODY' } })).status, 503);
  assert.equal(docker(['exec', falseMain, 'cat', '/data/reached.txt']), '', 'no request and no cookie of a joined computer reached the false one');
  assert.match((await browserAt(join1).get('/')).text, /it is not the main computer of your team/);
  step('a false main computer with the same team id, name and address got no request, and the page says that something else answers');
  docker(['rm', '-f', falseMain]);
  docker(['network', 'connect', '--ip', MOVED, LAN, main]);
  await until('the main computer to open its door again', () => openPorts(join1, MOVED).includes(4621));
  await worksAgain('join1 to find the right main computer again', join1, 240_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), first), 'KNOWN-TEXT-ONE');
  step('the false one first, the right one later at the same address: found, and the person works on');

  // Switched off, a new address while it is off, and on again. Nobody does anything at the main computer after the start.
  docker(['stop', '-t', '5', mainDb]);
  docker(['stop', '-t', '5', main]);
  await until('join1 to notice', () => health(join1).main === 'away');
  docker(['network', 'disconnect', LAN, main]);
  docker(['network', 'connect', '--ip', MOVED_OFF, LAN, main]);
  docker(['start', main]);
  docker(['start', mainDb]);
  await ready(mainDb);
  await startServer(main);
  await until('the main computer to open its door by itself', () => openPorts(join1, MOVED_OFF).includes(4621));
  await worksAgain('join1 to come back after the restart', join1, 300_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), first), 'KNOWN-TEXT-ONE');
  step('the main computer was switched off, got another address meanwhile, and was switched on: its door opened by itself, and the joined computer found it without a new text');

  // The joined computer is off while the main computer moves.
  await stopProgram(join1);
  moveMain(MOVED_ALONE);
  await until('the main computer to open its door at the new address', () => openPorts(join2, MOVED_ALONE).includes(4621));
  await startJoin(join1);
  await worksAgain('join1 to find the main computer that moved while it was off', join1, 300_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), first), 'KNOWN-TEXT-ONE');
  step('the joined computer was off while the main computer got another address: it found it by itself at its next start');

  // The main computer is carried into another private network, as a laptop into a café.
  const atMain = await atWork(dana, main, clock);
  docker(['network', 'disconnect', LAN, main]);
  docker(['network', 'connect', '--ip', IN_CAFE, CAFE, main]);
  const elsewhere = await officeWhen(atMain, 'the main computer to notice the other network', (one) => one.waits === 'network');
  assert.deepEqual({ reachable: elsewhere.reachable, otherNetwork: elsewhere.otherNetwork }, { reachable: false, otherNetwork: true });
  assert.match(elsewhere.problem, /^This computer is in another network than the one of your office, so the door for the other computers stays shut\./);
  assert.deepEqual(scan(guest, IN_CAFE), []);
  // Also at its next looks.
  await wait(70_000);
  assert.deepEqual(openPorts(guest, IN_CAFE), []);
  assert.equal((await office(atMain)).waits, 'network');
  step('the main computer was carried into another private network: its door stayed shut there (not one of 65535 ports open), and the page of the team says why');
  // The page names the network, and an admin says at the main computer: this is our office network too. The yes is for the network that was named.
  assert.deepEqual(elsewhere.otherNetworks.map((one) => one.address), [IN_CAFE]);
  const [shown] = elsewhere.otherNetworks;
  const notThatOne = await atMain.sure('POST', '/api/crm/team/office/network', { ...shown, address: GUEST_IN_CAFE });
  assert.equal(notThatOne.waits, 'network', 'a yes for a network that was not shown takes none');
  assert.deepEqual(openPorts(guest, IN_CAFE), []);
  const confirmed = await atMain.sure('POST', '/api/crm/team/office/network', shown);
  assert.deepEqual({ waits: confirmed.waits, otherNetwork: confirmed.otherNetwork, otherNetworks: confirmed.otherNetworks }, { waits: null, otherNetwork: false, otherNetworks: [] });
  await until('the door to open in the network that was confirmed', () => openPorts(guest, IN_CAFE).includes(4621));
  assert.ok((await history(atMain)).some((line) => line.what === 'office-changed' && line.text.endsWith(` said that the network this computer is in now (${shown.card}, ${IN_CAFE}, ${shown.range}) is a network of the office.`)));
  // Back in the office the door opens by itself, as before.
  docker(['network', 'disconnect', CAFE, main]);
  docker(['network', 'connect', '--ip', MOVED_ALONE, LAN, main]);
  await until('the main computer to open its door in the office again', () => openPorts(join2, MOVED_ALONE).includes(4621));
  await worksAgain('join1 to find the main computer again', join1, 300_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), first), 'KNOWN-TEXT-ONE');
  step('an admin said at the main computer "This is our office network": the door opened there, the history says who said it, and back in the office the door opened by itself');

  // A backup, restored on a new main computer with another address, while the old one still runs.
  docker(['exec', main, 'rm', '-f', '/backup/office.zip']);
  const made = command(main, ['backup', '/backup/office.zip']);
  assert.equal(made.code, 0, made.out);
  const afterBackup = await saveLead(await atWork(robin, join1, clock), 'KNOWN-TEXT-AFTER-BACKUP');
  docker(['cp', `${main}:/backup/office.zip`, join(stick, 'office.zip')]);
  computer(fresh, NEW_NAME, LAN, NEW);
  docker(['cp', join(stick, 'office.zip'), `${fresh}:/backup/office.zip`]);
  await database(freshDb, fresh);
  const restored = command(fresh, ['restore', '/backup/office.zip']);
  assert.equal(restored.code, 0, restored.out);
  assert.match(restored.out, /The backup is restored\./);
  await startServer(fresh);
  // The admin signs in on the new computer with the password and the authenticator they have.
  const danaNew = { ...dana, browser: await signIn(browserAt(fresh), clock, dana) };
  assert.deepEqual([await leadOf(danaNew.browser, before), await leadOf(danaNew.browser, first), await leadOf(danaNew.browser, second)], ['KNOWN-TEXT-BEFORE', 'KNOWN-TEXT-ONE', 'KNOWN-TEXT-TWO']);
  assert.equal(typeof await leadOf(danaNew.browser, afterBackup), 'number', 'what was saved after the backup is on the old computer only');
  // A restored team lets in nobody but an admin until an admin has looked at who can sign in. The admin does that, as the page asks.
  assert.notEqual(await danaNew.browser.sure('GET', '/api/crm/team/after-restore'), null, 'the restored program shows the admin who can sign in again');
  await danaNew.browser.sure('POST', '/api/crm/team/after-restore/seen', { off: [] }, 'the admin has looked at the people');
  // The copy holds the certificate of the old main computer. Its door stays shut until an admin says there that it is the main computer now.
  const shut = await office(danaNew.browser);
  assert.deepEqual({ mode: shut.mode, reachable: shut.reachable, waits: shut.waits, name: shut.computerName, computers: shut.computers }, { mode: 'office', reachable: false, waits: 'main-computer', name: NEW_NAME, computers: [] });
  assert.match(shut.problem, /^The data of this team came to this computer in a backup, or from another computer\. The door for the other computers stays shut until an admin says here that this is the main computer of the team now\./);
  assert.deepEqual(scan(join1, NEW), []);
  assert.deepEqual(listensOutward(fresh), []);
  assert.equal((await danaNew.browser.get('/api/crm/team/office/connection')).status, 409, 'and it gives no text for joining');
  const noInvitation = await danaNew.browser.post('/api/crm/team/people', { firstName: 'Sam', lastName: 'Elmwood', loginName: 'sam', email: 'sam@example.com', title: '', phone: '', role: 'rep', managerId: null, apps: null });
  assert.equal(noInvitation.status, 409, 'nor an invitation');
  assert.match(message(noInvitation), /^The data of this team came to this computer in a backup, or from another computer\./);
  // The same when the whole data folder was copied: the note of the old main computer comes along, and it names another machine.
  await stopProgram(fresh);
  docker(['cp', `${main}:/data/office-here.json`, join(stick, 'office-here.json')]);
  assert.match(readFileSync(join(stick, 'office-here.json'), 'utf8'), /"machine": \{\s*"system": "[0-9a-f]{64}"/, 'the note of the main computer names its machine, by a hash');
  docker(['cp', join(stick, 'office-here.json'), `${fresh}:/data/office-here.json`]);
  await startServer(fresh);
  const copied = await office(await atWork(danaNew, fresh, clock));
  assert.deepEqual({ mode: copied.mode, reachable: copied.reachable, waits: copied.waits }, { mode: 'office', reachable: false, waits: 'main-computer' });
  assert.match(docker(['exec', fresh, 'cat', '/data/server.log']), /The data folder of this team was copied here from another computer\./);
  assert.deepEqual(openPorts(join1, NEW), []);
  assert.deepEqual(listensOutward(fresh), []);
  assert.equal((await danaNew.browser.get('/api/crm/team/office/connection')).status, 409, 'and it gives no text for joining');
  step('the whole data folder of the main computer was copied to the new computer, with the note that names the old machine: its door stays shut all the same (no port of the door open), and it gives no text');

  // The old main computer sleeps while the copy is on: the joined computer looks around and stays where it belongs.
  const belongs = docker(['exec', join1, 'cat', '/data/joined.json']);
  docker(['pause', main]);
  await until('join1 to notice the silence', () => health(join1).main === 'away');
  await wait(100_000);
  assert.equal(health(join1).main, 'away');
  assert.equal((await robin.browser.post('/api/crm/records/Lead', { values: { LastName: 'KNOWN-TEXT-FOR-NOBODY' } })).status, 503);
  assert.equal(docker(['exec', join1, 'cat', '/data/joined.json']), belongs, 'what the joined computer wrote down about its main computer is as it was');
  assert.deepEqual(openPorts(join1, NEW), []);
  docker(['unpause', main]);
  await worksAgain('join1 to go on with its main computer', join1, 240_000);
  assert.equal(health(join1).mainName, NAME);
  assert.equal(await leadOf(await atWork(robin, join1, clock), afterBackup), 'KNOWN-TEXT-AFTER-BACKUP');
  step('a backup of the running main computer was restored on a new computer: the admin signs in there as before and the records of the backup are there, but its door stays shut (not one of 65535 ports open) and it gives no text; while the old main computer slept beside it, the joined computer went nowhere else and worked on afterwards');

  // The admin says at the new computer: this is the main computer now. It makes a certificate of its own.
  // The question names the network the computer is in, and the yes takes that one as a network of the office.
  const asked = await officeWhen(danaNew.browser, 'the new computer to name the network it is in', (one) => one.waits === 'main-computer' && one.otherNetworks.length > 0);
  assert.deepEqual(asked.otherNetworks.map((one) => one.address), [NEW]);
  const newView = await danaNew.browser.sure('POST', '/api/crm/team/office/here', { networks: asked.otherNetworks });
  assert.deepEqual({ mode: newView.mode, waits: newView.waits, name: newView.computerName, computers: newView.computers }, { mode: 'office', waits: null, name: NEW_NAME, computers: [] });
  const opened = await officeWhen(danaNew.browser, 'the door of the new main computer to open', (one) => one.reachable);
  assert.match(opened.problem, /^The data of this team came to this computer in a backup\. The other computers don't know this computer yet/);
  assert.deepEqual(openPorts(join1, NEW), [4621]);
  assert.ok((await history(danaNew.browser)).some((line) => line.what === 'office-changed' && line.text.endsWith(` said that this computer is the main computer of the team now. Everybody joins again with a new text. The network named in the question counts as a network of the office: ${asked.otherNetworks[0].card}, ${NEW}, ${asked.otherNetworks[0].range}.`)));
  const newText = (await danaNew.browser.sure('GET', '/api/crm/team/office/connection')).text;
  assert.equal(inText(newText).id, TEAM);
  assert.notEqual(inText(newText).cert, CERT, 'the new computer has a certificate of its own');
  step('an admin said at the new computer "This is the main computer now": its door opened with a certificate of its own, and the history says who said it');

  // The old one still runs: its people stay with it, and nothing of theirs goes to the new one.
  assert.equal(await leadOf(await atWork(robin, join1, clock), afterBackup), 'KNOWN-TEXT-AFTER-BACKUP');
  const stillOld = await saveLead(robin.browser, 'KNOWN-TEXT-STILL-OLD');
  assert.equal(await leadOf(await atWork(dana, main, clock), stillOld), 'KNOWN-TEXT-STILL-OLD');
  assert.equal(typeof await leadOf(danaNew.browser, stillOld), 'number');
  // Also when the old one is silent for a while: the joined computer looks around, meets the new one, and does not take it.
  docker(['pause', main]);
  await until('join1 to notice the silence', () => health(join1).main === 'away');
  await until('join1 to meet another computer in its search', async () => /it is not the main computer of your team/.test((await browserAt(join1).get('/')).text), 300_000);
  assert.equal(health(join1).main, 'away');
  assert.equal((await robin.browser.post('/api/crm/records/Lead', { values: { LastName: 'KNOWN-TEXT-FOR-NOBODY' } })).status, 503);
  assert.deepEqual((await office(danaNew.browser)).computers, [], 'no computer of the old one came through the door of the new one');
  docker(['unpause', main]);
  await worksAgain('join1 to go on with the old main computer', join1, 240_000);
  assert.equal(await leadOf(await atWork(robin, join1, clock), stillOld), 'KNOWN-TEXT-STILL-OLD');
  // The text of the new one is not taken while the computer belongs to the old one.
  const notYet = inside(join1, [SERVER, 'join-text', '/data/joined.json'], { input: newText });
  assert.equal(notYet.ok, false);
  assert.match(notYet.message, /^This text does not fit the connection this computer has to the main computer FRONT-DESK\..*Leave the team, then join again with this text\.$/);
  assert.equal(health(join1).main, 'here');
  step('the old main computer still runs: its joined computer stays with it, also while it is silent, sends nothing to the new one, and takes the text of the new one only after leaving');

  // A person moves over knowingly: leave, then join with the text of the new main computer.
  await stopProgram(join2);
  docker(['exec', join2, 'rm', '-f', '/data/joined.json']);
  const moved = await joinTeam(join2, newText);
  assert.deepEqual([moved.name, moved.once], [NEW_NAME, null]);
  const kimNew = { browser: browserAt(join2) };
  assert.equal(await stepOf(kimNew.browser), 'sign-in');
  await signIn(kimNew.browser, clock, kim);
  assert.equal(await leadOf(kimNew.browser, second), 'KNOWN-TEXT-TWO');
  const onNew = await saveLead(kimNew.browser, 'KNOWN-TEXT-ON-NEW');
  assert.equal(await leadOf(danaNew.browser, onNew), 'KNOWN-TEXT-ON-NEW');
  const afterwards = await office(danaNew.browser);
  assert.deepEqual([afterwards.computers.map((one) => one.name), afterwards.problem], [['BACK-OFFICE'], null]);
  step('a person leaves the old main computer and joins the new one with its text: they sign in with the password and the authenticator they have, and work there');

  // A new connection on the old main computer, as after a lost backup or a stolen computer.
  const renewing = await atWork(dana, main, clock);
  await atWork(robin, join1, clock);
  const oldText = (await renewing.sure('GET', '/api/crm/team/office/connection')).text;
  assert.deepEqual([inText(oldText).id, inText(oldText).cert], [TEAM, CERT]);
  await renewing.sure('POST', '/api/crm/team/office/new-connection', { password: dana.password, code: await nextCode(dana, clock) });
  // The admin's own session goes on; every other one is over.
  const newest = (await renewing.sure('GET', '/api/crm/team/office/connection')).text;
  assert.notEqual(inText(newest).id, TEAM);
  assert.notEqual(inText(newest).cert, CERT);
  assert.equal(sql(mainDb, 'SELECT count(*) FROM team_sessions'), '1');
  assert.ok((await history(renewing)).some((line) => line.what === 'office-changed' && /made a new connection for the team\. Everybody has to leave the team, join again with a new text and sign in again\.$/.test(line.text)));
  await until('the door of the old main computer to open again', () => openPorts(join2, MOVED_ALONE).includes(4621));
  // A computer that joined before finds no main computer of its team any more, and nothing of it gets through.
  await until('join1 to lose the main computer', () => health(join1).main === 'away');
  await until('join1 to say that something else answers', async () => /it is not the main computer of your team/.test((await browserAt(join1).get('/')).text), 300_000);
  assert.equal((await robin.browser.get('/api/crm/session')).status, 503);
  // Somebody who took the old text along joins with it on another computer: the door does not know the old id.
  assert.equal(inside(guest, [SERVER, 'join-text', '/data/joined.json'], { input: oldText }).ok, true);
  await startJoin(guest);
  await wait(40_000);
  assert.notEqual(health(guest).main, 'here');
  assert.equal(inside(guest, [`${TOOLS}/ask.mjs`, 'tls', MOVED_ALONE, '4621', JSON.stringify({ headers: { 'x-team': TEAM } })]).status, 404);
  assert.deepEqual((await office(renewing)).computers, []);
  step('a new connection on the old main computer, after the password and a code: a new certificate and a new id of the team; every session but the admin\'s is over; a computer that joined before gets nothing through, and the old text is worth nothing at the door');
  // The person leaves, joins again with the new text and signs in again.
  await stopProgram(join1);
  docker(['exec', join1, 'rm', '-f', '/data/joined.json']);
  const back = await joinTeam(join1, newest);
  assert.deepEqual([back.name, back.once], [NAME, null]);
  assert.equal(await stepOf(browserAt(join1)), 'sign-in');
  robin.browser = await signIn(browserAt(join1), clock, robin);
  assert.equal(await leadOf(robin.browser, first), 'KNOWN-TEXT-ONE');
  assert.deepEqual((await office(renewing)).computers.map((one) => one.name), ['RECEPTION']);
  step('the person leaves the team, joins again with the new text, signs in again and works on');

  // Team mode off on the old main computer: the door is shut at once, on every address, and the data stays.
  const admin = await atWork(dana, main, clock);
  assert.deepEqual(openPorts(join1, MOVED_ALONE), [4621]);
  const code = await nextCode(dana, clock);
  const from = Date.now();
  assert.equal((await admin.sure('POST', '/api/crm/team/office/off', { password: dana.password, code })).ok, true);
  assert.deepEqual(openPorts(join1, MOVED_ALONE), []);
  assert.ok(Date.now() - from < 15_000, 'shut when the answer has come and one look was taken');
  assert.deepEqual(openPorts(stranger, ON_STREET), []);
  assert.deepEqual(scan(guest, MOVED_ALONE), []);
  assert.deepEqual(listensOutward(main), []);
  await until('join1 to say that the main computer does not answer', () => health(join1).main === 'away');
  assert.equal((await robin.browser.get('/api/crm/session')).status, 503);
  const one = browserAt(main);
  assert.deepEqual(await one.sure('GET', '/api/team/state'), { mode: 'solo', step: 'in', team: null });
  assert.deepEqual([await leadOf(one, before), await leadOf(one, first), await leadOf(one, stillOld)], ['KNOWN-TEXT-BEFORE', 'KNOWN-TEXT-ONE', 'KNOWN-TEXT-STILL-OLD']);
  assert.equal(await leadOf(kimNew.browser, onNew), 'KNOWN-TEXT-ON-NEW', 'the new main computer is not touched by it');
  step('team mode off on the old main computer: its port is closed from another computer at once, not one of 65535 ports is open afterwards, the joined computer says so, and the one person has every record without a sign-in');

  // Nothing secret in what the programs wrote.
  for (const [container, file] of [[main, '/data/server.log'], [fresh, '/data/server.log'], [join1, '/data/join.log'], [join2, '/data/join.log']]) {
    const found = inside(container, [`${TOOLS}/ask.mjs`, 'find', file, TEAM, inText(newest).id, TOKEN, ...Object.values(PASSWORDS), dana.secret, robin.secret, kim.secret, joinedRobin.once, lateToken, 'made-up-password-of-the-try']);
    assert.ok(found.bytes > 0, `${container} ${JSON.stringify(found)}`);
    assert.deepEqual(found.found, [], `${container} ${file}`);
  }
  step('no log of a main or joined computer holds a password, a secret of an authenticator, a token, the id of the team or the password of the database');

  console.log(`\nAll ${done.length} steps passed.`);
} catch (error) {
  // What the programs in the containers wrote, for whoever looks into a step that failed.
  for (const name of machines) {
    const log = docker(['exec', name, 'sh', '-c', 'tail -n 15 /data/*.log 2>/dev/null; cat /data/office-here.json /data/flood.json 2>/dev/null; test -f /data/server.log && cat /proc/net/route'], { check: false, limit: 20_000 });
    if (log) console.log(`--- ${name}\n${log}`);
  }
  throw error;
} finally {
  rmSync(stick, { recursive: true, force: true });
  if (!process.argv.includes('--keep')) clean();
}
