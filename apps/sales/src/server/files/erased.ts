import type { Core } from '../core/core.js';

/** A file is on the disk a moment before its record is, so a young one is left alone. */
const LEAST_AGE_MS = 86_400_000;

/**
 * Takes away the content of files and pictures whose record was erased for good. What is in the recycle bin stays, and so
 * does what is older than this database: it belongs to another one, which was put aside when a new one was started here.
 */
export async function forgetErasedFiles({ db, storage, systemContext }: Core): Promise<number> {
  const { rows: [first] } = await db.query<{ born: Date | string | null }>('SELECT min(applied_at) AS born FROM crm_migrations');
  if (!first?.born) return 0;
  const foreign = new Set(await storage.olderThan(new Date(first.born)));
  const kept = (await storage.olderThan(new Date(systemContext().now.getTime() - LEAST_AGE_MS))).filter((key) => !foreign.has(key));
  let gone = 0;
  for (let from = 0; from < kept.length; from += 500) {
    const keys = kept.slice(from, from + 500);
    const { rows } = await db.query<{ key: string }>(
      `SELECT key FROM unnest($1::text[]) AS k (key) WHERE NOT EXISTS (SELECT 1 FROM o_contentversion v WHERE v.storagekey = key)
         AND NOT EXISTS (SELECT 1 FROM crm_note_pictures p WHERE 'files/' || p.id = key)`, [keys]);
    for (const { key } of rows) await storage.remove(key);
    gone += rows.length;
  }
  return gone;
}
