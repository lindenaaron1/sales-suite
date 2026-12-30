import type { Tx } from '../../contracts.js';
import { dbName, quoted } from '../../db/names.js';
import { valueType, type FieldModel, type ObjectModel } from '../model.js';
import { phoneKeySql } from '../query/phone-key.js';
import { SEARCH_COLUMN } from '../query/search.js';
import { fieldSql, sortSql } from '../query/select.js';
import { uniqueKeySql } from '../save/checks.js';

/** Fields that lists are sorted by all day. Others get an index with `"indexed": true` in their design. */
const SORTED_LISTS: Readonly<Record<string, readonly string[]>> = {
  Lead: ['Company', 'City'],
  Task: ['ActivityDate'],
  Opportunity: ['CloseDate'],
};

/** Looked up by a number that another record shows. */
const FOUND_BY_PHONE: ReadonlySet<string> = new Set(['Lead', 'Contact', 'Account']);

const uniqueKind = (field: FieldModel): string => (field.caseSensitive ? 'uc' : 'u');

/** The field whose unique index has this name. */
export function uniqueFieldOf(object: ObjectModel, index: string): FieldModel | undefined {
  return object.fields.find((f) => f.column && f.unique && dbName(uniqueKind(f), object.table, f.column) === index);
}

/** Every index an object should have, by name. */
export function wantedIndexes(object: ObjectModel, hasTrigram: boolean): Map<string, string> {
  const wanted = new Map<string, string>();
  const table = quoted(object.table);
  const add = (kind: string, field: string, definition: (name: string) => string): void => {
    const name = dbName(kind, object.table, field);
    wanted.set(name, definition(quoted(name)));
  };
  const own = (field: FieldModel): string => fieldSql(table, object, field);

  for (const field of object.fields) {
    if (!field.column || valueType(field) === 'encryptedstring' || field.name === 'Id') continue;
    const key = uniqueKeySql(field, own(field));
    if (field.unique) add(uniqueKind(field), field.column, (n) => `CREATE UNIQUE INDEX ${n} ON ${table} ((${key})) WHERE NOT isdeleted`);
    else if (field.externalId) add('x', field.column, (n) => `CREATE INDEX ${n} ON ${table} ((${key}))`);
    const isStamp = field.name === 'CreatedById' || field.name === 'LastModifiedById';
    if (field.type === 'phone' && FOUND_BY_PHONE.has(object.def.name)) add('p', field.column, (n) => `CREATE INDEX ${n} ON ${table} ((${phoneKeySql(quoted(field.column!))}))`);
    if (field.type === 'reference' && !isStamp) add('f', field.column, (n) => `CREATE INDEX ${n} ON ${table} (${quoted(field.column!)}) WHERE ${quoted(field.column!)} IS NOT NULL`);
  }

  const sorted = new Set([object.def.nameField, 'CreatedDate', ...(SORTED_LISTS[object.def.name] ?? []), ...object.fields.filter((f) => f.indexed).map((f) => f.name)]);
  for (const name of sorted) {
    const field = object.byName.get(name.toLowerCase());
    const stored = field && (field.column || (field.type === 'name' && field.parts?.length));
    if (!stored || valueType(field) === 'picklist') continue;
    // The same expression, blanks place and tie-breaker as a list's ORDER BY, so that a page of 50 reads 50 entries.
    add('s', field.column ?? field.name, (n) => `CREATE INDEX ${n} ON ${table} ((${sortSql({ sql: own(field), field })}) ASC NULLS FIRST, id)`);
  }
  if (hasTrigram) add('g', SEARCH_COLUMN, (n) => `CREATE INDEX ${n} ON ${table} USING gin (${SEARCH_COLUMN} gin_trgm_ops)`);
  add('b', 'deletion', (n) => `CREATE INDEX ${n} ON ${table} (_deletion_id) WHERE _deletion_id IS NOT NULL`);
  return wanted;
}

export async function syncIndexes(tx: Tx, object: ObjectModel): Promise<void> {
  const [{ rows: present }, { rows: trigram }] = [
    await tx.query<{ name: string }>('SELECT c.relname AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass($1) AND NOT i.indisprimary', [quoted(object.table)]),
    await tx.query("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'"),
  ];
  const wanted = wantedIndexes(object, trigram.length > 0);
  const names = new Set(present.map((r) => r.name));
  // Only indexes of this module's own naming: one that somebody added by hand stays.
  for (const name of names) if (!wanted.has(name) && /^(u|uc|x|f|p|s|g|b)_o_/.test(name)) await tx.query(`DROP INDEX ${quoted(name)}`);
  for (const [name, sql] of wanted) if (!names.has(name)) await tx.query(sql);
}

/** Before a column changes its type or name: its indexes go, and `syncIndexes` makes the right ones again. */
export async function dropIndexesOn(tx: Tx, table: string, columns: readonly string[]): Promise<void> {
  const { rows } = await tx.query<{ name: string }>(
    `SELECT DISTINCT c.relname AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_depend d ON d.objid = i.indexrelid AND d.classid = 'pg_class'::regclass AND d.refobjid = i.indrelid
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = d.refobjsubid
     WHERE i.indrelid = to_regclass($1) AND NOT i.indisprimary AND a.attname = ANY($2::text[])`, [quoted(table), columns]);
  for (const { name } of rows) await tx.query(`DROP INDEX ${quoted(name)}`);
}
