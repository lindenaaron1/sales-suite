import type { Db } from '@sales-suite/platform';
import type { NoteVersion, NoteVersionView, NoteView } from '@sales-suite/platform/notes-api';
import { notFound } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { inNote, mustChange, noteView, userNames } from './notes.js';
import { NOTE } from './save-hook.js';

interface Row { readonly id: string; readonly user_id: string; readonly at: Date | string; readonly title: string; readonly body: string }

const viewOf = ({ id, at, user_id: userId }: Pick<Row, 'id' | 'at' | 'user_id'>, names: ReadonlyMap<string, string>): NoteVersion => ({ id, at: new Date(at).toISOString(), by: names.get(userId) ?? '' });

export async function versionsOf(call: SalesCall, id: string): Promise<readonly NoteVersion[]> {
  await call.views.get(NOTE, id, ['Id']);
  const { rows } = await call.ctx.db.query<Row>(
    'SELECT id::text AS id, user_id, at FROM crm_note_versions WHERE note_id = $1 ORDER BY crm_note_versions.id DESC LIMIT 500', [id]);
  const names = await userNames(call, rows.map((r) => r.user_id));
  return rows.map((r) => viewOf(r, names));
}

export async function openVersion(call: SalesCall, id: string, version: number): Promise<NoteVersionView> {
  // What a note said before is the note's: whoever can't open the note gets none of it.
  await call.views.get(NOTE, id, ['Id']);
  const { rows: [row] } = await call.ctx.db.query<Row>(
    'SELECT id::text AS id, user_id, at, title, body FROM crm_note_versions WHERE note_id = $1 AND crm_note_versions.id = $2::bigint', [id, version]);
  if (!row) throw notFound('This version');
  return { ...viewOf(row, await userNames(call, [row.user_id])), title: row.title, body: row.body };
}

/** The note says again what it said then. What it says now stays among the versions. */
export async function restoreVersion(call: SalesCall, id: string, version: number): Promise<NoteView> {
  await mustChange(call, id);
  const { title, body } = await openVersion(call, id, version);
  await inNote(call, id, async (tx) => {
    await tx.db.query('UPDATE crm_note_versions SET closed = true WHERE note_id = $1 AND NOT closed', [id]);
    await call.core.platform.records.update(tx, NOTE, id, { Title: title, Body: body });
  });
  return noteView(call, id);
}

/** What is kept beside a note goes when the note is erased from the recycle bin for good. */
export async function forgetErasedNotes(db: Db): Promise<void> {
  for (const table of ['crm_note_versions', 'crm_note_records', 'crm_note_shares', 'crm_note_pictures']) await db.query(`DELETE FROM ${table} t WHERE NOT EXISTS (SELECT 1 FROM o_note n WHERE n.id = t.note_id)`);
}
