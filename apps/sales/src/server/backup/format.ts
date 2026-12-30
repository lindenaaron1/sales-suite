/**
 * A backup is one ZIP file: `backup.json` (the list of contents, written last), `tables/<table>.copy` with the rows of a table as
 * PostgreSQL's COPY writes them as text, and `data/…` with what belongs to it from the data folder. See README.md beside this file.
 */
export const APP = 'sales-suite';
export const FORMAT = 2;
export const CONTENTS = 'backup.json';

/** The message is for the person, as it is, and names files and folders only: never a value of a record. */
export class BackupProblem extends Error {
  override readonly name = 'BackupProblem';
}

export interface ColumnShape {
  readonly name: string;
  /** As PostgreSQL writes it: `text`, `numeric`, `timestamp with time zone`. */
  readonly type: string;
  /** Null: the usual one of its type. */
  readonly collation: string | null;
  readonly notNull: boolean;
}

export interface TableShape {
  readonly name: string;
  readonly columns: readonly ColumnShape[];
  /** The columns of the primary key. */
  readonly key: readonly string[];
}

export interface TableContent extends TableShape {
  readonly rows: number;
  /** Worked out from every value of every row, whatever their order; see `tables.ts`. */
  readonly sum: string;
  /** The table goes along without its rows. */
  readonly withoutRows?: true;
}

export interface SequenceState {
  readonly name: string;
  readonly start: string;
  readonly min: string;
  readonly last: string;
  readonly called: boolean;
}

/** One file inside the ZIP. */
export interface Part {
  readonly name: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface Team {
  readonly id: string | null;
  readonly name: string | null;
  readonly mode: string;
}

export interface Contents {
  readonly app: string;
  readonly format: number;
  /** Of the program that wrote it. */
  readonly version: string;
  readonly madeAt: string;
  /** Null for a program that one person uses. */
  readonly team: Team | null;
  /** The files that made the tables, in their order. */
  readonly migrations: readonly { readonly name: string; readonly checksum: string }[];
  readonly tables: readonly TableContent[];
  readonly sequences: readonly SequenceState[];
  readonly parts: readonly Part[];
  /** Files that records speak of and that were not in the data folder. */
  readonly missing: readonly string[];
  /** Tables and files of somebody else in the same database or folder. */
  readonly leftOut: readonly string[];
}

/** Whoever holds one of these is let in without a password, so a copy of the data must not hold them. */
export const WITHOUT_ROWS: ReadonlySet<string> = new Set(['team_sessions', 'team_invitations', 'team_ai_keys', 'team_tries']);

const TABLE = /^(crm|team|o)_[a-z0-9_]{1,60}$/;
const SEQUENCE = /^(crm|team|seq_o)_[a-z0-9_]{1,60}$/;
const COLUMN = /^[a-z_][a-z0-9_]{0,62}$/;
export const isOurTable = (name: string): boolean => TABLE.test(name);
export const isOurSequence = (name: string): boolean => SEQUENCE.test(name);

/** The tables of the objects are made from their designs; every other one by the files with the numbers. */
export const isObjectTable = (name: string): boolean => name.startsWith('o_');

/** What the table of an object is made of. Nothing else is taken from a file: its text becomes part of a command to the database. */
const OBJECT_TYPES: ReadonlySet<string> = new Set(['text', 'boolean', 'numeric', 'date', 'timestamp with time zone', 'time without time zone']);
export const isObjectColumn = ({ type, collation }: ColumnShape): boolean => OBJECT_TYPES.has(type) && (collation === null || (collation === 'C' && type === 'text'));

export const tablePart = (table: string): string => `tables/${table}.copy`;
const TABLE_PART = /^tables\/([a-z0-9_]+)\.copy$/;
export const DATA = 'data/';

/** What belongs to the data and lies in the data folder; everything else there is a log, a download or a setting of this one computer. */
export const DATA_ITEMS = ['field-key', 'files', 'office'] as const;
/** Names that mean a device on Windows, whatever comes after a dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const goodStep = (step: string): boolean => /^[\w-][\w.-]{0,120}$/.test(step) && !step.endsWith('.') && !DEVICE.test(step);

/** Whether a file of the data folder, written as `files/<name>`, may be in a backup. No name that fits leaves the folder, on any system. */
export function isDataName(name: string): boolean {
  if (name === 'field-key') return true;
  const [item, ...steps] = name.split('/');
  return (item === 'files' || item === 'office') && steps.length >= 1 && steps.length <= 5 && steps.every(goodStep) && !name.endsWith('.part');
}

export const isPartName = (name: string): boolean => (name.startsWith(DATA) ? isDataName(name.slice(DATA.length)) : isOurTable(TABLE_PART.exec(name)?.[1] ?? ''));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isWhole = (value: unknown): value is string => isText(value) && /^-?\d{1,19}$/.test(value);
const listOf = <T>(value: unknown, good: (item: Record<string, unknown>) => boolean): value is T[] => Array.isArray(value) && value.every((item) => isObject(item) && good(item));
const isColumn = (c: Record<string, unknown>): boolean => isText(c['name']) && COLUMN.test(c['name']) && isText(c['type']) && (c['collation'] === null || isText(c['collation'])) && typeof c['notNull'] === 'boolean';

const damaged = (what: string): BackupProblem => new BackupProblem(`This backup is damaged or was changed: ${what}. Use another backup.`);

/** `1.10.0` is newer than `1.9.3`. */
function isNewer(version: string, than: string): boolean {
  const [a, b] = [version, than].map((v) => v.split('-')[0]!.split('.').map(Number));
  const at = a!.findIndex((n, i) => n !== (b![i] ?? 0));
  return at >= 0 && a![at]! > (b![at] ?? 0);
}

/**
 * Reads the list of contents and refuses what this program can't take: another program's file, one from a newer version, or a list that
 * doesn't fit together. `known`: every numbered file this program brings.
 */
export function readContents(text: string, version: string, known: ReadonlyMap<string, string>): Contents {
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    throw damaged('its list of contents can\'t be read');
  }
  if (!isObject(read) || !isText(read['app']) || !isText(read['version']) || !isCount(read['format'])) throw new BackupProblem('This file is not a backup of Sales Suite.');
  if (read['app'] !== APP) throw new BackupProblem('This is a backup of another program, not of Sales Suite.');
  const newer = new BackupProblem(`This backup was made with a newer version of Sales Suite (${read['version'].slice(0, 40)}). Install that version or a newer one first.`);
  if (read['format'] > FORMAT || isNewer(read['version'], version)) throw newer;
  if (read['format'] < FORMAT) {
    throw new BackupProblem('This backup was made by an earlier version, as a copy of the database\'s own files. Only the installed program opens it, on the same kind of computer: use File, Restore there.');
  }
  const { madeAt, team, migrations, tables, sequences, parts, missing, leftOut } = read;
  const fits = isText(madeAt) && (team === null || (isObject(team) && isText(team['mode'])))
    && listOf(migrations, (m) => isText(m['name']) && isText(m['checksum']))
    && listOf<TableContent>(tables, (t) => isText(t['name']) && isOurTable(t['name']) && listOf(t['columns'], isColumn) && Array.isArray(t['key']) && t['key'].every(isText) && isCount(t['rows']) && isText(t['sum']))
    && listOf<SequenceState>(sequences, (s) => isText(s['name']) && isOurSequence(s['name']) && isWhole(s['start']) && isWhole(s['min']) && isWhole(s['last']) && typeof s['called'] === 'boolean')
    && listOf<Part>(parts, (p) => isText(p['name']) && isCount(p['bytes']) && isText(p['sha256']) && /^[0-9a-f]{64}$/.test(p['sha256']))
    && [missing, leftOut].every((list) => Array.isArray(list) && list.every(isText));
  if (!fits) throw damaged('its list of contents is not complete');
  const contents = read as unknown as Contents;

  if (contents.migrations.some((m) => known.get(m.name) !== m.checksum)) throw newer;
  for (const [what, names] of [['table', contents.tables], ['sequence', contents.sequences], ['file', contents.parts], ['step', contents.migrations]] as const) {
    if (new Set(names.map((n) => n.name.toLowerCase())).size !== names.length) throw damaged(`it lists a ${what} twice`);
  }
  const wrong = contents.parts.find((p) => !isPartName(p.name));
  if (wrong) throw damaged('it lists a file with a name that no backup has');
  const listed = new Set(contents.parts.map((p) => p.name));
  for (const table of contents.tables) {
    if (new Set(table.columns.map((c) => c.name)).size !== table.columns.length || table.key.some((k) => !table.columns.some((c) => c.name === k))) throw damaged('a table is described wrongly');
    if (isObjectTable(table.name) && !table.columns.every(isObjectColumn)) throw damaged('a table has a column of a kind that no object has');
    if (listed.has(tablePart(table.name)) === (table.withoutRows === true)) throw damaged('the rows of a table are not where they belong');
    if (WITHOUT_ROWS.has(table.name) && !table.withoutRows) throw damaged('it holds sign-ins, which no backup does');
  }
  const tableParts = new Set(contents.tables.map((t) => tablePart(t.name)));
  if (contents.parts.some((p) => p.name.startsWith('tables/') && !tableParts.has(p.name))) throw damaged('it holds rows of a table it doesn\'t list');
  if (!listed.has(`${DATA}field-key`)) throw damaged('the key of the encrypted fields is missing');
  return contents;
}

export function bytesInWords(bytes: number): string {
  const steps = [[1e9, 'GB'], [1e6, 'MB'], [1e3, 'KB']] as const;
  const [size, unit] = steps.find(([s]) => bytes >= s) ?? [1, 'bytes'];
  const n = bytes / size;
  return `${n >= 10 || size === 1 ? Math.round(n) : n.toFixed(1)} ${unit}`;
}
