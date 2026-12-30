import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@sales-suite/platform';
import type { SessionRow } from '@sales-suite/platform/team-api';

/** `second-step`: the password was right. `set-up`: the authenticator has to be set up. `in`: signed in. */
export type Step = 'second-step' | 'set-up' | 'in';

const MINUTE = 60_000;
/** How long each step may take, and a whole session at the longest, whatever the person does. */
export const LIFE_MS: Readonly<Record<Step, number>> = { 'second-step': 10 * MINUTE, 'set-up': 15 * MINUTE, in: 7 * 24 * 60 * MINUTE };
/** The last click is written down this often at most. */
const WRITE_EVERY_MS = MINUTE;
/** Half sessions of one person at the same time; the oldest goes. */
const MOST_HALF = 5;

export interface Session {
  /** SHA-256 of the cookie's value. */
  readonly hash: string;
  /** What lists show. */
  readonly id: string;
  readonly userId: string;
  readonly step: Step;
  readonly started: Date;
  readonly lastSeen: Date;
  readonly lastClick: Date;
  readonly ends: Date;
  /** It began with a recovery code and not with a code of the app. */
  readonly byRecovery: boolean;
  /** When the person last typed a code in this session: at the sign-in, or for something that asked for one again. Null: never. */
  readonly provenAt: Date | null;
}

interface Row { readonly hash: string; readonly id: string; readonly user_id: string; readonly step: Step; readonly device: string; readonly address: string; readonly started: Date | string; readonly last_seen: Date | string; readonly last_click: Date | string; readonly ends: Date | string; readonly by_recovery: boolean; readonly proven_at: Date | string | null }

const COLUMNS = 'hash, id, user_id, step, device, address, started, last_seen, last_click, ends, by_recovery, proven_at';
const sessionOf = (r: Row): Session => ({ hash: r.hash, id: r.id, userId: r.user_id, step: r.step, started: new Date(r.started), lastSeen: new Date(r.last_seen), lastClick: new Date(r.last_click), ends: new Date(r.ends), byRecovery: r.by_recovery, provenAt: r.proven_at === null ? null : new Date(r.proven_at) });

/** 256 random bits. Only this hash of them is kept, so a copy of the database lets nobody in. */
export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Whether a session still counts at this moment. Only the server's clock is asked. */
export function isAlive({ step, started, lastClick, ends }: Pick<Session, 'step' | 'started' | 'lastClick' | 'ends'>, now: Date, idleMinutes: number): boolean {
  const at = now.getTime();
  // Started in the future: the clock was turned back, and nobody knows how old it is.
  if (started.getTime() > at || at >= ends.getTime() || at - started.getTime() >= LIFE_MS[step]) return false;
  return step !== 'in' || at - lastClick.getTime() < idleMinutes * MINUTE;
}

export interface NewSession {
  readonly userId: string;
  readonly step: Step;
  readonly device: string;
  readonly address: string;
  readonly now: Date;
  readonly byRecovery?: boolean;
  /** When a code was typed for it: now, or in the session whose place it takes. */
  readonly provenAt?: Date | null;
}

/** A new session with a token that was never seen before. Gives the token, which goes into the cookie and nowhere else. */
export async function startSession(db: Db, { userId, step, device, address, now, byRecovery = false, provenAt = null }: NewSession): Promise<string> {
  const token = newToken();
  const at = now.toISOString();
  await db.query(
    `INSERT INTO team_sessions (${COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz, $7::timestamptz, $8::timestamptz, $9::boolean, $10::timestamptz)`,
    [hashOf(token), randomBytes(12).toString('base64url'), userId, step, device.slice(0, 100), address.slice(0, 100), at, new Date(now.getTime() + LIFE_MS[step]).toISOString(), byRecovery, provenAt?.toISOString() ?? null]);
  if (step !== 'in') {
    await db.query(
      "DELETE FROM team_sessions WHERE user_id = $1 AND step <> 'in' AND hash NOT IN (SELECT hash FROM team_sessions WHERE user_id = $1 AND step <> 'in' ORDER BY started DESC, hash LIMIT $2::int)", [userId, MOST_HALF]);
  }
  return token;
}

/** The session of a cookie's value, when it still counts. One that is over is deleted on the way. */
export async function findSession(db: Db, token: string, now: Date, idleMinutes: number): Promise<Session | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const { rows: [row] } = await db.query<Row>(`SELECT ${COLUMNS} FROM team_sessions WHERE hash = $1`, [hashOf(token)]);
  if (!row) return null;
  const session = sessionOf(row);
  if (isAlive(session, now, idleMinutes)) return session;
  await endSession(db, session.hash);
  return null;
}

/** Whether a session that was found a while ago still counts: for a request that stays open. */
export async function stillAlive(db: Db, hash: string, now: Date, idleMinutes: number): Promise<boolean> {
  const { rows: [row] } = await db.query<Row>(`SELECT ${COLUMNS} FROM team_sessions WHERE hash = $1`, [hash]);
  return row !== undefined && isAlive(sessionOf(row), now, idleMinutes);
}

/** Writes down that the person was here. `click`: they did something themselves; a page that asks by itself keeps no session alive. */
export async function seen(db: Db, { hash, lastClick, lastSeen }: Session, now: Date, click: boolean): Promise<void> {
  const at = now.getTime();
  if (click && at - lastClick.getTime() >= WRITE_EVERY_MS) await db.query('UPDATE team_sessions SET last_click = $2::timestamptz, last_seen = $2::timestamptz WHERE hash = $1', [hash, now.toISOString()]);
  else if (!click && at - lastSeen.getTime() >= WRITE_EVERY_MS) await db.query('UPDATE team_sessions SET last_seen = $2::timestamptz WHERE hash = $1', [hash, now.toISOString()]);
}

/** The person typed a right code in this session a moment ago. */
export async function provenNow(db: Db, hash: string, now: Date): Promise<void> {
  await db.query('UPDATE team_sessions SET proven_at = $2::timestamptz WHERE hash = $1', [hash, now.toISOString()]);
}

/** Ends one session. Gives whether it was still there. */
export async function endSession(db: Db, hash: string): Promise<boolean> {
  return (await db.query('DELETE FROM team_sessions WHERE hash = $1 RETURNING 1 AS gone', [hash])).rows.length > 0;
}

/**
 * For what a signed-in person does that outlasts their session, inside the transaction that does it: holds the person's row and looks
 * whether the session is still there. A reset, a switching off and a sign-out everywhere end the sessions while they hold that row. So one
 * that came a moment ago is seen here, and one that comes now waits and then takes away what was made.
 */
export async function stillIn(tx: Db, { hash, userId }: Pick<Session, 'hash' | 'userId'>): Promise<boolean> {
  const { rows } = await tx.query("SELECT 1 FROM team_people WHERE user_id = $1 AND state = 'active' FOR UPDATE", [userId]);
  return rows.length > 0 && (await tx.query('SELECT 1 FROM team_sessions WHERE hash = $1', [hash])).rows.length > 0;
}

/** Ends every session of a person, half ones too, but the one named. Gives how many ended. */
export async function endSessionsOf(db: Db, userId: string, but: string | null = null): Promise<number> {
  const { rows } = await db.query('DELETE FROM team_sessions WHERE user_id = $1 AND ($2::text IS NULL OR hash <> $2) RETURNING 1 AS gone', [userId, but]);
  return rows.length;
}

/** Ends every session of everybody but the one named: nobody stays signed in at another computer. Gives how many ended. */
export async function endEverySession(db: Db, but: string | null): Promise<number> {
  const { rows } = await db.query('DELETE FROM team_sessions WHERE ($1::text IS NULL OR hash <> $1) RETURNING 1 AS gone', [but]);
  return rows.length;
}

/** Ends one session by the id that lists show, if it is this person's. */
export async function endSessionById(db: Db, userId: string, id: string): Promise<boolean> {
  const { rows } = await db.query('DELETE FROM team_sessions WHERE user_id = $1 AND id = $2 RETURNING 1 AS gone', [userId, id]);
  return rows.length > 0;
}

/** The sessions of a person who is signed in, the newest first. Neither the token nor its hash is in the list. */
export async function sessionsOf(db: Db, userId: string, current: string | null, now: Date, idleMinutes: number): Promise<SessionRow[]> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM team_sessions WHERE user_id = $1 AND step = 'in' ORDER BY started DESC, id`, [userId]);
  return rows.filter((r) => isAlive(sessionOf(r), now, idleMinutes)).map((r) => ({
    id: r.id, device: r.device, address: r.address, startedAt: new Date(r.started).toISOString(), lastSeenAt: new Date(r.last_seen).toISOString(), current: r.hash === current,
  }));
}

/** Rows of sessions that are over for everybody's setting. */
export async function tidySessions(db: Db, now: Date): Promise<void> {
  await db.query("DELETE FROM team_sessions WHERE ends <= $1::timestamptz OR started > $1::timestamptz OR (step = 'in' AND last_click < $1::timestamptz - interval '12 hours')", [now.toISOString()]);
}

const first = (text: string, pattern: RegExp): string | null => pattern.exec(text)?.[1] ?? null;

/** Such as "Chrome on Windows". The text comes from outside, so only words from here go into the list. */
export function describeDevice(userAgent: string, computer = ''): string {
  // A name that the program of a joined computer sends, believed at the office's door only and for show only.
  const name = computer.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);
  if (name) return `The Sales Suite program on ${name}`;
  const ua = userAgent.slice(0, 400);
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) && first(ua, /(Version)\//) ? 'Safari' : null;
  const system = /Windows NT/.test(ua) ? 'Windows' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? (system ? `A browser on ${system}` : 'A browser or a program');
}
