import type { RunContext } from '@sales-suite/platform';

const KEPT = 200;

/** Opening a record puts it at the top of the person's recent items. */
export async function rememberRecord({ db, user, now }: RunContext, object: string, id: string): Promise<void> {
  await db.query(
    'INSERT INTO crm_recent (user_id, object, record_id, at) VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, record_id) DO UPDATE SET at = excluded.at', [user.id, object, id, now.toISOString()]);
  await db.query(
    'DELETE FROM crm_recent WHERE user_id = $1 AND record_id NOT IN (SELECT record_id FROM crm_recent WHERE user_id = $1 ORDER BY at DESC LIMIT $2::int)', [user.id, KEPT]);
}

/** `of`: one object or several; null for all. */
export async function recentRecords({ db, user }: RunContext, of: string | readonly string[] | null, limit: number): Promise<readonly { readonly object: string; readonly id: string }[]> {
  const { rows } = await db.query<{ object: string; id: string }>(
    'SELECT object, record_id AS id FROM crm_recent WHERE user_id = $1 AND ($2::text[] IS NULL OR object = ANY($2::text[])) ORDER BY at DESC LIMIT $3::int', [user.id, typeof of === 'string' ? [of] : of, limit]);
  return rows;
}
