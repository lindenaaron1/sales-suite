import { createReadStream } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import type pg from 'pg';
import { to as copyTo } from 'pg-copy-streams';
import type { Db } from '@sales-suite/platform';
import { isConflict, quoted, type ClosableDatabase, type PgDatabase } from '@sales-suite/platform/db';
import { VERSION } from '../version.js';
import { codeOf, diskProblem, exists, remove, rename, toDisk } from './disk.js';
import { APP, BackupProblem, CONTENTS, DATA, DATA_ITEMS, FORMAT, isDataName, isObjectColumn, isObjectTable, isOurSequence, isOurTable, tablePart, WITHOUT_ROWS, type Contents, type SequenceState, type TableContent, type TableShape, type Team } from './format.js';
import { knownMigrations, knownTables } from './known.js';
import { columnList, COPY_SESSION, countAndSum, sequenceNames, sequenceState, tableNames, tableShapes } from './tables.js';
import { BackupFile } from './zip-read.js';
import { ZipWriter } from './zip-write.js';

export interface BackupSource {
  readonly db: ClosableDatabase;
  readonly dataFolder: string;
}

export interface WriteOptions {
  readonly now?: Date;
  /** Gives up when it goes off. */
  readonly signal?: AbortSignal;
  /** What is done now, for a person who waits. */
  readonly step?: (text: string) => void;
}

export interface Written {
  readonly file: string;
  readonly bytes: number;
  readonly contents: Contents;
}

/** The rows of tables are plain text and pack well; files are mostly packed already, so little time goes into them. */
const [TABLE_LEVEL, FILE_LEVEL] = [6, 1];
/** Designs may change just then; the tables are read again a few times before it is said. */
const ATTEMPTS = 5;
/** The lock of the job that erases files for good (`jobs/run-log.ts`): a file must not go between the reading of its record and of itself. */
const PURGE_LOCK = "4015520, hashtext('purge-bins')";

export const inside = (folder: string, path: string): boolean => {
  const way = relative(resolve(folder), resolve(path));
  return way === '' || (!way.startsWith('..') && !isAbsolute(way));
};

/**
 * Writes everything into one ZIP file while the program goes on working. All tables are read as they were at one moment, and nothing
 * but names is kept in memory. The file is written as `<file>.part`, read again and compared as a whole, and only then gets its name,
 * so a file of that name is always a complete one. An older file of the same name stays until then.
 */
export async function writeBackup({ db, dataFolder }: BackupSource, file: string, { now = new Date(), signal, step = () => undefined }: WriteOptions = {}): Promise<Written> {
  if (!('pool' in db)) throw new BackupProblem('This database can\'t be backed up: it is only a small one for tests.');
  if (inside(dataFolder, file)) throw new BackupProblem('This is inside the folder that the backup is made of. Choose another folder, best on another drive.');
  if (!(await exists(join(dataFolder, 'field-key')))) throw new BackupProblem(`The file "field-key" is not in the data folder (${dataFolder}). Without it the encrypted fields could not be read any more, so no backup was made.`);
  const part = `${file}.part`;
  let writer: ZipWriter | null = null;
  try {
    await remove(part);
    writer = new ZipWriter(part, now, signal);
    step('Writing the tables');
    const tables = await withSnapshot(db as PgDatabase, (client, found) => copyTables(client, found, writer!), signal);
    signal?.throwIfAborted();
    step('Writing the files');
    const files = await copyFiles(dataFolder, writer);
    const { wanted, leftOut, ...rest } = tables;
    const there = new Set(writer.parts.map((p) => p.name.slice(DATA.length)));
    const contents: Contents = {
      app: APP, format: FORMAT, version: VERSION, madeAt: now.toISOString(), ...rest,
      parts: writer.parts, missing: wanted.filter((key) => !there.has(key)), leftOut: [...leftOut, ...files.leftOut],
    };
    await writer.end(CONTENTS, JSON.stringify(contents));
    await toDisk(part);
    signal?.throwIfAborted();
    step('Reading the file again to check it');
    await checked(part, signal);
    signal?.throwIfAborted();
    await rename(part, file).catch((error: unknown) => { throw new BackupProblem(`The backup could not get its name, because another program uses "${file}". Close that program or choose another name.`, { cause: error }); });
    return { file, bytes: (await stat(file)).size, contents };
  } catch (error) {
    await writer?.abandon(error);
    await remove(part).catch(() => undefined);
    if (signal?.aborted) throw signal.reason;
    throw diskProblem(error, writer?.written) ?? error;
  }
}

async function checked(file: string, signal: AbortSignal | undefined): Promise<void> {
  const opened = await BackupFile.open(file, VERSION, await knownMigrations());
  try {
    await opened.check(signal);
  } finally {
    opened.close();
  }
}

interface Found {
  readonly shapes: readonly TableShape[];
  readonly sequences: readonly SequenceState[];
  readonly leftOut: readonly string[];
}

/** A table or a sequence that was there a moment ago is gone, or a change of the designs and this one waited for each other. */
const isGone = (error: unknown): boolean => ['42P01', '42703'].includes(codeOf(error)) || isConflict(error);

/**
 * Opens one transaction that sees every table as it is at one moment. The tables are locked against changes of their columns first:
 * a table that is written anew by such a change would look empty to a transaction that began before it. Work on records goes on.
 */
async function withSnapshot<T>(db: PgDatabase, work: (client: pg.PoolClient, found: Found) => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  const client = await db.pool.connect();
  let closed: Error | null = null;
  const onError = (error: Error): void => { closed = error; };
  client.on('error', onError);
  // Whatever the database is asked just then, such as to wait for a lock: the connection is closed.
  const giveUp = (): void => { void client.end(); };
  signal?.addEventListener('abort', giveUp, { once: true });
  try {
    await client.query(COPY_SESSION);
    await client.query(`SELECT pg_advisory_lock(${PURGE_LOCK})`);
    for (let attempt = 1; ; attempt++) {
      const found = await snapshot(client).catch((error: unknown) => { if (isGone(error)) return null; throw error; });
      if (found) return await work(client, found);
      if (attempt === ATTEMPTS) throw new BackupProblem('The tables were being changed in the App Builder all the time. Try again in a moment.');
      await client.query('ROLLBACK');
    }
  } catch (error) {
    throw closed ?? error;
  } finally {
    signal?.removeEventListener('abort', giveUp);
    client.off('error', onError);
    // Its settings and its lock go with the connection.
    client.on('error', () => undefined);
    client.release(true);
  }
}

const dbOf = (client: pg.PoolClient): Db => ({ query: ((sql: string, params?: readonly unknown[]) => client.query(sql, params as unknown[])) as unknown as Db['query'] });

/** Null: a table came or went meanwhile. */
async function snapshot(client: pg.PoolClient): Promise<Found | null> {
  const db = dbOf(client);
  const [before, known] = [await tableNames(db), await knownTables()];
  const isOurs = (name: string): boolean => isOurTable(name) && (isObjectTable(name) || known.has(name));
  const ours = before.filter(isOurs);
  if (!ours.includes('crm_migrations')) throw new BackupProblem('There is no data of Sales Suite in this database. Look at the setting DATABASE_URL.');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  // A lock takes no snapshot: that is taken by the first question after it.
  await client.query(`LOCK TABLE ${ours.map(quoted).join(', ')} IN ACCESS SHARE MODE`);
  const now = await tableNames(db);
  if (now.join() !== before.join()) return null;
  const shapes = await tableShapes(db);
  for (const { name, columns } of shapes.values()) {
    const other = isObjectTable(name) && columns.find((c) => !isObjectColumn(c));
    if (other) throw new BackupProblem(`The table ${name} has a column that Sales Suite didn't make: "${other.name}" (${other.type}). Take it out of the database first.`);
  }
  const names = await sequenceNames(db);
  const sequences: SequenceState[] = [];
  // Sequences know no snapshot. Read at any time after it began, they are never behind the numbers in the tables.
  for (const name of names.filter(isOurSequence)) sequences.push(await sequenceState(db, name));
  return { shapes: ours.map((name) => shapes.get(name)!), sequences, leftOut: [...now.filter((n) => !isOurs(n)), ...names.filter((n) => !isOurSequence(n))].map((name) => `table ${name}`) };
}

type Tables = Pick<Contents, 'team' | 'migrations' | 'tables' | 'sequences' | 'leftOut'> & {
  /** The files that records speak of. */
  readonly wanted: readonly string[];
};

async function copyTables(client: pg.PoolClient, { shapes, sequences, leftOut }: Found, writer: ZipWriter): Promise<Tables> {
  const db = dbOf(client);
  const tables: TableContent[] = [];
  for (const shape of shapes) {
    if (WITHOUT_ROWS.has(shape.name)) {
      tables.push({ ...shape, rows: 0, sum: '0', withoutRows: true });
      continue;
    }
    const counted = await countAndSum(db, shape);
    await writer.add(tablePart(shape.name), client.query(copyTo(`COPY (SELECT ${columnList(shape)} FROM ${quoted(shape.name)}) TO STDOUT`)) as unknown as Readable, TABLE_LEVEL);
    tables.push({ ...shape, ...counted });
  }
  const has = (name: string): boolean => shapes.some((s) => s.name === name);
  const { rows: migrations } = await db.query<{ name: string; checksum: string }>('SELECT name, checksum FROM crm_migrations ORDER BY applied_at, name COLLATE "C"');
  const { rows: [team] } = has('team_state') ? await db.query<{ row: Record<string, unknown> }>('SELECT to_jsonb(t) AS row FROM team_state t LIMIT 1') : { rows: [] };
  const wanted: string[] = [];
  if (has('o_contentversion')) wanted.push(...(await db.query<{ key: string }>('SELECT DISTINCT storagekey AS key FROM o_contentversion WHERE storagekey IS NOT NULL')).rows.map((r) => r.key));
  if (has('crm_note_pictures')) wanted.push(...(await db.query<{ key: string }>("SELECT 'files/' || id AS key FROM crm_note_pictures")).rows.map((r) => r.key));
  await client.query('COMMIT');
  return { tables, sequences, migrations, leftOut, wanted, team: teamOf(team?.row) };
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const teamOf = (row: Record<string, unknown> | undefined): Team | null => (row ? { id: text(row['team_id']), name: text(row['team']), mode: text(row['mode']) ?? 'solo' } : null);

/** Every file below a folder, written as `files/…`, whatever its name. */
async function* filesBelow(root: string, name: string): AsyncGenerator<string> {
  const entries = await readdir(join(root, name), { withFileTypes: true }).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return [];
    throw error;
  });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory()) yield* filesBelow(root, `${name}/${entry.name}`);
    else yield `${name}/${entry.name}`;
  }
}

async function copyFiles(dataFolder: string, writer: ZipWriter): Promise<{ readonly leftOut: readonly string[] }> {
  const leftOut: string[] = [];
  const add = async (name: string): Promise<void> => {
    if (!isDataName(name)) {
      if (!name.endsWith('.part')) leftOut.push(`file ${name}`);
      return;
    }
    const path = join(dataFolder, ...name.split('/'));
    // An import or an export past its time can go while this runs. A file of a record that is gone is named in the list as missing.
    const kind = await lstat(path).catch(() => null);
    if (!kind) return;
    if (!kind.isFile()) {
      leftOut.push(`link ${name}`);
      return;
    }
    await writer.add(`${DATA}${name}`, createReadStream(path), FILE_LEVEL);
  };
  await add('field-key');
  for (const item of DATA_ITEMS.filter((i) => i !== 'field-key')) for await (const name of filesBelow(dataFolder, item)) await add(name);
  return { leftOut };
}
