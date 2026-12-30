import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pathJoin } from 'node:path';
import { settleMode } from '../../../src/server/team/state.js';
import { PORT, serverWorld, type Answer, type ServerWorld, type WorldOptions } from '../world.js';

/** What the program on the desktop would send. Made up. */
export const DESKTOP_TOKEN = 'made-up-desktop-token-0123456789abcdef';
export const SITE = 'https://crm.example.com';
/** Made-up passwords that are long enough and not easy to guess. */
export const PASSWORD = 'plum harbor violin sixty';
export const OTHER_PASSWORD = 'candle orbit meadow thirteen';
export const THIRD_PASSWORD = 'gravel lantern sparrow ninety';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export interface TeamWorld extends ServerWorld {
  readonly folder: string;
}

/** A program in which a team can be turned on, with hashes that cost little. */
export async function teamWorld(options: WorldOptions = {}): Promise<TeamWorld> {
  const folder = mkdtempSync(pathJoin(tmpdir(), 'sign-in-world-'));
  const world = await serverWorld({
    ...options,
    core: { dataFolder: folder, office: { canTurnOn: true, computerName: 'FRONT-DESK', windows: null, ready: async () => true }, passwords: { cost: 10 }, ...options.core },
    app: { shutdown: { token: DESKTOP_TOKEN, stop: () => undefined }, ...options.app },
  });
  return {
    ...world, folder,
    async close() {
      await world.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** A visitor of the server for a team: their request arrives through the web server in front of it, which runs beside it. */
export const visitor = (address = '198.51.100.4'): From => ({ host: new URL(SITE).host, origin: SITE, address: '172.18.0.2', forwardedFor: address });

/** A server for a team at `SITE`, as it is right after its first start: nobody has claimed it. */
export async function teamServer(options: WorldOptions = {}): Promise<TeamWorld> {
  const world = await teamWorld({ ...options, core: { address: SITE, ...options.core }, app: { publicAddress: SITE, ...options.app } });
  await settleMode(world.core.db, true, world.clock.now);
  return world;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text: string): Buffer {
  let bits = '';
  for (const letter of text.replace(/=+$/, '').toUpperCase()) bits += BASE32.indexOf(letter).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** The code an authenticator app shows at this moment, worked out here from the standard and not with the server's own package. */
export function appCode(secret: string, at: Date, stepsOff = 0): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 30_000) + stepsOff));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const from = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export interface From {
  /** Where the request seems to come from; this computer without it. */
  readonly address?: string;
  readonly host?: string;
  readonly origin?: string;
  readonly userAgent?: string;
  /** What the web server in front of a team's server writes: the visitor's own address. */
  readonly forwardedFor?: string;
}

type Headers = Readonly<Record<string, string | undefined>>;

/** A browser: it keeps the cookies it is given, sends them back, and names the page it is on. */
export class Browser {
  readonly cookies = new Map<string, string>();
  /** Every `Set-Cookie` line this browser was sent, as it came. */
  readonly lines: string[] = [];

  constructor(readonly world: ServerWorld, readonly from: From = {}) {}

  get host(): string { return this.from.host ?? `127.0.0.1:${PORT}`; }
  get origin(): string { return this.from.origin ?? `http://${this.host}`; }

  /** A path that does not start with /api/ is one of the program's own routes. A header with the value `undefined` is left out. */
  send<T = any>(method: string, path: string, body?: unknown, headers: Headers = {}): Promise<Answer<T>> {
    return this.ask<T>(method, path.startsWith('/api/') ? path : `/api/crm${path}`, body, headers);
  }

  /** The address exactly as it is written here. */
  async ask<T = any>(method: string, address: string, body?: unknown, headers: Headers = {}): Promise<Answer<T>> {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const all: Headers = {
      host: this.host, origin: this.origin, 'sec-fetch-site': 'same-origin', 'user-agent': this.from.userAgent ?? CHROME, ...(cookie && { cookie }), ...(this.from.forwardedFor && { 'x-forwarded-for': this.from.forwardedFor }),
      ...(body !== undefined && { 'content-type': 'application/json' }), ...headers,
    };
    const answer = await this.world.app.inject({
      method: method as 'GET', url: address, headers: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)) as Record<string, string>,
      ...(body !== undefined && { payload: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }), ...(this.from.address && { remoteAddress: this.from.address }),
    });
    const sent = answer.headers['set-cookie'];
    for (const line of sent === undefined ? [] : Array.isArray(sent) ? sent : [String(sent)]) this.#keep(line);
    const json = String(answer.headers['content-type'] ?? '').startsWith('application/json');
    return { status: answer.statusCode, body: (json && answer.body !== '' ? answer.json() : answer.body) as T, headers: answer.headers, bytes: answer.rawPayload };
  }

  get = <T = any>(path: string, headers?: Headers): Promise<Answer<T>> => this.send<T>('GET', path, undefined, headers);
  post = <T = any>(path: string, body: unknown = {}, headers?: Headers): Promise<Answer<T>> => this.send<T>('POST', path, body, headers);

  #keep(line: string): void {
    this.lines.push(line);
    const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
    const [name = '', value = ''] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    const expires = attributes.find((a) => /^expires=/i.test(a))?.slice(8);
    const over = value === '' || attributes.some((a) => /^max-age=0$/i.test(a)) || (expires !== undefined && Date.parse(expires) < Date.now());
    if (over) this.cookies.delete(name);
    else this.cookies.set(name, value);
  }

  /** The last `Set-Cookie` line for a cookie of this name. */
  line(name: string): string | undefined {
    return [...this.lines].reverse().find((line) => line.startsWith(`${name}=`));
  }

  /** How far this browser has come, as the pages ask it. */
  async step(): Promise<string> {
    return (await this.get('/api/team/state')).body.step;
  }

  /** Another browser with a copy of this one's cookies: somebody who stole them, or a second window. */
  copy(from: From = this.from): Browser {
    const other = new Browser(this.world, from);
    for (const [name, value] of this.cookies) other.cookies.set(name, value);
    return other;
  }
}

/** Half a minute later: the next code of every authenticator app. */
export function later(world: ServerWorld, ms = 30_000): void {
  world.clock.now = new Date(world.clock.now.getTime() + ms);
}

export interface Member {
  readonly id: string;
  readonly loginName: string;
  password: string;
  /** The secret of their authenticator app. */
  secret: string;
  /** Recovery codes that were shown and not used yet. */
  codes: string[];
  readonly browser: Browser;
}

/** A fresh code of the member's app. The clock moves on first, so that no code is given twice. */
export function codeOf(world: ServerWorld, { secret }: Pick<Member, 'secret'>): string {
  later(world);
  return appCode(secret, world.clock.now);
}

/** What a member sends again for what only they may do: their password and a fresh code of their app. */
export const proof = (world: ServerWorld, member: Pick<Member, 'password' | 'secret'>): { readonly password: string; readonly code: string } => ({ password: member.password, code: codeOf(world, member) });

/** Sets up the authenticator from a session at the step `set-up`, and leaves the browser signed in. */
export async function setUp(world: ServerWorld, browser: Browser): Promise<{ readonly secret: string; readonly codes: string[] }> {
  const started = await browser.post('/api/team/authenticator');
  if (started.status !== 200) throw new Error(`The authenticator could not be started: ${started.status} ${JSON.stringify(started.body)}`);
  const { secret } = started.body as { secret: string };
  later(world);
  const confirmed = await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) });
  if (confirmed.status !== 200) throw new Error(`The authenticator could not be confirmed: ${confirmed.status} ${JSON.stringify(confirmed.body)}`);
  return { secret, codes: [...(confirmed.body as { codes: string[] }).codes] };
}

export const FIRST_ADMIN = { team: 'Example Office', name: 'Dana Ashdown', loginName: 'dana', password: PASSWORD } as const;

/**
 * Turns the team on in a program of one person, in its three steps: the form, the first code of the authenticator, and the last
 * request after the recovery codes were shown. The owner becomes the admin and is signed in. `again`: people of a team before who may sign in again.
 */
export async function turnOn(world: ServerWorld, from: From = {}, again: readonly string[] = [], browser = new Browser(world, from)): Promise<Member> {
  const on = await browser.post('/team/office/on', { ...FIRST_ADMIN, again });
  if (on.status !== 200) throw new Error(`The team could not be turned on: ${on.status} ${JSON.stringify(on.body)}`);
  const { secret, start } = on.body as { secret: string; start: string };
  later(world);
  const confirmed = await browser.post('/team/office/on/confirm', { code: appCode(secret, world.clock.now), start });
  if (confirmed.status !== 200) throw new Error(`The authenticator could not be confirmed: ${confirmed.status} ${JSON.stringify(confirmed.body)}`);
  const finished = await browser.post('/team/office/on/finish', { start });
  if (finished.status !== 200 || finished.body.step !== 'in') throw new Error(`Turning the team on could not be finished: ${finished.status} ${JSON.stringify(finished.body)}`);
  return { id: world.me, loginName: 'dana', password: PASSWORD, secret, codes: [...(confirmed.body as { codes: string[] }).codes], browser };
}

/** The token inside what an admin copies for a new person: behind `#` on a server, inside the text for "Join a team" in an office. */
export function tokenOf(text: string): string {
  if (text.includes('#')) return text.slice(text.indexOf('#') + 1);
  // The body is base64 and has slashes of its own; the sum behind it is eight figures.
  const body = /^SalesSuiteTeam1\/([A-Za-z0-9+/]+)\/[0-9a-f]{8}\/end$/.exec(text.replace(/\s+/g, ''))?.[1] ?? '';
  return (JSON.parse(Buffer.from(body, 'base64').toString('utf8')) as { once: string }).once;
}

export interface NewPerson { readonly loginName: string; readonly role?: string; readonly firstName?: string; readonly lastName?: string; readonly managerId?: string | null; readonly apps?: readonly string[] | null }

/** An admin adds somebody, with their password and a code again: both are asked unless they typed a code a moment ago. Gives the id and the token of the invitation. */
export async function addPerson(admin: Member, { loginName, role = 'rep', firstName = 'Robin', lastName = 'Birchwood', managerId = null, apps = null }: NewPerson): Promise<{ readonly id: string; readonly token: string; readonly text: string }> {
  const added = await admin.browser.post('/team/people', { firstName, lastName, loginName, email: `${loginName}@example.com`, title: '', phone: '', role, managerId, apps, ...proof(admin.browser.world, admin) });
  if (added.status !== 200) throw new Error(`The person could not be added: ${added.status} ${JSON.stringify(added.body)}`);
  const { person, text } = added.body as { person: { id: string }; text: string };
  return { id: person.id, token: tokenOf(text), text };
}

/** Somebody takes their invitation in a browser of their own, chooses a password and sets up their authenticator. */
export async function join(world: ServerWorld, admin: Member, person: NewPerson, password = OTHER_PASSWORD, from: From = admin.browser.from): Promise<Member> {
  const { id, token } = await addPerson(admin, person);
  const browser = new Browser(world, from);
  const taken = await browser.post('/api/team/invitation', { token, password });
  if (taken.status !== 200) throw new Error(`The invitation could not be taken: ${taken.status} ${JSON.stringify(taken.body)}`);
  return { id, loginName: person.loginName, password, ...await setUp(world, browser), browser };
}

/** Signs a member in with both steps, in a new browser unless one is given. */
export async function signIn(world: ServerWorld, member: Pick<Member, 'loginName' | 'password' | 'secret'>, browser: Browser = new Browser(world)): Promise<Browser> {
  const first = await browser.post('/api/team/sign-in', { loginName: member.loginName, password: member.password });
  if (first.status !== 200 || first.body.step !== 'second-step') throw new Error(`The password was not taken: ${first.status} ${JSON.stringify(first.body)}`);
  const second = await browser.post('/api/team/second-step', { code: codeOf(world, member) });
  if (second.status !== 200) throw new Error(`The code was not taken: ${second.status} ${JSON.stringify(second.body)}`);
  return browser;
}

/** Every row of every table of the team, as text: for looking whether something secret is in it. */
export async function teamTables(world: ServerWorld): Promise<Record<string, string>> {
  const { rows } = await world.core.db.query<{ name: string }>("SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name LIKE 'team\\_%' ORDER BY 1");
  const all: Record<string, string> = {};
  for (const { name } of rows) all[name] = JSON.stringify((await world.core.db.query(`SELECT * FROM "${name}"`)).rows);
  return all;
}

export const count = async (world: ServerWorld, table: string, where = 'true', values: readonly unknown[] = []): Promise<number> =>
  (await world.core.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, [...values])).rows[0]!.n;
