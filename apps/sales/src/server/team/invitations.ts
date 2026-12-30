import type { Db } from '@sales-suite/platform';
import { codeHash, randomCode } from './otp.js';
import { hashOf, newToken } from './sessions.js';

/** `join`: a new person, or one whose whole sign-in was reset. `password`: a new password. `authenticator`: a new second step. */
export type InvitationKind = 'join' | 'password' | 'authenticator';

const HOUR = 3_600_000;
/** A new person has three days; a reset has one, like a code that is sent by e-mail. */
const LIFE_MS: Readonly<Record<InvitationKind, number>> = { join: 72 * HOUR, password: 24 * HOUR, authenticator: 24 * HOUR };
/** The code for the first admin of a server stops when there is an admin, or when a new code is made. The date only has to be far away. */
const CLAIM_LIFE_MS = 10 * 365 * 24 * HOUR;

export interface Invitation { readonly userId: string; readonly what: InvitationKind; readonly expires: Date }

interface Row { readonly user_id: string; readonly what: InvitationKind; readonly expires: Date | string }
const invitationOf = (row: Row | undefined): Invitation | null => (row ? { userId: row.user_id, what: row.what, expires: new Date(row.expires) } : null);

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A new invitation for a person. Every earlier one of theirs stops at this moment. Gives the token, which is shown once and kept nowhere. */
export async function invite(db: Db, userId: string, what: InvitationKind, now: Date): Promise<{ readonly token: string; readonly expires: Date }> {
  const token = newToken();
  const expires = new Date(now.getTime() + LIFE_MS[what]);
  await cancelInvitations(db, userId);
  await db.query('INSERT INTO team_invitations (hash, user_id, what, made_at, expires) VALUES ($1, $2, $3, $4::timestamptz, $5::timestamptz)', [hashOf(token), userId, what, now.toISOString(), expires.toISOString()]);
  return { token, expires };
}

export async function cancelInvitations(db: Db, userId: string): Promise<void> {
  await db.query('DELETE FROM team_invitations WHERE user_id = $1', [userId]);
}

/**
 * Takes back what a person has not used yet, in one statement: of an admin who takes it back and somebody who uses it at the same
 * moment one is first, and the other is told so. Gives whether there was one.
 */
export async function takeBack(tx: Db, userId: string, now: Date): Promise<boolean> {
  const { rows } = await tx.query("DELETE FROM team_invitations WHERE user_id = $1 AND what <> 'claim' AND used_at IS NULL AND expires > $2::timestamptz RETURNING 1 AS taken", [userId, now.toISOString()]);
  return rows.length > 0;
}

/** Looking changes nothing. Null for one that never was, was used, is too old or was taken back: nobody can tell which. */
export async function lookAt(db: Db, token: string, now: Date): Promise<Invitation | null> {
  if (!TOKEN.test(token)) return null;
  const { rows: [row] } = await db.query<Row>("SELECT user_id, what, expires FROM team_invitations WHERE hash = $1 AND what <> 'claim' AND used_at IS NULL AND expires > $2::timestamptz", [hashOf(token), now.toISOString()]);
  return invitationOf(row);
}

/** Uses it up, in one statement: of two who take it at the same moment one gets it. Call it inside the transaction of what it is taken for. */
export async function take(tx: Db, token: string, now: Date): Promise<Invitation | null> {
  if (!TOKEN.test(token)) return null;
  const { rows: [row] } = await tx.query<Row>(
    "UPDATE team_invitations SET used_at = $2::timestamptz WHERE hash = $1 AND what <> 'claim' AND used_at IS NULL AND expires > $2::timestamptz RETURNING user_id, what, expires", [hashOf(token), now.toISOString()]);
  return invitationOf(row);
}

/** Until when the invitation that a person has not taken yet is good. */
export async function openUntil(db: Db, userIds: readonly string[], now: Date): Promise<ReadonlyMap<string, string>> {
  const { rows } = await db.query<{ user_id: string; expires: Date | string }>(
    "SELECT user_id, max(expires) AS expires FROM team_invitations WHERE user_id = ANY($1::text[]) AND what <> 'claim' AND used_at IS NULL AND expires > $2::timestamptz GROUP BY user_id", [userIds, now.toISOString()]);
  return new Map(rows.map((r) => [r.user_id, new Date(r.expires).toISOString()]));
}

/** A new code for the first admin of a server. An earlier one stops: only its hash was kept, so it could not be shown again. */
export async function newClaimCode(db: Db, now: Date): Promise<string> {
  const code = randomCode();
  await db.query("DELETE FROM team_invitations WHERE what = 'claim'");
  await db.query("INSERT INTO team_invitations (hash, user_id, what, made_at, expires) VALUES ($1, NULL, 'claim', $2::timestamptz, $3::timestamptz)", [codeHash(code)!, now.toISOString(), new Date(now.getTime() + CLAIM_LIFE_MS).toISOString()]);
  return code;
}

/** Whether this is the code for the first admin, as it stands now. Looking uses nothing up. */
export async function claimCodeIsGood(db: Db, typed: string, now: Date): Promise<boolean> {
  const hash = codeHash(typed);
  if (hash === null) return false;
  return (await db.query("SELECT 1 FROM team_invitations WHERE hash = $1 AND what = 'claim' AND used_at IS NULL AND expires > $2::timestamptz", [hash, now.toISOString()])).rows.length > 0;
}

export async function takeClaimCode(tx: Db, typed: string, now: Date): Promise<boolean> {
  const hash = codeHash(typed);
  if (hash === null) return false;
  const { rows } = await tx.query("UPDATE team_invitations SET used_at = $2::timestamptz WHERE hash = $1 AND what = 'claim' AND used_at IS NULL AND expires > $2::timestamptz RETURNING 1 AS taken", [hash, now.toISOString()]);
  return rows.length > 0;
}

/** Invitations that were used or are over lie around for a month, then they go. */
export async function tidyInvitations(db: Db, now: Date): Promise<void> {
  await db.query("DELETE FROM team_invitations WHERE COALESCE(used_at, expires) < $1::timestamptz - interval '30 days'", [now.toISOString()]);
}
