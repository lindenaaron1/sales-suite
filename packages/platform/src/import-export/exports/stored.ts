import type { Db, FieldValue } from '../../contracts.js';
import type { ExportColumn, ExportRow } from '../write/cells.js';

const PAGE = 1000;

/**
 * A table of the database that is not an object, as a file of the full export. All `sql` and `from` are fixed text of the
 * code, never anything a person typed.
 */
export interface StoredTable {
  /** The file's name without `.csv`. */
  readonly name: string;
  readonly columns: readonly { readonly label: string; readonly type: ExportColumn['type']; readonly sql: string }[];
  /** What comes after FROM, joins included. */
  readonly from: string;
  /** What makes a row unique, in the order of the file. `type` is PostgreSQL's. */
  readonly key: readonly { readonly sql: string; readonly type: 'text' | 'bigint' | 'integer' }[];
}

/** Each page starts after the last key of the one before, as the pages of the records do. */
export async function* storedRows(db: Db, { columns, from, key }: StoredTable, onRow: () => void): AsyncGenerator<ExportRow> {
  const picked = [...columns.map((c) => c.sql), ...key.map((k) => `(${k.sql})::text`)].map((sql, i) => `${sql} AS c${i}`).join(', ');
  const order = key.map((k) => k.sql).join(', ');
  const after = `WHERE (${order}) > (${key.map((k, i) => `$${i + 2}::text::${k.type}`).join(', ')})`;
  let last: readonly string[] = [];
  for (;;) {
    const { rows } = await db.query<Record<string, FieldValue>>(`SELECT ${picked} FROM ${from} ${last.length > 0 ? after : ''} ORDER BY ${order} LIMIT $1::int`, [PAGE, ...last]);
    for (const row of rows) {
      onRow();
      yield { cells: columns.map((_, i) => row[`c${i}`] ?? null) };
    }
    if (rows.length < PAGE) return;
    const end = rows.at(-1)!;
    last = key.map((_, i) => String(end[`c${columns.length + i}`]));
  }
}
