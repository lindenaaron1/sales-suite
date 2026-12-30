import type { Db } from '@sales-suite/platform';

/** Every kind of line. Roles, sharing, turns, given records, imports and exports are written by the code that does them. */
export const LOG_KINDS = [
  'sign-in', 'sign-in-refused', 'signed-out', 'password-changed', 'session-ended', 'person-added', 'invitation-taken-back', 'person-changed', 'person-off', 'person-on', 'person-reset',
  'role-changed', 'sharing-changed', 'turns-changed', 'records-given', 'import', 'export', 'ai-key-made', 'ai-key-cancelled', 'team-on', 'team-off', 'claimed', 'backup-changed', 'restored', 'office-changed',
] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface LogEntry {
  readonly at: Date;
  /** The id of the person's User record. Null: nobody known, or the server itself. */
  readonly who: string | null;
  readonly through?: 'AI' | null;
  readonly what: LogKind;
  /** One plain sentence. A name is fine here. Never a password, a code, a token, a key, or a name that was typed at a refused sign-in. */
  readonly text: string;
  readonly address?: string | null;
}

const MOST_TEXT = 500;

/** Adds one line, inside the caller's transaction where there is one. In `solo` nothing is written. */
export async function writeLog(db: Db, { at, who, through = null, what, text, address = null }: LogEntry): Promise<void> {
  await db.query(
    "INSERT INTO team_log (at, who, through, what, text, address) SELECT $1::timestamptz, $2, $3, $4, $5, $6 WHERE (SELECT mode FROM team_state) <> 'solo'",
    [at.toISOString(), who, through, what, text.slice(0, MOST_TEXT), address?.slice(0, 100) ?? null]);
}

export interface LogRow {
  readonly id: string;
  readonly at: string;
  readonly who: string | null;
  readonly through: 'AI' | null;
  readonly what: string;
  readonly text: string;
  readonly address: string | null;
}

export interface LogFilter { readonly before: string | null; readonly who: string | null; readonly what: string | null; readonly limit: number }

/** The newest first. `before`: the id of the last line that was shown. The order goes by the number of the line, not by the text that is given out for it. */
export async function readLog(db: Db, { before, who, what, limit }: LogFilter): Promise<{ readonly rows: readonly LogRow[]; readonly more: boolean }> {
  const { rows } = await db.query<{ id: string; at: Date | string; who: string | null; through: 'AI' | null; what: string; text: string; address: string | null }>(
    `SELECT l.id::text AS id, l.at, l.who, l.through, l.what, l.text, l.address FROM team_log l
      WHERE ($1::bigint IS NULL OR l.id < $1::bigint) AND ($2::text IS NULL OR l.who = $2) AND ($3::text IS NULL OR l.what = $3) ORDER BY l.id DESC LIMIT $4::int`,
    [before, who, what, limit + 1]);
  return { rows: rows.slice(0, limit).map((r) => ({ ...r, at: new Date(r.at).toISOString() })), more: rows.length > limit };
}

/** How long the lines about refused sign-ins are kept. Every other line stays for good. */
export const REFUSED_KEPT_DAYS = 180;

/** Lines about sign-ins that were refused go after half a year: a stranger can cause any number of them, and nobody looks that far back for one. */
export async function tidyLog(db: Db, now: Date): Promise<void> {
  await db.query(`DELETE FROM team_log WHERE what = 'sign-in-refused' AND at < $1::timestamptz - interval '${REFUSED_KEPT_DAYS} days'`, [now.toISOString()]);
}
