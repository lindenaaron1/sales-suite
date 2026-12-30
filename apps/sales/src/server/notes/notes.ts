import type { RecordValues, RunContext } from '@sales-suite/platform';
import { MOST_NOTE_RECORDS, NOTE_LISTS, type NoteRecord, type NoteRow, type NoteShare, type NoteView } from '@sales-suite/platform/notes-api';
import type { RecordView } from '@sales-suite/platform/api';
import { BadInput, Input, notFound, Refusal } from '@sales-suite/app-builder';
import { textOfHtml } from '../core/clean-html.js';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from '../records/defaults.js';
import { recentRecords, rememberRecord } from '../records/recent.js';
import { ONLY_ITS_WORDS } from '../team/gate.js';
import { NOTE } from './save-hook.js';

const ROWS = 200;
const ROW_FIELDS = ['Title', 'Body', 'LastModifiedDate'];

const rowOf = ({ id, values }: RecordView): NoteRow =>
  ({ id, title: String(values['Title'] ?? ''), line: textOfHtml(String(values['Body'] ?? '')).replace(/\s+/g, ' ').slice(0, 80), modifiedAt: String(values['LastModifiedDate']) });

export async function listNotes(call: SalesCall): Promise<readonly NoteRow[]> {
  const { ctx, views, query } = call;
  const list = query.oneOf('list', NOTE_LISTS, 'recent');
  if (list === 'recent') return (await views.byIds(NOTE, (await recentRecords(ctx, NOTE, ROWS)).map((r) => r.id), ROW_FIELDS)).map(rowOf);
  const { records } = await views.query({ object: NOTE, fields: ROW_FIELDS, sort: [{ field: 'LastModifiedDate', direction: 'desc' }], limit: ROWS });
  return records.map(rowOf);
}

export async function openNote(call: SalesCall, id: string): Promise<NoteView> {
  const note = await noteView(call, id);
  await rememberRecord(call.ctx, NOTE, id);
  return note;
}

export async function noteView(call: SalesCall, id: string): Promise<NoteView> {
  const { values, display } = await call.views.get(NOTE, id, ['Title', 'Body', 'OwnerId', 'ParentId', 'LastModifiedDate']);
  // Read beside the record: where one person works alone the box is on no page, and the note still says what it is.
  const { rows: [kept] } = await call.ctx.db.query<{ isprivate: boolean | null }>('SELECT isprivate FROM o_note WHERE id = $1', [id]);
  const within = (reach: 'edit' | 'delete', options?: { readonly whole: boolean }): Promise<ReadonlySet<string>> => call.core.gate.within(call.ctx, NOTE, [id], reach, options);
  return {
    id, modifiedAt: String(values['LastModifiedDate']), title: String(values['Title'] ?? ''), body: String(values['Body'] ?? ''), writer: display['OwnerId'] ?? '', records: await recordsOf(call, id, values['ParentId']),
    isPrivate: kept?.isprivate === true, mine: values['OwnerId'] === call.user.id, mayEdit: (await within('edit')).has(id), mayMove: (await within('edit', { whole: true })).has(id), mayDelete: (await within('delete')).has(id),
    shares: await sharesOf(call, id),
  };
}

async function sharesOf(call: SalesCall, id: string): Promise<NoteShare[]> {
  const { rows } = await call.ctx.db.query<{ user_id: string; may_edit: boolean }>('SELECT user_id, may_edit FROM crm_note_shares WHERE note_id = $1', [id]);
  if (rows.length === 0) return [];
  const names = await userNames(call, rows.map((r) => r.user_id));
  return rows.map((r) => ({ id: r.user_id, name: names.get(r.user_id) ?? '', mayEdit: r.may_edit })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

const MOST_SHARES = 100;

/** All the people a note is shared with. Its writer alone decides that, and only people who work here can be chosen. */
export async function shareNote(call: SalesCall, id: string): Promise<NoteView> {
  const { body, user, views } = call;
  if (!(await noteView(call, id)).mine) throw new Refusal(403, 'Only the person who wrote this note can share it.');
  const wanted = new Map(body.list('people', (item) => {
    const from = new Input(item, '"people"');
    return [from.id('id'), from.bool('mayEdit', false)] as const;
  }, { max: MOST_SHARES }));
  wanted.delete(user.id);
  const { records: there } = wanted.size === 0 ? { records: [] }
    : await views.query({ object: 'User', fields: ['Id'], filters: [{ field: 'Id', operator: 'in', value: [...wanted.keys()] }, { field: 'IsActive', operator: 'equals', value: true }] });
  if (there.length !== wanted.size) throw new BadInput('A note can only be shared with people who work here.');
  await inNote(call, id, async (tx) => {
    await tx.db.query('DELETE FROM crm_note_shares WHERE note_id = $1', [id]);
    if (wanted.size > 0) await tx.db.query('INSERT INTO crm_note_shares (note_id, user_id, may_edit) SELECT $1, * FROM unnest($2::text[], $3::boolean[])', [id, [...wanted.keys()], [...wanted.values()]]);
  });
  return noteView(call, id);
}

export async function userNames({ views }: SalesCall, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const { records } = await views.query({ object: 'User', fields: ['Name'], filters: [{ field: 'Id', operator: 'in', value: [...new Set(ids)] }] });
  return new Map(records.map((r) => [r.id, r.display['Name'] ?? '']));
}

/** Records in the recycle bin are left out; they are back on the note when they are back. */
async function recordsOf(call: SalesCall, noteId: string, parentId: unknown): Promise<readonly NoteRecord[]> {
  const { ctx, views } = call;
  const { rows } = await ctx.db.query<{ record_id: string }>('SELECT record_id FROM crm_note_records WHERE note_id = $1 ORDER BY record_id', [noteId]);
  const ids = [...new Set([...(typeof parentId === 'string' && parentId ? [parentId] : []), ...rows.map((r) => r.record_id)])];
  const byObject = new Map<string, string[]>();
  for (const id of ids) {
    const object = await objectOfId(call, id);
    if (object) byObject.set(object, [...byObject.get(object) ?? [], id]);
  }
  const found = await Promise.all([...byObject].map(async ([object, own]) => {
    const { nameField } = await views.schemas.describe(object);
    return (await views.byIds(object, own, [nameField])).map((r): NoteRecord => ({ object, id: r.id, name: r.display[nameField] ?? '' }));
  }));
  return found.flat();
}

const saveAsServer = ({ core, user }: SalesCall, tx: RunContext, id: string, values: RecordValues): Promise<unknown> => core.platform.records.update(core.platform.context(user, 'job', tx.db), NOTE, id, values);

export const inNote = <T>({ core, ctx }: SalesCall, id: string, work: (tx: RunContext) => Promise<T>): Promise<T> => core.platform.records.transaction(ctx, async (tx) => {
  await core.platform.records.lock(tx, NOTE, [id]);
  return work(tx);
}, { repeatable: true });

/** The note must be there for the person, and theirs to change: what follows is written as the server. */
export async function mustChange(call: SalesCall, id: string): Promise<void> {
  await call.views.get(NOTE, id, ['Id']);
  if (!(await call.core.gate.within(call.ctx, NOTE, [id], 'edit')).has(id)) throw new Refusal(403, "You can't change this note.");
}

/** The records a note is on that the person can't see. They stay on it, whatever the person chooses. */
async function outOfSight(call: SalesCall, id: string): Promise<string[]> {
  const { ctx, core } = call;
  if (!(await core.gate.held(ctx))) return [];
  const { rows } = await ctx.db.query<{ id: string }>(
    'SELECT record_id AS id FROM crm_note_records WHERE note_id = $1 UNION SELECT parentid FROM o_note WHERE id = $1 AND parentid IS NOT NULL', [id]);
  // Asked of the transaction this runs in: the program for one computer has a single connection, and a question beside it would wait for ever.
  const kinds = [...(await core.gate.plans.facts(ctx.db)).objects.values()];
  const hidden: string[] = [];
  for (const { id: recordId } of rows) {
    const object = kinds.find((kind) => recordId.startsWith(kind.prefix))?.name;
    if (!object || !(await core.gate.within(ctx, object, [recordId], 'see', { deleted: true })).has(recordId)) hidden.push(recordId);
  }
  return hidden;
}

export async function putOnRecords(call: SalesCall, id: string): Promise<NoteView> {
  const { body, views } = call;
  await mustChange(call, id);
  // Where a note is decides who reads it: not for somebody who has it only because it was shared with them.
  if (!(await call.core.gate.within(call.ctx, NOTE, [id], 'edit', { whole: true })).has(id)) throw new Refusal(403, ONLY_ITS_WORDS);
  const ids = [...new Set(body.ids('recordIds', MOST_NOTE_RECORDS))];
  const allowed = (await views.schemas.field(NOTE, 'ParentId'))?.referenceTo ?? [];
  for (const recordId of ids) {
    const object = await objectOfId(call, recordId);
    if (!object || !allowed.includes(object)) throw new BadInput('A note can\'t be put on this record.');
    if (!(await views.find(object, recordId, ['Id']))) throw notFound('This record');
  }
  await inNote(call, id, async (tx) => {
    const all = [...new Set([...await outOfSight({ ...call, ctx: { ...call.ctx, db: tx.db } }, id), ...ids])];
    await tx.db.query('DELETE FROM crm_note_records WHERE note_id = $1', [id]);
    if (all.length > 1) await tx.db.query('INSERT INTO crm_note_records (note_id, record_id) SELECT $1, unnest($2::text[])', [id, all]);
    await saveAsServer(call, tx, id, { ParentId: all.length === 1 ? all[0]! : null });
  });
  return noteView(call, id);
}

