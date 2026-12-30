import { randomBytes } from 'node:crypto';
import type { ImportPlan, ImportPreviewRow, ImportView } from '../../api.js';
import type { Db, RecordValues } from '../../contracts.js';
import { DataError } from '../errors.js';
import type { TableColumn, TableSource } from '../read/table.js';

export type ImportStatus = ImportView['status'];
/** `skipped`: rows an import that was stopped never came to. */
export type Counts = NonNullable<ImportView['counts']>;
export type UndoCounts = NonNullable<ImportView['undo']>;
export type Outcome = 'created' | 'updated' | 'unchanged' | 'failed';
export type Undone = 'restored' | 'removed' | 'kept' | 'failed';

export const NO_COUNTS: Counts = { create: 0, update: 0, unchanged: 0, skipped: 0, failed: 0 };
export const NO_UNDO: UndoCounts = { restored: 0, removed: 0, leftAlone: 0 };
export const BUSY: readonly ImportStatus[] = ['previewing', 'backing-up', 'running', 'undoing'];

export interface ImportRecord {
  readonly id: string;
  readonly status: ImportStatus;
  readonly file_name: string;
  readonly file_key: string | null;
  readonly source: TableSource;
  readonly columns: readonly TableColumn[];
  readonly row_count: number;
  readonly object: string | null;
  readonly plan: ImportPlan | null;
  readonly done: number;
  readonly last_row: number;
  readonly counts: Counts | null;
  readonly preview: readonly ImportPreviewRow[] | null;
  readonly undo_counts: UndoCounts | null;
  readonly backed_up: boolean;
  readonly cancel_requested: boolean;
  readonly cancelled: boolean;
  readonly message: string | null;
  readonly created_by: string;
  readonly created_at: string;
  readonly run_by: string | null;
  readonly started_by: string | null;
  readonly started_at: string | null;
  readonly run_number: number | null;
  readonly finished_at: string | null;
  readonly previewed_at: string | null;
}

export interface ImportRow {
  readonly row_no: number;
  readonly outcome: Outcome;
  readonly record_id: string | null;
  readonly message: string | null;
  readonly before: RecordValues | null;
  readonly stamp: string | null;
  readonly member_id: string | null;
  readonly undone: Undone | null;
  readonly undo_message: string | null;
}

export const newId = (): string => randomBytes(12).toString('hex');

type Changes = Partial<Record<Exclude<keyof ImportRecord, 'id'> | 'backup', unknown>>;
const JSON_COLUMNS = new Set(['source', 'columns', 'plan', 'counts', 'preview', 'undo_counts', 'backup']);

const written = (column: string, value: unknown): unknown => (JSON_COLUMNS.has(column) && value !== null && value !== undefined ? JSON.stringify(value) : value ?? null);

export async function insertImport(db: Db, record: Pick<ImportRecord, 'id' | 'status' | 'file_name' | 'file_key' | 'source' | 'columns' | 'row_count' | 'created_by' | 'created_at'>): Promise<void> {
  const entries = Object.entries(record);
  await db.query(`INSERT INTO crm_imports (${entries.map(([c]) => c).join(', ')}) VALUES (${entries.map((_, i) => `$${i + 1}`).join(', ')})`, entries.map(([c, v]) => written(c, v)));
}

export async function getImport(db: Db, id: string): Promise<ImportRecord> {
  const { rows } = await db.query<ImportRecord>('SELECT * FROM crm_imports WHERE id = $1', [id]);
  if (!rows[0]) throw new DataError('NOT_FOUND', 'There is no such import.');
  return rows[0];
}

export async function listImports(db: Db, limit: number): Promise<ImportRecord[]> {
  return (await db.query<ImportRecord>('SELECT * FROM crm_imports ORDER BY created_at DESC, id LIMIT $1::int', [limit])).rows;
}

/**
 * Moves an import to another step, but only from a step that allows it, so that two clicks or two people can't start
 * the same thing twice. Null when it stands elsewhere. `onlyUnchanged`: also when it has changed its first record.
 */
export async function moveImport(db: Db, id: string, from: readonly ImportStatus[], changes: Changes, onlyUnchanged = false): Promise<ImportRecord | null> {
  const entries = Object.entries(changes);
  const sets = entries.map(([column], i) => `${column} = $${i + 3}`);
  const { rows } = await db.query<ImportRecord>(
    `UPDATE crm_imports SET ${sets.join(', ')} WHERE id = $1 AND status = ANY($2::text[])${onlyUnchanged ? ' AND NOT backed_up' : ''} RETURNING *`, [id, from,...entries.map(([c, v]) => written(c, v))]);
  return rows[0] ?? null;
}

/** Another server has taken the import over: this one stops without a trace. */
export class LeaseLost extends Error {}

/** Takes an import that nobody works on. */
export async function claimImport(db: Db, id: string, lease: string, seconds: number): Promise<ImportRecord | null> {
  const { rows } = await db.query<ImportRecord>(
    `UPDATE crm_imports SET lease = $2, lease_until = clock_timestamp() + make_interval(secs => $3)
     WHERE id = $1 AND status = ANY($4::text[]) AND (lease IS NULL OR lease_until < clock_timestamp()) RETURNING *`, [id, lease, seconds, BUSY]);
  return rows[0] ?? null;
}

/** Imports whose server went away in the middle. */
export async function isAnyImportBusy(db: Db): Promise<boolean> {
  return (await db.query('SELECT 1 FROM crm_imports WHERE status = ANY ($1::text[]) LIMIT 1', [BUSY])).rows.length > 0;
}

export async function abandonedImports(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM crm_imports WHERE status = ANY($1::text[]) AND (lease IS NULL OR lease_until < clock_timestamp()) ORDER BY created_at', [BUSY]);
  return rows.map((r) => r.id);
}

/**
 * First in every transaction that saves for an import: another server can take it over only after the transaction, and
 * one that already did makes this one stop before it writes. Always before records are locked, so nothing deadlocks.
 */
export async function holdImport(tx: Db, id: string, lease: string): Promise<void> {
  const { rows } = await tx.query('SELECT 1 FROM crm_imports WHERE id = $1 AND lease = $2 FOR UPDATE', [id, lease]);
  if (!rows[0]) throw new LeaseLost();
}

/** Notes how far the work is and keeps the lease. Says whether a person asked to stop. */
export async function keepImport(db: Db, id: string, lease: string, seconds: number, changes: Changes = {}): Promise<boolean> {
  const entries = Object.entries(changes);
  const { rows } = await db.query<{ cancel_requested: boolean }>(
    `UPDATE crm_imports SET lease_until = clock_timestamp() + make_interval(secs => $3)${entries.map(([c], i) => `, ${c} = $${i + 4}`).join('')}
     WHERE id = $1 AND lease = $2 RETURNING cancel_requested`, [id, lease, seconds, ...entries.map(([c, v]) => written(c, v))]);
  if (!rows[0]) throw new LeaseLost();
  return rows[0].cancel_requested;
}

/** Renews the lease and says how far the import is. While a batch is saved this waits for the batch, which holds the import anyway. */
export async function renewImport(db: Db, id: string, lease: string, seconds: number): Promise<string> {
  const { rows } = await db.query<{ at: string }>(
    `UPDATE crm_imports SET lease_until = clock_timestamp() + make_interval(secs => $3) WHERE id = $1 AND lease = $2 RETURNING status || ' ' || done AS at`, [id, lease, seconds]);
  if (!rows[0]) throw new LeaseLost();
  return rows[0].at;
}

/** Ends a step and gives the lease back. */
export async function finishImport(db: Db, id: string, lease: string, changes: Changes): Promise<void> {
  await keepImport(db, id, lease, 0, { cancel_requested: false, ...changes });
  await db.query('UPDATE crm_imports SET lease = NULL, lease_until = NULL WHERE id = $1 AND lease = $2', [id, lease]);
}

// ---------------------------------------------------------------- rows

export type NewRow = Pick<ImportRow, 'row_no' | 'outcome' | 'record_id' | 'message' | 'before' | 'stamp' | 'member_id'>;

export async function insertRows(db: Db, importId: string, rows: readonly NewRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db.query(
    `INSERT INTO crm_import_rows (import_id, row_no, outcome, record_id, message, before, stamp, member_id)
     SELECT $1, v.row_no, v.outcome, v.record_id, v.message, v.before, v.stamp, v.member_id
     FROM json_to_recordset($2::json) AS v(row_no int, outcome text, record_id text, message text, before jsonb, stamp timestamptz, member_id text)`,
    [importId, JSON.stringify(rows)]);
}

export async function clearRows(db: Db, importId: string): Promise<void> {
  await db.query('DELETE FROM crm_import_rows WHERE import_id = $1', [importId]);
}

/** A page of rows in the order of the file. */
export async function rowsAfter(db: Db, importId: string, after: number, limit: number): Promise<ImportRow[]> {
  return (await db.query<ImportRow>('SELECT * FROM crm_import_rows WHERE import_id = $1 AND row_no > $2 ORDER BY row_no LIMIT $3::int', [importId, after, limit])).rows;
}

/** The next rows an undo has to put back, the last ones first. */
export async function rowsToUndo(db: Db, importId: string, limit: number): Promise<ImportRow[]> {
  return (await db.query<ImportRow>(
    `SELECT * FROM crm_import_rows WHERE import_id = $1 AND undone IS NULL AND (outcome IN ('created', 'updated') OR member_id IS NOT NULL)
     ORDER BY row_no DESC LIMIT $2::int`, [importId, limit])).rows;
}

export async function markUndone(db: Db, importId: string, rows: readonly Pick<ImportRow, 'row_no' | 'undone' | 'undo_message'>[]): Promise<void> {
  await db.query(
    `UPDATE crm_import_rows r SET undone = v.undone, undo_message = v.undo_message FROM json_to_recordset($2::json) AS v(row_no int, undone text, undo_message text)
     WHERE r.import_id = $1 AND r.row_no = v.row_no`, [importId, JSON.stringify(rows)]);
}

export async function problemRows(db: Db, importId: string, afterUndo: boolean, limit: number): Promise<ImportView['problems']> {
  const { rows } = await db.query<{ row: number; message: string | null }>(
    `SELECT row_no AS row, ${afterUndo ? 'undo_message' : 'message'} AS message FROM crm_import_rows
     WHERE import_id = $1 AND ${afterUndo ? "undone IN ('kept', 'failed')" : "outcome = 'failed'"} ORDER BY row_no LIMIT $2::int`, [importId, limit]);
  return rows.map((r) => ({ row: Number(r.row), message: r.message ?? '' }));
}

/** Whether this is the last import that changed or added anything of its object. One that is still going on may yet do so. */
export async function isNewest(db: Db, { object, run_number }: ImportRecord): Promise<boolean> {
  if (run_number === null) return false;
  const { rows } = await db.query<{ newest: number | null }>(
    `SELECT max(run_number) AS newest FROM crm_imports i WHERE object = $1 AND backed_up AND (
       status = ANY($2::text[]) OR COALESCE((counts->>'create')::int, 0) + COALESCE((counts->>'update')::int, 0) > 0
       OR (plan->>'campaignId' IS NOT NULL AND EXISTS (SELECT 1 FROM crm_import_rows r WHERE r.import_id = i.id AND r.member_id IS NOT NULL)))`, [object, BUSY]);
  return Number(rows[0]?.newest) === Number(run_number);
}
