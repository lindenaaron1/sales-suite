// What a person does at the pages of the program, for the tries of a team: a browser that keeps its cookies, the code of
// an authenticator app, and the steps of turning a team on, inviting, taking an invitation and signing in.
// Everything goes through the addresses a page itself uses. Nothing here reaches into the program.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text) {
  let bits = '';
  for (const letter of text.replace(/=+$/, '').toUpperCase()) bits += BASE32.indexOf(letter).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** The code an authenticator app shows in one step of 30 seconds, worked out from the standard. */
export function appCode(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const from = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * A code of the person's app that was not used before. The program takes the code of the present step and of the one
 * before and after it, and each code once. `clock()`: the time of the main computer in milliseconds.
 */
export async function nextCode(person, clock) {
  const step = Math.max(Math.floor(clock() / 30_000), (person.lastStep ?? 0) + 1);
  while (step > Math.floor(clock() / 30_000) + 1) await wait(1000);
  person.lastStep = step;
  return appCode(person.secret, step);
}

/**
 * A browser at one computer. `send(method, path, body, headers)` makes one request to the program there and gives
 * `{ status, text, cookies }`. The browser keeps the cookies it is sent and names the page it is on, as a page of the program does.
 */
export class Browser {
  cookies = new Map();

  constructor(send, origin = 'http://127.0.0.1:4620') {
    this.send = send;
    this.origin = origin;
  }

  get cookie() { return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '); }

  async ask(method, path, body, headers = {}) {
    const answer = await this.send(method, path, body, { ...(this.cookie && { cookie: this.cookie }), ...(method !== 'GET' && { origin: this.origin }), ...headers });
    for (const line of answer.cookies ?? []) {
      const [pair, ...attributes] = line.split(';').map((part) => part.trim());
      const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (value === '' || attributes.some((one) => /^max-age=0$/i.test(one))) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return { ...answer, json: () => JSON.parse(answer.text) };
  }

  get(path, headers) { return this.ask('GET', path, undefined, headers); }
  post(path, body = {}, headers) { return this.ask('POST', path, body, headers); }

  /** The answer must be 200; gives what it holds. */
  async sure(method, path, body, what = `${method} ${path}`) {
    const answer = await this.ask(method, path, body);
    assert.equal(answer.status, 200, `${what}: ${answer.status ?? answer.error} ${String(answer.text ?? '').slice(0, 300)}`);
    return answer.json();
  }
}

/** Sets up the authenticator from a session that has come as far as that, and leaves the browser signed in. */
export async function setUp(browser, clock, person) {
  const { secret } = await browser.sure('POST', '/api/team/authenticator', {}, 'starting the authenticator');
  assert.match(secret, /^[A-Z2-7]{16,}$/);
  person.secret = secret;
  const { codes } = await browser.sure('POST', '/api/team/authenticator/confirm', { code: await nextCode(person, clock) }, 'confirming the authenticator');
  assert.ok(codes.length >= 8, 'recovery codes are shown once');
  return person;
}

/**
 * The one person of a program turns it into the main computer of an office and becomes its first admin, in the three steps
 * of the page: the form, the first code of the authenticator, and the last request after the recovery codes were shown.
 * `between()` runs before the last step, while nothing has changed yet. The browser is signed in afterwards.
 */
export async function turnOn(browser, clock, { team, name, loginName, password }, between = async () => undefined) {
  const person = { loginName, password, browser };
  // `start` names this start, and the two steps that follow send it back.
  const { secret, start } = await browser.sure('POST', '/api/crm/team/office/on', { team, name, loginName, password, again: [] }, 'turning the team on');
  assert.match(secret, /^[A-Z2-7]{16,}$/);
  person.secret = secret;
  const { codes } = await browser.sure('POST', '/api/crm/team/office/on/confirm', { code: await nextCode(person, clock), start }, 'the first code of the first admin');
  assert.ok(codes.length >= 8, 'recovery codes are shown once');
  await between();
  const finished = await browser.sure('POST', '/api/crm/team/office/on/finish', { start }, 'the last step of turning the team on');
  assert.equal(finished.step, 'in');
  return person;
}

/** An admin adds somebody. Gives the id and the text that the admin sends them. */
export async function addPerson(admin, { loginName, firstName, lastName, role = 'rep' }) {
  const { person, text } = await admin.sure('POST', '/api/crm/team/people', { firstName, lastName, loginName, email: `${loginName}@example.com`, title: '', phone: '', role, managerId: null, apps: null }, `adding ${loginName}`);
  assert.match(text, /^SalesSuiteTeam1\//);
  return { id: person.id, text };
}

/** Somebody takes their invitation in a browser: a password of their own, then their authenticator. They are signed in afterwards. */
export async function takeInvitation(browser, clock, once, { loginName, password }) {
  const looked = await browser.sure('POST', '/api/team/invitation/look', { token: once }, 'looking at the invitation');
  assert.equal(typeof looked, 'object');
  const taken = await browser.sure('POST', '/api/team/invitation', { token: once, password }, 'taking the invitation');
  assert.equal(taken.step, 'set-up');
  return setUp(browser, clock, { loginName, password, browser });
}

/** Signs somebody in with both steps, in the browser that is given. */
export async function signIn(browser, clock, person) {
  const first = await browser.sure('POST', '/api/team/sign-in', { loginName: person.loginName, password: person.password }, `the password of ${person.loginName}`);
  assert.equal(first.step, 'second-step');
  const second = await browser.sure('POST', '/api/team/second-step', { code: await nextCode(person, clock) }, `the code of ${person.loginName}`);
  assert.equal(second.step, 'in');
  return browser;
}

/** How far this browser has come: `sign-in`, `second-step`, `set-up` or `in`. */
export const stepOf = async (browser) => (await browser.sure('GET', '/api/team/state')).step;
