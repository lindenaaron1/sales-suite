import type { Db, FieldType, RecordValues, RunContext } from '../../contracts.js';
import type { DatabaseTx } from '../../db/database.js';
import { dbName, quoted } from '../../db/names.js';
import { valueType, type FieldModel, type ObjectModel } from '../model.js';
import { formatAutoNumber } from '../autonumber.js';
import { dayIn } from '../query/dates.js';
import { masked } from '../crypto.js';
import { SEARCH_COLUMN, searchTextSql } from '../query/search.js';
import { fillCompounds } from '../values.js';
import { changedFields } from './checks.js';
import { storedFields } from './prepare.js';
import type { Batch, Row, SaveDeps } from './types.js';

export function pgTypeOf(field: { readonly type: FieldType }): string {
  switch (field.type) {
    case 'boolean': return 'boolean';
    case 'currency': case 'double': case 'int': case 'percent': return 'numeric';
    case 'date': return 'date';
    case 'datetime': return 'timestamptz';
    case 'time': return 'time';
    default: return 'text';
  }
}

export function sequenceName(object: ObjectModel, field: FieldModel): string {
  return dbName('seq', object.table, field.column!);
}

/** Text (Encrypted) values are swapped for their mask in the record and their cipher text in the row. */
function hideSecrets(object: ObjectModel, rows: readonly Row[], deps: SaveDeps): void {
  for (const field of storedFields(object).filter((f) => valueType(f) === 'encryptedstring')) {
    for (const row of rows) {
      const value = row.change.record.values[field.name] ?? null;
      if (row.old && row.old[field.name] === value) continue;
      row.secrets[field.name] = value === null ? null : deps.cipher.encrypt(String(value));
      row.change.record.values[field.name] = value === null ? null : masked(field, String(value));
    }
  }
}

function toRow(fields: readonly FieldModel[], row: Row): RecordValues {
  return Object.fromEntries(fields.map((f) => [f.column!, f.name in row.secrets ? row.secrets[f.name]! : row.change.record.values[f.name] ?? null]));
}

const recordset = (fields: readonly FieldModel[]): string => `json_to_recordset($1::json) AS v(${fields.map((f) => `${quoted(f.column!)} ${pgTypeOf(f)}`).join(', ')})`;

async function takenNumbers(db: Db, sequence: string, many: number): Promise<number[]> {
  const { rows } = await db.query<{ n: number }>(`SELECT nextval('${quoted(sequence).replaceAll("'", "''")}') AS n FROM generate_series(1, $1::int)`, [many]);
  return rows.map((r) => Number(r.n)).sort((a, b) => a - b);
}

/** The next number of each sequence inside a dry run, by its outermost transaction. */
const lookedUp = new WeakMap<object, Map<string, number>>();
/** Undoing a transaction never puts a sequence back, so a dry run only looks at the next numbers. */
async function lookedUpNumbers(db: Db, sequence: string, many: number): Promise<number[]> {
  const root = (db as Partial<DatabaseTx>).root ?? db;
  const counters = lookedUp.get(root) ?? new Map<string, number>();
  lookedUp.set(root, counters);
  let next = counters.get(sequence);
  if (next === undefined) {
    const { rows: [state] } = await db.query<{ last_value: string; is_called: boolean }>(`SELECT last_value, is_called FROM ${quoted(sequence)}`);
    next = Number(state!.last_value) + (state!.is_called ? 1 : 0);
  }
  const first = next;
  counters.set(sequence, first + many);
  return Array.from({ length: many }, (_, i) => first + i);
}

export async function insertRows(ctx: RunContext, { object, rows }: Batch, deps: SaveDeps): Promise<void> {
  if (rows.length === 0) return;
  const today = dayIn(ctx.now, ctx.user.timeZone);
  for (const field of storedFields(object).filter((f) => f.type === 'autonumber')) {
    const numbers = await (ctx.dryRun ? lookedUpNumbers : takenNumbers)(ctx.db, sequenceName(object, field), rows.length);
    rows.forEach((row, i) => { row.change.record.values[field.name] = formatAutoNumber(field.displayFormat ?? object.def.nameAutoNumberFormat ?? '{0}', numbers[i]!, today); });
  }
  hideSecrets(object, rows, deps);
  const fields = storedFields(object).filter((f) => f.type === 'boolean' || rows.some((r) => (r.change.record.values[f.name] ?? null) !== null));
  const given = new Set(fields);
  const columns = fields.map((f) => quoted(f.column!));
  const search = searchTextSql(object, (f) => (given.has(f) ? `v.${quoted(f.column!)}` : 'NULL::text'));
  await ctx.db.query(
    `INSERT INTO ${quoted(object.table)} (${columns.join(', ')}, ${SEARCH_COLUMN}) SELECT ${columns.map((c) => `v.${c}`).join(', ')}, ${search} FROM ${recordset(fields)}`,
    [JSON.stringify(rows.map((r) => toRow(fields, r)))]);
}

/**
 * Writes only the fields that changed in some record of the batch, so that two people saving different fields of one
 * record do not undo each other. The rows are locked, so a field that did not change is written back as it is.
 */
export async function updateRows(ctx: RunContext, { object, rows }: Batch, deps: SaveDeps): Promise<void> {
  if (rows.length === 0) return;
  hideSecrets(object, rows, deps);
  const changed = new Set(rows.flatMap((r) => changedFields(object, r)));
  const id = object.byName.get('id')!;
  const fields = [id, ...storedFields(object).filter((f) => f !== id && (changed.has(f) || ['LastModifiedDate', 'LastModifiedById', 'SystemModstamp'].includes(f.name)))];
  const given = new Set(fields);
  const sets = fields.slice(1).map((f) => `${quoted(f.column!)} = v.${quoted(f.column!)}`);
  sets.push(`${SEARCH_COLUMN} = ${searchTextSql(object, (f) => `${given.has(f) ? 'v' : 't'}.${quoted(f.column!)}`)}`);
  await ctx.db.query(
    `UPDATE ${quoted(object.table)} t SET ${sets.join(', ')} FROM ${recordset(fields)} WHERE t.id = v.id`,
    [JSON.stringify(rows.map((r) => toRow(fields, r)))]);
}

export function finishValues(object: ObjectModel, row: Row): void {
  fillCompounds(object, row.change.record.values);
}

/**
 * Field history: from and to, but only "changed" for long and hidden text. What an AI program writes over is kept whole, whether the field
 * is tracked or not, so that every value from before can be brought back: a secret as it is stored, and of a long text only the old one.
 */
export async function writeHistory(ctx: RunContext, { object, rows }: Batch): Promise<void> {
  const byAi = ctx.user.through === 'AI';
  if (!object.def.trackHistory && !byAi) return;
  const entries = rows.flatMap((row) => {
    if (byAi && !row.isNew) {
      return changedFields(object, row).filter((f) => !f.system).map((f) => {
        const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
        const [secret, long] = [valueType(f) === 'encryptedstring', valueType(f) === 'longtextarea' || valueType(f) === 'richtext'];
        const now = secret ? row.secrets[f.name] : row.change.record.values[f.name];
        return { record_id: row.id, field: f.name, old_value: text(secret ? row.oldSecrets[f.name] : row.old![f.name]), new_value: long && now ? '…' : text(now) };
      });
    }
    if (!object.def.trackHistory) return [];
    if (row.isNew) return [{ record_id: row.id, field: 'created', old_value: null, new_value: null }];
    return changedFields(object, row).filter((f) => f.trackHistory).map((f) => {
      const silent = ['longtextarea', 'richtext', 'encryptedstring'].includes(f.type);
      const text = (value: unknown): string | null => (silent || value === null || value === undefined ? null : String(value));
      return { record_id: row.id, field: f.name, old_value: text(row.old![f.name]), new_value: text(row.change.record.values[f.name]) };
    });
  });
  if (entries.length === 0) return;
  await ctx.db.query(
    `INSERT INTO crm_field_history (object, record_id, field, old_value, new_value, at, by_id, source, through)
     SELECT $1, v.record_id, v.field, v.old_value, v.new_value, $3, $4, $5, $6 FROM json_to_recordset($2::json) AS v(record_id text, field text, old_value text, new_value text)`,
    [object.def.name, JSON.stringify(entries), ctx.now.toISOString(), ctx.user.id, ctx.source, ctx.user.through ?? null]);
}

