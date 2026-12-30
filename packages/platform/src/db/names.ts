import { createHash } from 'node:crypto';

/** PostgreSQL cuts a longer name off without a word, which could make two names equal. */
const LIMIT = 63;

export function quoted(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** The parts joined with `_`, in lower case; when too long, cut and ended with a hash of the whole name. */
export function dbName(...parts: string[]): string {
  const whole = parts.join('_').toLowerCase();
  if (whole.length <= LIMIT) return whole;
  const hash = createHash('sha256').update(whole).digest('hex').slice(0, 10);
  return `${whole.slice(0, LIMIT - 11)}_${hash}`;
}

export function tableName(object: string): string {
  return dbName('o', object);
}

export function columnName(field: string): string {
  return dbName(field);
}

/** With the id of its design: what the history of the records and links that wait call a field in the bin. A new field may have its name by then. */
export const BIN_FIELD = 'deleted:';

/** Text whose capitals and order follow a dictionary and not the setting of the database, which may know plain letters only. */
export const asWords = (sql: string): string => `(${sql}) COLLATE crm_text`;

/**
 * What words are compared, found and sorted by: small and capital letters are the same, and an umlaut or accent stands
 * beside its plain letter.
 */
export const wordOrder = (sql: string): string => `lower(${asWords(sql)})`;
