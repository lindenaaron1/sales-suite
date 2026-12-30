import type { RunContext } from '../../contracts.js';
import { quoted } from '../../db/names.js';
import { formatAutoNumber } from '../autonumber.js';
import { dayIn } from '../query/dates.js';
import type { FieldModel, Model, ObjectModel } from '../model.js';
import { SEARCH_COLUMN, searchTextSql } from '../query/search.js';
import type { TxContext } from '../save/pipeline.js';
import { sequenceName } from '../save/write.js';
import { columnDefinition, columnsOf } from './columns.js';
import { syncIndexes } from './indexes.js';

const BIN_COLUMNS = ['_search text', '_deleted_at timestamptz', '_deleted_by text', '_deletion_id text', '_deletion_root boolean'];

export async function tableColumns(ctx: Pick<RunContext, 'db'>, table: string): Promise<Set<string>> {
  const { rows } = await ctx.db.query<{ name: string }>('SELECT attname AS name FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped', [quoted(table)]);
  return new Set(rows.map((r) => r.name));
}

/** Brings the table of an object in line with its fields: makes what is missing, never takes a column away. */
export async function syncObject(ctx: TxContext, object: ObjectModel): Promise<void> {
  const present = await tableColumns(ctx, object.table);
  // A geolocation's two numbers are fields of the object themselves.
  const planned = object.fields.filter((f) => f.type !== 'location').flatMap((field) => columnsOf(field).map((column) => ({ field, column })));
  const missing = planned.filter(({ column }) => !present.has(column.name));
  if (present.size === 0) {
    const columns = missing.map(({ field, column }) => `${columnDefinition(column)}${field.name === 'Id' ? ' PRIMARY KEY' : ''}`);
    await ctx.db.query(`CREATE TABLE ${quoted(object.table)} (${[...columns, ...BIN_COLUMNS].join(', ')})`);
  } else if (missing.length > 0) {
    await ctx.db.query(`ALTER TABLE ${quoted(object.table)} ${missing.map(({ column }) => `ADD COLUMN ${columnDefinition(column)}`).join(', ')}`);
  }
  for (const field of object.fields.filter((f) => f.type === 'autonumber')) {
    await ctx.db.query(`CREATE SEQUENCE IF NOT EXISTS ${quoted(sequenceName(object, field))} START WITH ${Math.max(1, Math.trunc(field.startingNumber ?? 1))} MINVALUE 0`);
    if (present.size > 0 && missing.some((m) => m.field === field)) await numberExisting(ctx, object, field);
  }
  await syncIndexes(ctx.db, object);
}

export async function syncAll(ctx: TxContext, model: Model): Promise<void> {
  for (const object of model.objects.values()) await syncObject(ctx, object);
}

/** Records that were there before an auto-number field get their numbers in the order they were created. */
export async function numberExisting(ctx: TxContext, object: ObjectModel, field: FieldModel): Promise<void> {
  const { rows } = await ctx.db.query<{ id: string }>(`SELECT id FROM ${quoted(object.table)} WHERE ${quoted(field.column!)} IS NULL ORDER BY createddate, id`);
  if (rows.length === 0) return;
  const { rows: numbers } = await ctx.db.query<{ n: number }>(`SELECT nextval($1::regclass) AS n FROM generate_series(1, $2::int)`, [quoted(sequenceName(object, field)), rows.length]);
  const sorted = numbers.map((r) => Number(r.n)).sort((a, b) => a - b);
  const today = dayIn(ctx.now, ctx.user.timeZone);
  const values = rows.map((r, i) => ({ id: r.id, v: formatAutoNumber(field.displayFormat ?? object.def.nameAutoNumberFormat ?? '{0}', sorted[i]!, today) }));
  await ctx.db.query(`UPDATE ${quoted(object.table)} t SET ${quoted(field.column!)} = v.v FROM json_to_recordset($1::json) AS v(id text, v text) WHERE t.id = v.id`, [JSON.stringify(values)]);
  await refreshSearch(ctx, object);
}

export async function refreshSearch(ctx: TxContext, object: ObjectModel): Promise<void> {
  const text = searchTextSql(object, (f) => quoted(f.column!));
  await ctx.db.query(`UPDATE ${quoted(object.table)} SET ${SEARCH_COLUMN} = ${text} WHERE ${SEARCH_COLUMN} IS DISTINCT FROM ${text}`);
}
