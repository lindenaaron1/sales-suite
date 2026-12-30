import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '@sales-suite/platform';

/** Every key starts like this, so that a search for leaked secrets can know one. */
export const KEY_START = 'ssk_';
const KEY = /^ssk_[A-Za-z0-9_-]{43}$/;
const MOST_KEYS = 20;
/** The last use is written down this often at most. */
const WRITE_EVERY_MS = 60_000;

export interface AiKey {
  readonly id: string;
  readonly userId: string;
  readonly label: string;
  readonly madeAt: string;
  readonly lastUsedAt: string | null;
  readonly lastClient: string | null;
}

interface Row { readonly id: string; readonly user_id: string; readonly label: string; readonly made_at: Date | string; readonly last_at: Date | string | null; readonly last_client: string | null }
const keyOf = (r: Row): AiKey => ({ id: r.id, userId: r.user_id, label: r.label, madeAt: new Date(r.made_at).toISOString(), lastUsedAt: r.last_at === null ? null : new Date(r.last_at).toISOString(), lastClient: r.last_client });
const COLUMNS = 'id, user_id, label, made_at, last_at, last_client';

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex');

export class TooManyKeys extends Error {
  override readonly name = 'TooManyKeys';
}

/** A new key for a person's AI program: 256 random bits. It is given once; only its hash is kept. */
export async function makeAiKey(db: Db, userId: string, label: string, now: Date): Promise<{ readonly key: string; readonly row: AiKey }> {
  const { rows: [{ n } = { n: 0 }] } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM team_ai_keys WHERE user_id = $1', [userId]);
  if (n >= MOST_KEYS) throw new TooManyKeys(`A person can have ${MOST_KEYS} keys. Cancel one that is not used any more.`);
  const key = `${KEY_START}${randomBytes(32).toString('base64url')}`;
  const { rows: [row] } = await db.query<Row>(
    `INSERT INTO team_ai_keys (hash, id, user_id, label, made_at) VALUES ($1, $2, $3, $4, $5::timestamptz) RETURNING ${COLUMNS}`, [hashOf(key), randomBytes(12).toString('base64url'), userId, label, now.toISOString()]);
  return { key, row: keyOf(row!) };
}

/** Whose key this is. Null for anything that is not a key that was given out and not cancelled. */
export async function findAiKey(db: Db, key: string): Promise<AiKey | null> {
  if (!KEY.test(key)) return null;
  const { rows: [row] } = await db.query<Row>(`SELECT ${COLUMNS} FROM team_ai_keys WHERE hash = $1`, [hashOf(key)]);
  return row ? keyOf(row) : null;
}

/** Writes down that a program used the key, once a minute at most. True when it was written. */
export async function aiKeyUsed(db: Db, { id, lastUsedAt }: AiKey, client: string, now: Date): Promise<boolean> {
  if (lastUsedAt !== null && now.getTime() - Date.parse(lastUsedAt) < WRITE_EVERY_MS && now.getTime() >= Date.parse(lastUsedAt)) return false;
  await db.query('UPDATE team_ai_keys SET last_at = $2::timestamptz, last_client = $3 WHERE id = $1', [id, now.toISOString(), client]);
  return true;
}

/** The keys of one person, or of everybody, the newest first. */
export async function aiKeysOf(db: Db, userId: string | null): Promise<AiKey[]> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM team_ai_keys WHERE ($1::text IS NULL OR user_id = $1) ORDER BY made_at DESC, id`, [userId]);
  return rows.map(keyOf);
}

/** Cancels one key. `userId`: only if it is this person's; null: whoever has it. Gives the key that went. */
export async function cancelAiKey(db: Db, id: string, userId: string | null): Promise<AiKey | null> {
  const { rows: [row] } = await db.query<Row>(`DELETE FROM team_ai_keys WHERE id = $1 AND ($2::text IS NULL OR user_id = $2) RETURNING ${COLUMNS}`, [id, userId]);
  return row ? keyOf(row) : null;
}

/** Cancels every key of a person. Gives how many there were. */
export async function cancelAiKeys(db: Db, userId: string): Promise<number> {
  return (await db.query('DELETE FROM team_ai_keys WHERE user_id = $1 RETURNING 1 AS gone', [userId])).rows.length;
}
