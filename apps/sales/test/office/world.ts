import { once } from 'node:events';
import { createServer } from 'node:net';
import type { ClosableDatabase } from '@sales-suite/platform/db';
import { OfficeDoor, type DoorOptions } from '../../src/server/office/door.js';
import type { Door } from '../../src/server/office/office.js';
import { teamOf } from '../../src/server/team/state.js';
import { appCode, codeOf, DESKTOP_TOKEN, later, OTHER_PASSWORD, teamWorld, turnOn, type Member, type TeamWorld } from '../server/sign-in/world.js';

/** This computer's inner address: the only one a test listens on. */
export const INNER = { name: 'lo', address: '127.0.0.1', bits: 8 } as const;

/** How an AI program on the main computer of the tests starts its connection: paths with the name of an account of that computer. */
export const MAIN_AI = { node: 'C:\\Users\\dana\\AppData\\node.exe', script: 'C:\\Users\\dana\\AppData\\mcp.mjs' } as const;

/** A port that is free right now on this computer's inner address. */
export async function freePort(): Promise<number> {
  const probe = createServer().listen({ host: '127.0.0.1', port: 0 });
  await once(probe, 'listening');
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, 'close');
  return port;
}

/** The real office door, opened on this computer's inner address instead of a network, and letting in what comes from there. */
export function innerDoor(options: DoorOptions, wanted: () => number): Door & { readonly real: OfficeDoor } {
  const real = new OfficeDoor({ ...options, lets: () => true });
  return { real, get port() { return real.port; }, get addresses() { return real.addresses; }, open: () => real.open([INNER], wanted()), close: () => real.close() };
}

/** What the part that keeps people writes when a team is turned on in an office. */
export async function turnTeamOn(db: ClosableDatabase, teamId: string, mode: 'solo' | 'office' | 'server' = 'office'): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS team_state (mode text NOT NULL, team text, team_id text, since timestamptz)');
  await db.query('DELETE FROM team_state');
  await db.query('INSERT INTO team_state (mode, team, team_id, since) VALUES ($1, $2, $3, now())', [mode, 'Example Team', teamId]);
}

export interface OfficeWorld extends TeamWorld {
  readonly teamId: string;
  /** The first admin, signed in on the main computer itself with both steps. */
  readonly admin: Member;
  /** What the desktop program of the main computer sends. */
  readonly desktopToken: string;
  readonly stopped: { count: number };
  /** The port the office door opens on next. */
  wanted: number;
}

/**
 * A main computer in one program: the real server, in which a person turned team mode on and set up their authenticator.
 * Its office door opened by that, on this computer's inner address, and the rule for an admin who can sign in is the real one.
 */
export async function officeWorld(): Promise<OfficeWorld> {
  const door = { wanted: await freePort() };
  const stopped = { count: 0 };
  const world = await teamWorld({
    office: true,
    // The machine is a made-up one: no test of the doors asks this computer what it is.
    core: { office: { canTurnOn: true, computerName: 'FRONT-DESK', windows: null, machine: async () => ({ system: 'c'.repeat(64) }), door: (options) => innerDoor(options, () => door.wanted) } },
    app: { shutdown: { token: DESKTOP_TOKEN, stop: () => { stopped.count += 1; } }, aiCommand: MAIN_AI },
  });
  const admin = await turnOn(world);
  const teamId = (await teamOf(world.core.db)).id;
  if (!teamId) throw new Error('The team has no id.');
  return {
    ...world, teamId, admin, desktopToken: DESKTOP_TOKEN, stopped,
    get wanted() { return door.wanted; }, set wanted(port: number) { door.wanted = port; },
  };
}

/** A browser on a joined computer: it asks at that computer's small door, keeps the cookies it is given and sends them back. */
export class FarBrowser {
  readonly cookies = new Map<string, string>();

  constructor(readonly base: string) {}

  /** What this browser sends in the header `Cookie`. */
  get cookie(): string { return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '); }

  /** Like a page of the program: everything that is not a plain question names the page it comes from. */
  async ask(method: string, path: string, body?: unknown, headers: Readonly<Record<string, string>> = {}): Promise<Response> {
    const answer = await fetch(`${this.base}${path}`, {
      method, redirect: 'manual',
      headers: { ...(this.cookie && { cookie: this.cookie }), ...(method !== 'GET' && { origin: this.base }), ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    for (const line of answer.headers.getSetCookie()) this.#keep(line);
    return answer;
  }

  /** A browser at another door of this computer with the same cookies: cookies don't know ports. */
  at(base: string): FarBrowser {
    const other = new FarBrowser(base);
    for (const [name, value] of this.cookies) other.cookies.set(name, value);
    return other;
  }

  get = (path: string, headers?: Readonly<Record<string, string>>): Promise<Response> => this.ask('GET', path, undefined, headers);
  post = (path: string, body: unknown = {}, headers?: Readonly<Record<string, string>>): Promise<Response> => this.ask('POST', path, body, headers);

  #keep(line: string): void {
    const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
    const [name, value] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
    const expires = attributes.find((a) => /^expires=/i.test(a))?.slice(8);
    if (value === '' || attributes.some((a) => /^max-age=0$/i.test(a)) || (expires !== undefined && Date.parse(expires) < Date.now())) this.cookies.delete(name);
    else this.cookies.set(name, value);
  }
}

/** Somebody of the team at a joined computer. */
export interface FarMember {
  readonly loginName: string;
  readonly password: string;
  /** The secret of their authenticator app. */
  readonly secret: string;
  readonly browser: FarBrowser;
}

async function sure(answer: Response, what: string): Promise<any> {
  const text = await answer.text();
  if (answer.status !== 200) throw new Error(`${what}: ${answer.status} ${text}`);
  return JSON.parse(text);
}

/**
 * Somebody takes their invitation at a joined computer, through its small door: a password of their own, then their authenticator.
 * `once` is what the text for "Join a team" carried. They are signed in at that computer afterwards.
 */
export async function takeInvitationAt(world: TeamWorld, base: string, once: string, loginName: string, password = OTHER_PASSWORD): Promise<FarMember> {
  const browser = new FarBrowser(base);
  await sure(await browser.post('/api/team/invitation', { token: once, password }), 'The invitation could not be taken');
  const { secret } = await sure(await browser.post('/api/team/authenticator'), 'The authenticator could not be started') as { secret: string };
  later(world);
  await sure(await browser.post('/api/team/authenticator/confirm', { code: appCode(secret, world.clock.now) }), 'The authenticator could not be confirmed');
  return { loginName, password, secret, browser };
}

/** Signs somebody in at a joined computer with both steps, in a new browser there. */
export async function signInAt(world: TeamWorld, base: string, member: Pick<FarMember, 'loginName' | 'password' | 'secret'>): Promise<FarBrowser> {
  const browser = new FarBrowser(base);
  const first = await sure(await browser.post('/api/team/sign-in', { loginName: member.loginName, password: member.password }), 'The password was not taken') as { step: string };
  if (first.step !== 'second-step') throw new Error(`After the password comes the code, not ${first.step}.`);
  await sure(await browser.post('/api/team/second-step', { code: codeOf(world, member) }), 'The code was not taken');
  return browser;
}
