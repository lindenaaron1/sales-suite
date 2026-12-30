// The people of a made-up team, for trying a server: they use Sales Suite over the network as a browser and an authenticator app do.
//   node people.mjs <what> <address> [...]      see "what" at the end
// What they know (passwords, secrets, sessions) stays in the file state.json beside this one from one call to the next.
// CONNECT=host:port goes there in place of the address. INSECURE=1 takes any certificate: a stranger doesn't care whose it is.
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { request as plainRequest } from 'node:http';
import { request as secureRequest } from 'node:https';
import { connect } from 'node:net';

const [what, site = '', ...words] = process.argv.slice(2);
const STATE = new URL('./state.json', import.meta.url);
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { people: {}, records: {}, worthless: { sessions: [], invitations: [], keys: [] }, open: { invitations: [], keys: [] } };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

let faults = 0;
function check(text, right, more) {
  console.log(right ? `  ok    ${text}` : `  FAULT ${text}${more === undefined ? '' : `: ${JSON.stringify(more).slice(0, 700)}`}`);
  if (!right) faults += 1;
}
const same = (text, found, wanted) => check(text, JSON.stringify(found) === JSON.stringify(wanted), { found, wanted });

/** One request. `body`: JSON, or bytes with a content type of their own in `headers`. A header that is undefined is left out. */
function ask(method, path, { body, headers = {}, at = site, plain = false } = {}) {
  const address = new URL(path, at);
  const [host, port] = process.env.CONNECT ? process.env.CONNECT.split(':') : [address.hostname, address.port || (address.protocol === 'https:' ? 443 : 80)];
  const payload = body === undefined || Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  const all = { host: address.host, ...(!plain && { origin: address.origin, 'sec-fetch-site': 'same-origin' }), ...(payload && { 'content-type': 'application/json', 'content-length': payload.length }), ...headers };
  return new Promise((done, failed) => {
    const out = (address.protocol === 'https:' ? secureRequest : plainRequest)({
      method, host, port, path: address.pathname + address.search, agent: false, headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)),
      ...(process.env.INSECURE && { rejectUnauthorized: false }), ...(!/^[\d.]+$/.test(address.hostname) && { servername: address.hostname }),
    }, (back) => {
      const parts = [];
      back.on('data', (part) => parts.push(part)).on('error', failed).on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* a page or a file */ }
        done({ status: back.statusCode, headers: back.headers, text, json });
      });
    });
    out.setTimeout(60_000, () => out.destroy(new Error(`No answer in time: ${method} ${path}`)));
    out.on('error', failed).end(payload);
  });
}

/** A browser keeps the cookies it is given. */
class Browser {
  constructor(cookies = {}) { this.cookies = cookies; }
  async send(method, path, options = {}) {
    const cookie = Object.entries(this.cookies).map(([name, value]) => `${name}=${value}`).join('; ');
    const answer = await ask(method, path, { ...options, headers: { ...(cookie && { cookie }), ...options.headers } });
    for (const line of answer.headers['set-cookie'] ?? []) {
      const [pair, ...rest] = line.split(';');
      const [name, value] = [pair.slice(0, pair.indexOf('=')).trim(), pair.slice(pair.indexOf('=') + 1)];
      if (value === '' || rest.some((one) => /^\s*max-age=0$/i.test(one))) delete this.cookies[name];
      else this.cookies[name] = value;
    }
    return answer;
  }
  get(path) { return this.send('GET', path); }
  post(path, body = {}) { return this.send('POST', path, { body }); }
}
function good(answer, doing) {
  if (answer.status !== 200) throw new Error(`${doing}: ${answer.status} ${answer.text.slice(0, 400)}`);
  return answer.json;
}

/** The authenticator app of a person, by the standard. Each code counts once, so the next one is waited for. */
async function codeOf(person) {
  while (Math.floor(Date.now() / 30_000) <= (person.lastStep ?? 0)) await wait(500);
  person.lastStep = Math.floor(Date.now() / 30_000);
  const bits = [...person.secret.replace(/=+$/, '')].map((letter) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(person.lastStep));
  const mac = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)))).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
async function setUp(browser, person) {
  person.secret = good(await browser.post('/api/team/authenticator'), 'Starting the authenticator').secret;
  person.lastStep = 0;
  good(await browser.post('/api/team/authenticator/confirm', { code: await codeOf(person) }), 'Confirming the authenticator');
  person.cookies = browser.cookies;
}
async function signIn(login) {
  const person = state.people[login];
  const browser = new Browser();
  same(`${login}'s password is right, and not enough`, good(await browser.post('/api/team/sign-in', { loginName: login, password: person.password }), `The password of ${login}`), { step: 'second-step' });
  good(await browser.post('/api/team/second-step', { code: await codeOf(person) }), `The code of ${login}`);
  person.cookies = browser.cookies;
  // After a restore an admin is shown who can sign in again, and nobody else gets in before they have looked.
  if ((await browser.get('/api/team/state')).json.afterRestore) {
    const { people } = good(await browser.get('/api/crm/team/after-restore'), 'The people after the restore');
    check('after the restore the admin is shown who can sign in again', people.some((row) => row.loginName === login), people.map((row) => row.loginName));
    await proving(browser, person, 'POST', '/api/crm/team/after-restore/seen', { off: [] }, 'Having looked at the people');
  }
  return browser;
}
const as = (login) => new Browser(state.people[login].cookies);
/** What opens a way in asks for the password and a code again once the last code of the session is some minutes old: both go with it then. */
async function proving(browser, person, method, path, body, doing) {
  const first = await browser.send(method, path, { body });
  const asked = first.status === 400 && first.json?.errors?.some((error) => error.code === 'NEEDED');
  return good(asked ? await browser.send(method, path, { body: { ...body, password: person.password, code: await codeOf(person) } }) : first, doing);
}

/** Everybody's session, invitation and key of this place. After the next move they must be worth nothing. */
function leavePlace() {
  for (const person of Object.values(state.people)) {
    const session = Object.entries(person.cookies ?? {}).find(([name]) => name.endsWith('session'))?.[1];
    if (session) state.worthless.sessions.push(session);
    delete person.cookies;
  }
  for (const kind of ['invitations', 'keys']) state.worthless[kind].push(...state.open[kind].splice(0));
}

const PASSWORDS = ['plum harbor violin sixty', 'candle orbit meadow thirteen', 'gravel lantern sparrow ninety', 'ribbon walnut glacier forty'];
/** The text an admin copies: an address with the token behind #, or in an office the text for "Join a team". */
const tokenOf = (text) => (text.includes('#') ? text.slice(text.indexOf('#') + 1).trim() : JSON.parse(Buffer.from(/^SalesSuiteTeam1\/([^]+)\/[0-9a-f]{8}\/end$/.exec(text.replace(/\s+/g, ''))[1], 'base64').toString('utf8')).once);

async function lead(browser, name, doing) {
  const { id } = good(await browser.post('/api/crm/records/Lead', { values: { LastName: name, Company: 'Example Test Company' }, allowDuplicate: true }), doing);
  state.records[name] = id;
  return id;
}
async function file(browser, recordId, text) {
  const line = '----made-up-boundary';
  const body = Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="recordId"\r\n\r\n${recordId}\r\n--${line}\r\nContent-Disposition: form-data; name="file"; filename="note.txt"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${line}--\r\n`);
  state.file = { id: good(await browser.send('POST', '/api/crm/files', { body, headers: { 'content-type': `multipart/form-data; boundary=${line}` } }), 'Adding a file').id, text };
}
async function leadsSeenBy(browser) {
  const { records } = good(await browser.post('/api/crm/query', { object: 'Lead', fields: ['LastName'], limit: 2000 }), 'The leads');
  return Object.entries(state.records).filter(([, id]) => records.some((record) => record.id === id)).map(([name]) => name).sort();
}
async function peopleSeenBy(browser) {
  const rows = good(await browser.get('/api/crm/team/people'), 'The people');
  return rows.map((row) => [row.loginName, row.id, row.role, row.managerId, row.state, row.hasAuthenticator]).sort((a, b) => a[0].localeCompare(b[0]));
}

const commands = {
  /** alone: one person without a sign-in has a record with a file. */
  async alone() {
    const me = new Browser();
    same('one person needs no sign-in', (await me.get('/api/team/state')).json, { mode: 'solo', step: 'in', team: null });
    await file(me, await lead(me, 'Alone', 'A record of the one person'), 'a file from the time alone');
    state.owner = good(await me.get('/api/crm/session'), 'The session').user.id;
  },
  /** office: that person turns team mode on, two people join, one is invited, and an AI program gets a key. */
  async office() {
    const dana = state.people.dana = { password: PASSWORDS[0] };
    const admin = new Browser();
    // Three steps: the form, the first code of the authenticator, and the last one after the recovery codes were shown.
    const { secret, start } = good(await admin.post('/api/crm/team/office/on', { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: dana.password, again: [] }), 'Turning the team on');
    dana.secret = secret;
    dana.lastStep = 0;
    good(await admin.post('/api/crm/team/office/on/confirm', { code: await codeOf(dana), start }), 'The first code of the authenticator');
    same('one person still needs no sign-in', (await new Browser().get('/api/team/state')).json.mode, 'solo');
    same('the team is on after the last step', good(await admin.post('/api/crm/team/office/on/finish', { start }), 'The last step of turning the team on'), { step: 'in' });
    dana.cookies = admin.cookies;
    dana.id = state.owner;
    const add = async (loginName, firstName, role, managerId) => {
      const { person, text } = await proving(admin, dana, 'POST', '/api/crm/team/people', { firstName, lastName: 'Example', loginName, email: `${loginName}@example.com`, title: '', phone: '', role, managerId, apps: null }, `Adding ${loginName}`);
      return { id: person.id, token: tokenOf(text) };
    };
    const join = async (loginName, firstName, role, managerId, password) => {
      const { id, token } = await add(loginName, firstName, role, managerId);
      const browser = new Browser();
      good(await browser.post('/api/team/invitation', { token, password }), `${loginName} joins`);
      state.people[loginName] = { id, password };
      await setUp(browser, state.people[loginName]);
      await lead(browser, `${firstName}'s`, `A record of ${loginName}`);
      return id;
    };
    await join('robin', 'Robin', 'rep', await join('mia', 'Mia', 'manager', dana.id, PASSWORDS[1]), PASSWORDS[2]);
    state.open.invitations.push((await add('sam', 'Sam', 'rep', null)).token);
    // A key is made only with the person's password again, and a code when their last one is a while ago.
    same('no key without the password', (await admin.post('/api/crm/team/ai-keys', { label: 'Test' })).status, 400);
    state.open.keys.push(good(await admin.post('/api/crm/team/ai-keys', { label: 'Test', password: dana.password, code: await codeOf(dana) }), 'A key').key);
    good(await admin.send('PUT', '/api/crm/ai', { body: { mode: 'records' } }), 'Opening the records to the AI');
    const key = state.open.keys[0];
    same('the key works here', (await ask('GET', '/api/crm/ai', { plain: true, headers: { 'x-ai': '1', authorization: `Bearer ${key}` } })).status, 200);
    state.list = await peopleSeenBy(admin);
    check('the team is there', state.list.length === 4, state.list);
  },
  /** first <code> <login>: the code from the server makes the first admin, once. */
  async first([code, login]) {
    const claim = (typed) => new Browser().post('/api/team/claim', { code: typed, team: 'Example Team', name: 'Dana Ashdown', loginName: login, password: PASSWORDS[3] });
    same('a wrong code makes nobody an admin', (await claim('ABCDEF-ABCDEF-ABCDEF-ABCDEF')).status, 400);
    const person = state.people[login] = { password: PASSWORDS[3] };
    const browser = new Browser();
    same('the right one does', (await browser.post('/api/team/claim', { code, team: 'Example Team', name: 'Dana Ashdown', loginName: login, password: person.password })).json, { step: 'set-up' });
    same('the session is not in before the authenticator is set up', (await browser.get('/api/crm/session')).status, 401);
    await setUp(browser, person);
    const { user } = good(await browser.get('/api/crm/session'), 'The session');
    same('they are the admin', user.role, 'admin');
    person.id = user.id;
    same('the code counts once', (await claim(code)).status, 404);
    check('the cookie is for this address and https only', Object.keys(browser.cookies).every((name) => name.startsWith('__Host-')), Object.keys(browser.cookies));
  },
  /** owner <login>: the person who had the program alone is this admin, with every record and file. */
  async owner([login]) {
    same('the admin is the person the records belonged to', state.people[login].id, state.owner);
    same('and sees them', await leadsSeenBy(as(login)), ['Alone']);
    same('and opens the file', (await as(login).get(`/api/crm/files/${state.file.id}/content`)).text, state.file.text);
  },
  /** leave: what is open here now belongs to the place that is left. */
  async leave() { leavePlace(); },
  /** old: nothing of the places before lets anybody in here. */
  async old() {
    const { sessions, invitations, keys } = state.worthless;
    const answers = [];
    for (const session of sessions) for (const name of ['sales-suite-session', '__Host-sales-suite-session']) answers.push((await new Browser({ [name]: session }).get('/api/crm/session')).status);
    check(`${sessions.length} sessions of before are worth nothing`, sessions.length > 0 && answers.every((status) => status === 401), answers);
    for (const token of invitations) same('an open invitation of before is worth nothing', [(await new Browser().post('/api/team/invitation/look', { token })).status, (await new Browser().post('/api/team/invitation', { token, password: PASSWORDS[3] })).status], [404, 404]);
    for (const key of keys) same('a key of an AI program of before is worth nothing', (await ask('GET', '/api/crm/ai', { plain: true, headers: { 'x-ai': '1', authorization: `Bearer ${key}` } })).status, 401);
  },
  /** everybody <mode>: the people sign in with what they had, and each sees what they saw. */
  async everybody([mode]) {
    same('the place', (await new Browser().get('/api/team/state')).json, { mode, step: 'sign-in', team: 'Example Office' });
    // This follows a restore: until an admin has looked at the people, the right password and code let nobody else in.
    const early = new Browser();
    good(await early.post('/api/team/sign-in', { loginName: 'mia', password: state.people.mia.password }), 'The password of mia');
    same('before an admin has looked at the people, nobody else gets in', (await early.post('/api/team/second-step', { code: await codeOf(state.people.mia) })).status, 403);
    const admin = await signIn('dana');
    same('everybody is there, with role and manager', await peopleSeenBy(admin), state.list);
    const every = Object.keys(state.records).sort();
    same('the admin sees every record', await leadsSeenBy(admin), every);
    same('and the file', (await admin.get(`/api/crm/files/${state.file.id}/content`)).text, state.file.text);
    same('the manager sees their own and their team\'s', await leadsSeenBy(await signIn('mia')), ["Mia's", "Robin's"]);
    const robin = await signIn('robin');
    same('the rep sees their own', await leadsSeenBy(robin), ["Robin's"]);
    same('and not the people', (await robin.get('/api/crm/team/people')).status, 403);
  },
  /** in <login>: signs in with both steps. */
  async in([login]) { await signIn(login); check(`${login} is in`, true); },
  /** make <name>: the signed-in admin makes a record. */
  async make([name, login = 'dana']) { await lead(as(login), name, 'A record'); },
  /** reset <login> <text>: the invitation that reset-admin shows gives the admin a new password and authenticator, and the old are worth nothing. */
  async reset([login, text]) {
    const person = state.people[login];
    const old = { ...person };
    same('the session of before is over', (await as(login).get('/api/crm/session')).status, 401);
    person.password = PASSWORDS[3];
    const browser = new Browser();
    good(await browser.post('/api/team/invitation', { token: tokenOf(text), password: person.password }), 'Taking the invitation');
    await setUp(browser, person);
    same('the admin is in again', good(await browser.get('/api/crm/session'), 'The session').user.id, person.id);
    same('the password of before is wrong now', (await new Browser().post('/api/team/sign-in', { loginName: login, password: old.password })).status, 400);
  },
  /** hour <0 to 23>: when the daily backup is made. */
  async hour([hour]) { good(await as('dana').send('PUT', '/api/crm/team/backup', { body: { folder: null, hour: Number(hour), keep: 14 } }), 'The hour of the backup'); check(`the hour of the daily backup is ${hour}`, true); },
  /** zone <zone>: what "today" goes by. */
  async zone([zone, login]) { const { user } = good(await as(login).get('/api/crm/session'), 'The session'); same('the program goes by the zone of the server', user.timeZone, zone); },
  /** visitor <address> <login>: the program knows the true address of somebody who signs in, whatever they write themselves. */
  async visitor([address, login]) {
    const send = Browser.prototype.send;
    Browser.prototype.send = function withClaims(method, path, options = {}) { return send.call(this, method, path, { ...options, headers: { ...options.headers, 'x-forwarded-for': '6.6.6.6', forwarded: 'for=6.6.6.6', 'x-real-ip': '6.6.6.6', 'x-desktop-token': 'x' } }); };
    const rows = good(await (await signIn(login)).get('/api/crm/team/sessions'), 'The sessions');
    same('the address of the visitor', rows.find((row) => row.current)?.address, address);
  },
  /** stranger <file API.md> <step>: somebody without a session gets the sign-in and nothing else. */
  async stranger([api, step]) {
    const host = new URL(site).host;
    same('the sign-in is asked for', [(await new Browser().get('/api/team/state')).json.step], [step]);
    const first = await ask('GET', '/', { plain: true });
    check('a page comes, over https only and not to be framed', first.status === 200 && first.text.includes('<html') && first.headers['strict-transport-security'] !== undefined && first.headers['content-security-policy'] !== undefined && first.headers.server === undefined, first.headers);
    for (const path of ['/sales/leads', '/settings/team', '/invitation', '/.env', '/server/server.mjs', '/backups/latest.zip', '/data/field-key', '/%2e%2e/%2e%2e/data/field-key']) {
      const page = await ask('GET', path, { plain: true });
      check(`${path} is the same empty page`, page.status === 404 || page.text === first.text, { status: page.status, text: page.text.slice(0, 80) });
    }
    for (const path of ['/', '/api/crm/session?x=1', '/sales/leads']) {
      const answer = await ask('GET', path, { plain: true, at: `http://${host}` });
      same(`http leads to https: ${path}`, [answer.status, answer.headers.location], [302, `${site}${path}`]);
    }
    const lines = [...readFileSync(api, 'utf8').matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `(\/[^`]+)` \|/gm)].map(([, method, path]) => [method, (path.startsWith('/api/') || path.startsWith('/assets/') ? path : `/api/crm${path}`).replace(/:\w+/g, 'x')]);
    check('the list of addresses was read', lines.length > 150, lines.length);
    // What a stranger may ask: the health, the state, the licences and signing out.
    const open = new Set(['GET /api/health', 'GET /api/team/state', 'GET /assets/licences.txt', 'POST /api/team/sign-out']);
    const wrong = [];
    for (const [method, path] of lines) {
      if (open.has(`${method} ${path}`)) continue;
      const { status, text } = await ask(method, path, method === 'GET' ? {} : { body: {} });
      if (path.startsWith('/api/crm/') ? status !== 401 : ![400, 401, 403, 404, 429].includes(status) || text.length > 600) wrong.push([method, path, status, text.slice(0, 80)]);
    }
    same(`none of ${lines.length - open.size} addresses answers`, wrong, []);
    same('an AI program without a key is refused', (await ask('GET', '/api/crm/ai', { plain: true, headers: { 'x-ai': '1' } })).status, 401);
    same('another website is refused', (await ask('GET', '/api/team/state', { headers: { origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' } })).status, 403);
    const named = await ask('GET', '/api/crm/session', { headers: { host: 'evil.example.com' } }).catch(() => ({ status: 0, text: '' }));
    check('another name is not answered', named.status !== 200 && !named.text.includes('sales'), named);
  },
  /** ports <host> <open ports>: all of them are tried. */
  async ports(open) {
    const found = [];
    let next = 1;
    const one = (port) => new Promise((done) => {
      const socket = connect({ host: site, port });
      const end = (yes) => { if (yes) found.push(port); socket.destroy(); done(); };
      socket.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(3000, () => end(false));
    });
    await Promise.all(Array.from({ length: 500 }, async () => { while (next <= 65_535) await one(next++); }));
    same('the ports that answer a stranger', found.sort((a, b) => a - b).map(String), open);
  },
};

if (!commands[what]) {
  console.error(`Use one of these: ${Object.keys(commands).join(', ')}`);
  process.exit(2);
}
await commands[what](words).catch((error) => check(what, false, error.message));
if (what !== 'stranger' && what !== 'ports') writeFileSync(STATE, JSON.stringify(state, null, 1));
process.exit(faults === 0 ? 0 : 1);
