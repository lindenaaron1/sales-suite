import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';
import { Refusal } from '@sales-suite/app-builder';
import type { TeamMode } from '@sales-suite/platform/team-api';
import type { Core } from '../core/core.js';
import type { SalesUser } from '../core/users.js';
import { throughOffice } from '../office/door.js';
import { findAiKey, KEY_START, type AiKey } from './ai-keys.js';
import { personById } from './people.js';
import type { Visit } from './sign-in.js';
import { MAKE_A_KEY, SignInFirst, TOO_OFTEN, WaitFirst } from './sign-in-errors.js';
import { addressGroup, FOR_A_KEY, isPrivateAddress, isThisComputer, plainAddress, type Counted } from './sign-in-tries.js';
import { describeDevice, endSession, findSession, hashOf, isAlive, seen, stillAlive, tidySessions } from './sessions.js';
import { tidyInvitations } from './invitations.js';
import { tidyLog } from './log.js';
import { idleMinutesOf, teamOf, type Team } from './state.js';

/**
 * The names of the two cookies. Other programs answer at 127.0.0.1 too, and cookies don't know ports, so the names say whose they are.
 * On a server the page is https: there the name itself tells the browser to take the cookie from this host only, over https only.
 * That goes by how the program runs, never by how one request arrived.
 */
export const cookieNames = (mode: TeamMode): { readonly session: string; readonly device: string } =>
  (mode === 'server' ? { session: '__Host-sales-suite-session', device: '__Host-sales-suite-device' } : { session: 'sales-suite-session', device: 'sales-suite-device' });

/** Who a request comes from, worked out before its body is read. */
export interface Visitor {
  readonly team: Team;
  readonly visit: Visit;
  /** The person who is signed in with both steps, or whose key the program brought. Null: nobody, or not far enough. Without a team nobody signs in, and this stays null. */
  readonly user: SalesUser | null;
  readonly key: AiKey | null;
  /** An AI program asks, not a page. */
  readonly ai: boolean;
  /** The browser sent a session cookie that leads nowhere any more. */
  readonly stale: boolean;
}

const header = ({ headers }: FastifyRequest, name: string): string => String(headers[name] ?? '');

/** Headers that only something between the visitor and this program adds. */
const viaProxy = ({ headers }: FastifyRequest): boolean => 'forwarded' in headers || 'via' in headers || Object.keys(headers).some((name) => name.startsWith('x-forwarded-'));

/**
 * Whether the request was made on this computer itself and came straight to the program's own door: not through the door for the
 * other computers of an office, and not through anything that passes requests on.
 */
export const fromThisComputer = (request: FastifyRequest): boolean => isThisComputer(request.socket.remoteAddress) && !throughOffice(request.raw) && !viaProxy(request);

/**
 * The address a request comes from. On a server for a team the web server in front passes every request on, so the address of the
 * connection is always its own: there, and only when the connection comes from the server's own network, the last entry of
 * `X-Forwarded-For` counts, which is the one that web server wrote itself. Anywhere else the header is somebody's claim and is not read.
 */
export function addressOf(request: FastifyRequest, mode: TeamMode): string {
  const peer = plainAddress(request.socket.remoteAddress);
  if (mode !== 'server' || !isPrivateAddress(peer)) return peer;
  const said = header(request, 'x-forwarded-for').split(',').at(-1)!.trim();
  return isIP(said) !== 0 ? plainAddress(said) : peer;
}

/** The key an AI program sends: in `Authorization: Bearer`, or in `x-ai-key`. The first one that is there counts. */
function keyOf(request: FastifyRequest): string | null {
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(header(request, 'authorization'))?.[1];
  return bearer ?? (header(request, 'x-ai-key').trim() || null);
}

/** How often a cookie of this name stands in a request. A space before the `=` is dropped, as the reader of the cookies drops it. */
const timesSent = (request: FastifyRequest, name: string): number => header(request, 'cookie').split(';').filter((part) => part.includes('=') && part.split('=')[0]!.trim() === name).length;

/** Whether a request calls itself an AI program, or brings what looks like a key. */
export const looksLikeAi = (request: FastifyRequest): boolean => header(request, 'x-ai') !== '' || (keyOf(request)?.startsWith(KEY_START) ?? false);

export const NOTHING_HERE = 'There is nothing at this address.';
const NO_KEY = 'This key is not known. It may have been cancelled. The person makes a new one in Sales Suite under Settings, AI connection.';
const KEY_NEEDED = 'In a team an AI program needs a key. The person makes one in Sales Suite under Settings, AI connection.';
const NOT_BOTH = 'A request brings a key or a session, never both.';

/**
 * Counts a key that is not known, and gives the seconds it has to wait. Nobody guesses 256 random bits: the count only slows a program
 * that goes on asking with a key that was cancelled, and it is that key's own. Nothing else waits for it: no other key, no invitation,
 * nobody's sign-in. An address that sends very many unknown keys gets no more counts, so it can't fill the table with them.
 */
async function unknownKey(core: Core, key: string, address: string, now: Date): Promise<number> {
  const { db, team: { tries } } = core;
  const own: Counted = { kind: 'key', hash: hashOf(key) };
  if (!(await tries.count(db, { kind: 'keys', address: addressGroup(address) ?? 'here' }, FOR_A_KEY, now)).allowed) return tries.waitOf(db, [own], now);
  const verdict = await tries.count(db, own, FOR_A_KEY, now);
  return verdict.allowed ? 0 : verdict.waitSeconds;
}

/**
 * Finds out who asks. In a program without a team nobody signs in: whoever reaches it on their own computer is its one person.
 * In a team a browser has a session and an AI program has a key. A program that brings both is refused, and so is one that calls
 * itself an AI and has no key: nothing on a person's computer may ride on the session of their browser.
 */
export async function whoAsks(core: Core, request: FastifyRequest, cookies: Readonly<Record<string, string | undefined>>): Promise<Visitor> {
  const db = core.pageDb;
  const team = await teamOf(db);
  const address = addressOf(request, team.mode);
  if (team.mode === 'solo') {
    // The one person is whoever sits at this computer. Nothing that comes through the door for the other computers of an office is them.
    if (throughOffice(request.raw)) throw new Refusal(404, NOTHING_HERE);
    return { team, visit: { address, device: '', mark: null, session: null }, user: null, key: null, ai: looksLikeAi(request), stale: false };
  }

  const names = cookieNames(team.mode);
  const now = core.now();
  // The name of a joined computer is believed only where such a computer comes in, and it is for show only.
  const visit = { address, device: describeDevice(header(request, 'user-agent'), throughOffice(request.raw) ? header(request, 'x-computer') : ''), mark: cookies[names.device] ?? null, here: fromThisComputer(request) };
  // A browser sends each of its cookies once. Two with the name of the session mean that something else put one beside it: neither is
  // believed, and the browser is told to drop what it has.
  const doubled = timesSent(request, names.session) > 1;
  const [key, token] = [keyOf(request), doubled ? null : cookies[names.session] ?? null];
  if (key !== null) {
    if (token !== null) throw new SignInFirst(NOT_BOTH);
    const found = await findAiKey(db, key);
    const user = found && await core.users.byId(db, found.userId, team);
    if (!found || !user) {
      const wait = await unknownKey(core, key, address, now);
      if (wait > 0) throw new WaitFirst(wait, TOO_OFTEN.key, MAKE_A_KEY);
      throw new SignInFirst(NO_KEY);
    }
    return { team, visit: { ...visit, session: null }, user, key: found, ai: true, stale: false };
  }
  if (header(request, 'x-ai') !== '') throw new SignInFirst(KEY_NEEDED);

  const session = token === null ? null : await findSession(core.db, token, now, idleMinutesOf(team));
  if (session?.step !== 'in') return { team, visit: { ...visit, session }, user: null, key: null, ai: false, stale: doubled || (token !== null && session === null) };
  const user = await core.users.byId(db, session.userId, team);
  if (user) return { team, visit: { ...visit, session }, user, key: null, ai: false, stale: false };
  // Somebody who was switched off since: the session goes with them.
  await endSession(core.db, session.hash);
  return { team, visit: { ...visit, session: null }, user: null, key: null, ai: false, stale: true };
}

/**
 * Writes down that the person was here. A request that a page makes by itself says so, and the page that waits for changes always asks
 * by itself: neither keeps a session alive that nobody sits at.
 */
export async function wasHere(core: Core, { visit: { session } }: Visitor, request: FastifyRequest, route: string): Promise<void> {
  if (session) await seen(core.db, session, core.now(), header(request, 'x-by-itself') === '' && route !== '/api/crm/changes');
}

/** In how many milliseconds the session of this visitor is over by itself. Null: there is none. */
export function overIn({ team, visit: { session } }: Visitor, now: Date): number | null {
  if (!session) return null;
  return Math.max(0, Math.min(session.ends.getTime(), session.lastClick.getTime() + idleMinutesOf(team) * 60_000) - now.getTime());
}

/** For a request that stayed open a while: whether the one who asked would still be let in now. */
export async function stillWelcome(core: Core, { team, visit: { session }, key, user }: Visitor): Promise<boolean> {
  if (team.mode === 'solo') return true;
  const now = core.now();
  const [fresh, person] = await Promise.all([teamOf(core.pageDb), user ? personById(core.pageDb, user.id) : null]);
  // The team was turned off meanwhile: nobody signs in any more, and other computers are cut off at their door.
  if (fresh.mode === 'solo') return true;
  if (person?.state !== 'active') return false;
  if (key) return (await core.pageDb.query('SELECT 1 FROM team_ai_keys WHERE id = $1', [key.id])).rows.length > 0;
  return session !== null && isAlive(session, now, idleMinutesOf(fresh)) && stillAlive(core.pageDb, session.hash, now, idleMinutesOf(fresh));
}

const TIDY_EVERY_MS = 3_600_000;
const tidiedAt = new WeakMap<Core, number>();

/** Now and then, after an answer: rows of sessions, invitations and counts that are over go. Nothing waits for it. */
export function tidyNowAndThen(core: Core): void {
  const at = Date.now();
  if (at - (tidiedAt.get(core) ?? 0) < TIDY_EVERY_MS) return;
  tidiedAt.set(core, at);
  core.background.start('team-tidy', async () => {
    const now = core.now();
    await tidySessions(core.db, now);
    await tidyInvitations(core.db, now);
    await core.team.tries.tidy(core.db, now);
    await tidyLog(core.db, now);
  });
}
