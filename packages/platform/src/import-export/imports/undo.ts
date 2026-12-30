import type { FieldValue, ObjectDescribe, RecordValues, RunContext } from '../../contracts.js';
import { inTransaction, quoted, tableName } from '../../db/index.js';
import type { Records } from '../../records/index.js';
import { stampsOf } from './batch.js';
import { NEVER_CLEARED, fieldNamed } from './fields.js';
import { rowMessage } from './messages.js';
import { readStored } from './rows.js';
import { finishImport, holdImport, keepImport, markUndone, NO_UNDO, rowsToUndo, type ImportRecord, type ImportRow, type Undone, type UndoCounts } from './store.js';
import { patiently, type ImportWork, type Job } from './work.js';

const BATCH = 100;

interface Result {
  readonly row_no: number;
  readonly undone: Undone;
  readonly undo_message: string | null;
}

/**
 * Puts back what an import changed and removes what it added, the last rows first. A record that anyone or anything
 * changed after the import is left as it is and listed.
 */
export async function undoImport(work: ImportWork, job: Job, record: ImportRecord): Promise<void> {
  const { records } = work.options.platform;
  const describe = await records.describe(record.object!);
  const children = await childrenOf(records, describe);
  let counts: UndoCounts = record.undo_counts ?? NO_UNDO;
  let { done } = record;
  for (;;) {
    const rows = await rowsToUndo(work.context(job).db, job.id, BATCH);
    if (rows.length === 0) break;
    await work.stillTheirs(job, record.object, true);
    counts = await patiently(() => {
      const ctx = work.saving(job, record.plan, 'undo');
      return inTransaction(ctx.db, async (tx) => {
        await holdImport(tx, job.id, job.lease);
        const results = await undoRows(records, { ...ctx, db: tx }, describe, children, rows, work.options.held?.(job.user) === true);
        await markUndone(tx, job.id, results);
        const next = tally(counts, results);
        await keepImport(tx, job.id, job.lease, work.seconds, { undo_counts: next, done: done + rows.length });
        return next;
      });
    });
    done += rows.length;
  }
  await finishImport(work.context(job).db, job.id, job.lease, { status: 'undone', undo_counts: counts, message: null });
}

function tally(before: UndoCounts, results: readonly Result[]): UndoCounts {
  const count = (...of: Undone[]): number => results.filter((r) => of.includes(r.undone)).length;
  return { restored: before.restored + count('restored'), removed: before.removed + count('removed'), leftAlone: before.leftAlone + count('kept', 'failed') };
}

async function undoRows(records: Records, ctx: RunContext, describe: ObjectDescribe, children: ObjectDescribe['childRelationships'], rows: readonly ImportRow[], held: boolean): Promise<Result[]> {
  const ids = rows.flatMap((r) => r.record_id ?? []);
  await records.lock(ctx, describe.name, ids, { going: true });
  const stamps = await stampsOf(records, ctx, describe.name, ids);
  const added = rows.filter((r) => r.outcome === 'created');
  const busy = await withNewChildren(records, ctx, children, added);

  const kept = new Map<number, string>();
  for (const row of rows) {
    const now = stamps.get(row.record_id!);
    if (now === undefined) kept.set(row.row_no, 'This record was deleted after the import');
    else if (Date.parse(now) !== Date.parse(row.stamp ?? '')) kept.set(row.row_no, 'This record was changed after the import, so it was left as it is');
    else if (busy.has(row.record_id!)) kept.set(row.row_no, 'Something was added to this record after the import, so it was left as it is');
  }

  const results: Result[] = [];
  for (const row of rows) {
    const reason = kept.get(row.row_no);
    if (reason !== undefined) results.push({ row_no: row.row_no, undone: 'kept', undo_message: reason });
  }
  const open = rows.filter((r) => !kept.has(r.row_no));
  const members = open.flatMap((r) => r.member_id ?? []);
  if (members.length > 0) await records.removeMany(ctx, 'CampaignMember', members);
  const created = open.filter((r) => r.outcome === 'created');
  const staying = await records.removeMany(ctx, describe.name, created.map((r) => r.record_id!));
  for (const { row_no, record_id } of created) {
    const errors = staying.get(record_id!);
    results.push({ row_no, undone: errors ? 'failed' : 'removed', undo_message: errors ? rowMessage(describe, errors, held) : null });
  }

  const changed = open.filter((r) => r.outcome !== 'created').map((row) => ({ row, ...oldValues(describe, row.before ?? {}) }));
  const toSave = changed.filter((c) => Object.keys(c.values).length > 0);
  // Automations may have filled fields that nobody can edit; putting those back is the server's own work.
  const saved = await records.saveMany(ctx, describe.name, toSave.map((c) => ({ id: c.row.record_id!, values: c.values })), { allowSystemFields: true });
  const refused = new Map(saved.flatMap((s, i) => (s.ok ? [] : [[toSave[i]!.row.row_no, rowMessage(describe, s.errors, held)]])));
  // Read again before anyone is told that a value is back: an automation or a locked rule may have changed it once more.
  const now = new Map((await readStored(records, ctx, describe, toSave.map((c) => c.row.record_id!))).map((r) => [r.id, r.values]));
  for (const { row, values, stays } of changed) {
    const names = Object.keys(values);
    const problem = refused.get(row.row_no);
    const other = problem === undefined ? names.filter((name) => !isSame(values[name], now.get(row.record_id!)?.[name])) : [];
    const not = [...stays, ...other.map((name) => fieldNamed(describe, name)!.label)].join(' and ');
    const result = problem !== undefined ? { undone: 'failed', undo_message: problem } as const
      : not === '' ? { undone: 'restored', undo_message: null } as const
      : other.length < names.length ? { undone: 'restored', undo_message: `All except ${not}` } as const
      : { undone: 'failed', undo_message: `${not} could not be put back` } as const;
    results.push({ row_no: row.row_no, ...result });
  }
  return results;
}

/** A box nobody ticked is stored as "false" or as nothing. */
function isSame(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  return typeof a === 'boolean' || typeof b === 'boolean' ? (a ?? false) === (b ?? false) : (a ?? null) === (b ?? null);
}

/** What to write back. An e-mail opt-out the import set stays: nothing but a person's own decision may take it off. */
function oldValues(describe: ObjectDescribe, before: RecordValues): { values: RecordValues; stays: string[] } {
  const values: RecordValues = {};
  const stays: string[] = [];
  for (const [name, value] of Object.entries(before)) {
    const field = fieldNamed(describe, name);
    if (!field) continue;
    // Encrypted values reach us masked, so the old one can't be written back.
    if ((NEVER_CLEARED.has(name) && value !== true) || field.type === 'encryptedstring') stays.push(field.label);
    else values[field.name] = value;
  }
  return { values, stays };
}

async function childrenOf(records: Pick<Records, 'objects'>, describe: ObjectDescribe): Promise<ObjectDescribe['childRelationships']> {
  const existing = new Set((await records.objects()).map((o) => o.name));
  return describe.childRelationships.filter((c) => existing.has(c.object));
}

/** Added records that have gained a task, a note or any other record of their own since: those would go with them. */
async function withNewChildren(records: Pick<Records, 'query'>, ctx: RunContext, children: ObjectDescribe['childRelationships'], added: readonly Pick<ImportRow, 'record_id' | 'stamp'>[]): Promise<Set<string>> {
  const busy = new Set<string>();
  if (added.length === 0) return busy;
  const stampOf = new Map(added.map((r) => [r.record_id!, Date.parse(r.stamp ?? '')]));
  const earliest = new Date(Math.min(...stampOf.values())).toISOString();
  for (const { object, field } of children) {
    const { records: found } = await records.query({ ...ctx, source: 'job' }, {
      object, fields: [field, 'CreatedDate'], filters: [{ field, operator: 'in', value: [...stampOf.keys()] }, { field: 'CreatedDate', operator: 'greaterThan', value: earliest }],
    });
    for (const child of found) {
      const parent = String(child.values[field]);
      if (Date.parse(String(child.values['CreatedDate'])) > stampOf.get(parent)!) busy.add(parent);
    }
  }
  return busy;
}

/**
 * Runs the program's own work on records that an import may have added a moment ago, in one transaction, so that undoing the
 * import still removes them. A record that anything else changed before it, or that has gained a record of its own, stays as it is at an undo.
 */
export async function undoableStill<T>(records: Pick<Records, 'describe' | 'objects' | 'query'>, ctx: RunContext, object: string, ids: readonly string[], work: (ctx: RunContext) => Promise<T>): Promise<T> {
  // Before the transaction: descriptions are read on a connection of their own.
  const children = await childrenOf(records, await records.describe(object));
  return inTransaction(ctx.db, async (tx) => {
    const { rows: found } = await tx.query<{ import_id: string } & Pick<ImportRow, 'row_no' | 'record_id' | 'stamp'>>(
      `SELECT r.import_id, r.row_no, r.record_id, r.stamp FROM crm_import_rows r JOIN ${quoted(tableName(object))} o ON o.id = r.record_id
       WHERE r.record_id = ANY ($1::text[]) AND r.outcome = 'created' AND r.undone IS NULL AND r.stamp = o.systemmodstamp FOR UPDATE OF r`, [ids]);
    // What somebody added to a record shows only beside its old stamp.
    const busy = await withNewChildren(records, { ...ctx, db: tx }, children, found);
    const rows = found.filter((r) => !busy.has(r.record_id!));
    const result = await work({ ...ctx, db: tx });
    if (rows.length > 0) {
      await tx.query(
        `UPDATE crm_import_rows r SET stamp = o.systemmodstamp FROM ${quoted(tableName(object))} o, unnest($1::text[], $2::int[]) AS f (import_id, row_no)
         WHERE r.import_id = f.import_id AND r.row_no = f.row_no AND o.id = r.record_id`, [rows.map((r) => r.import_id), rows.map((r) => r.row_no)]);
    }
    return result;
  });
}
