import type { Db, RecordChange, SaveHook } from '@sales-suite/platform';

export const NOTE = 'Note';
/** Changes within this time after the first are one version, because a note is saved while it is typed. */
const ONE_STRETCH = "interval '10 minutes'";

const text = (change: Pick<RecordChange['record'], 'values'>, field: string): string => String(change.values[field] ?? '');

/** Keeps the versions of every note, whatever changes it. */
export const noteRules: SaveHook = {
  name: 'Notes',
  async afterSaveMany(ctx, all) {
    if (ctx.source === 'migration') return;
    for (const change of all) {
      if (change.object !== NOTE) continue;
      const { old, record } = change;
      if (old) await keepFirst(ctx.db, change);
      const sameWords = old && text(old, 'Title') === text(record, 'Title') && text(old, 'Body') === text(record, 'Body');
      if (!sameWords) await keepVersion(ctx.db, record, ctx.user.id, ctx.now.toISOString());
    }
  },
};

/** A note that has no version yet: what it said until now becomes its first one. */
async function keepFirst(db: Db, { old }: RecordChange): Promise<void> {
  await db.query(
    `INSERT INTO crm_note_versions (note_id, title, body, user_id, started_at, at, closed)
     SELECT $1, $2, $3, $4, $5::timestamptz, $5::timestamptz, true WHERE NOT EXISTS (SELECT 1 FROM crm_note_versions WHERE note_id = $1)`,
    [old!.id, text(old!, 'Title'), text(old!, 'Body'), text(old!, 'LastModifiedById'), text(old!, 'LastModifiedDate')]);
}

async function keepVersion(db: Db, record: RecordChange['record'], userId: string, at: string): Promise<void> {
  const values = [record.id, text(record, 'Title'), text(record, 'Body'), userId, at];
  const { rows } = await db.query(
    `UPDATE crm_note_versions SET title = $2, body = $3, at = $5::timestamptz
     WHERE id = (SELECT max(id) FROM crm_note_versions WHERE note_id = $1) AND NOT closed AND user_id = $4 AND started_at > $5::timestamptz - ${ONE_STRETCH} RETURNING id`, values);
  if (rows.length === 0) await db.query('INSERT INTO crm_note_versions (note_id, title, body, user_id, started_at, at) VALUES ($1, $2, $3, $4, $5::timestamptz, $5::timestamptz)', values);
}
