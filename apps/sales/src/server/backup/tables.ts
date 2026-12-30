import type { Db } from '@sales-suite/platform';
import { quoted } from '@sales-suite/platform/db';
import type { ColumnShape, SequenceState, TableShape } from './format.js';

/**
 * What a connection is told before it writes or reads rows as text, so that the same value is the same text on every computer.
 * A copy may take longer than any page, and it waits for the disk in between.
 */
export const COPY_SESSION = `SET TimeZone = 'UTC'; SET DateStyle = 'ISO, YMD'; SET IntervalStyle = 'iso_8601'; SET extra_float_digits = 1; SET bytea_output = 'hex'; SET client_encoding = 'UTF8';
  SET statement_timeout = 0; SET lock_timeout = 0; SET idle_in_transaction_session_timeout = 0`;

export async function tableNames(db: Db): Promise<readonly string[]> {
  const { rows } = await db.query<{ name: string }>("SELECT relname::text AS name FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind IN ('r', 'p') ORDER BY relname COLLATE \"C\"");
  return rows.map((r) => r.name);
}

/** Every table with its columns in the order they stand in. Columns that PostgreSQL works out itself are not among them. */
export async function tableShapes(db: Db): Promise<ReadonlyMap<string, TableShape>> {
  const { rows } = await db.query<{ table: string; name: string; type: string; collation: string | null; not_null: boolean; key: number | null }>(
    `SELECT c.relname::text AS table, a.attname::text AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
       CASE WHEN a.attcollation <> t.typcollation THEN (SELECT collname::text FROM pg_collation WHERE oid = a.attcollation) END AS collation,
       array_position(i.indkey::int2[], a.attnum)::int AS key
     FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' JOIN pg_type t ON t.oid = a.atttypid
     LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
     WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind IN ('r', 'p') ORDER BY c.relname COLLATE "C", a.attnum`);
  const found = new Map<string, { name: string; columns: ColumnShape[]; key: { name: string; at: number }[] }>();
  for (const r of rows) {
    const table = found.get(r.table) ?? { name: r.table, columns: [], key: [] };
    table.columns.push({ name: r.name, type: r.type, collation: r.collation, notNull: r.not_null });
    if (r.key !== null) table.key.push({ name: r.name, at: r.key });
    found.set(r.table, table);
  }
  return new Map([...found].map(([name, t]) => [name, { ...t, key: t.key.sort((a, b) => a.at - b.at).map((k) => k.name) }]));
}

export async function sequenceNames(db: Db): Promise<readonly string[]> {
  const { rows } = await db.query<{ name: string }>("SELECT relname::text AS name FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'S' ORDER BY relname COLLATE \"C\"");
  return rows.map((r) => r.name);
}

export async function sequenceState(db: Db, name: string): Promise<SequenceState> {
  const { rows: [r] } = await db.query<SequenceState>(
    `SELECT $1::text AS name, s.seqstart::text AS start, s.seqmin::text AS min, v.last_value::text AS last, v.is_called AS called FROM ${quoted(name)} v, pg_sequence s WHERE s.seqrelid = $2::regclass`, [name, quoted(name)]);
  return r!;
}

export const columnList = (table: TableShape): string => table.columns.map((c) => quoted(c.name)).join(', ');

/**
 * How many rows a table has, and one number made of every value in them: the sum over all rows of a number taken from the SHA-256 of
 * the row's text. The order of the rows doesn't matter, and any other value, one missing row or one row twice gives another sum.
 */
export async function countAndSum(db: Db, table: TableShape): Promise<{ readonly rows: number; readonly sum: string }> {
  const { rows: [r] } = await db.query<{ n: string; sum: string }>(
    `SELECT count(*)::text AS n, COALESCE(sum(('x' || left(encode(sha256(convert_to(ROW(${columnList(table)})::text, 'UTF8')), 'hex'), 15))::bit(60)::bigint::numeric), 0)::text AS sum FROM ${quoted(table.name)}`);
  return { rows: Number(r!.n), sum: r!.sum };
}
