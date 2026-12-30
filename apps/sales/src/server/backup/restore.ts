import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Writable } from 'node:stream';
import { from as copyFrom } from 'pg-copy-streams';
import type { Db } from '@sales-suite/platform';
import { createPgDatabase, migrate, quoted, type PgDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import { closeCore, createCore, fillIn } from '../core/core.js';
import { fieldKey } from '../files/field-key.js';
import { folderStorage } from '../files/storage.js';
import { VERSION } from '../version.js';
import { beside, finish, openPlace, startJournal, type Place } from './changeover.js';
import { codeOf, diskProblem, freeBytes, toDisk } from './disk.js';
import { BackupProblem, bytesInWords, DATA, isObjectTable, tablePart, type Contents, type TableContent, type TableShape } from './format.js';
import { allMigrations, knownMigrations } from './known.js';
import { adminsIn } from './admins.js';
import { closeTeamAfter, refuseBeforeRestore, setModeFor, type Closed } from './in-a-team.js';
import { columnList, COPY_SESSION, countAndSum, sequenceNames, tableShapes } from './tables.js';
import { BackupFile } from './zip-read.js';

export interface RestoreInto {
  /** SECRET: it holds the password of the database. */
  readonly databaseUrl: string;
  readonly dataFolder: string;
  /** This is a server that a team reaches over the internet. */
  readonly teamServer: boolean;
  /**
   * For a team: the sign-in name of the only admin who may sign in before the list of people was looked at. Without it every admin
   * may, and on a server a backup with more than one admin who can sign in is not restored.
   */
  readonly admin?: string | null;
}

/** What was restored. `closed`: the team's sign-in is closed to everybody but an admin until one has looked at the list of people. */
export type Restored = Contents & { readonly closed: Closed | null };

/** Whether the data of a backup is a team's: then people sign in to it. */
const ofATeam = ({ team }: Contents): boolean => team !== null && team.mode !== 'solo';

/** Opens a backup and checks all of it. Nothing is written anywhere. `admins`: of a team, the sign-in names of its admins who can sign in. */
export async function checkBackup(file: string): Promise<{ readonly contents: Contents; readonly bytes: number; readonly unpacked: number; readonly admins: readonly string[] }> {
  const opened = await BackupFile.open(file, VERSION, await knownMigrations());
  try {
    await opened.check();
    return { contents: opened.contents, bytes: opened.size, unpacked: opened.unpacked, admins: ofATeam(opened.contents) ? await adminsIn(opened) : [] };
  } finally {
    opened.close();
  }
}

/** What the database and a little air need beside the plain text of the rows. */
const AIR = 100_000_000;

/**
 * Puts a backup in the place of the data of this installation. Everything is checked first; then a second database and a second set of
 * files are made beside the present ones, and the program's own start is tried on them. Only when all of that worked they change
 * places, and only after that the old ones go. Until then every failure leaves the data as it was.
 *
 * The tables are made by the same numbered files as in a new installation (those the backup knows; what this version adds comes after
 * the rows, as after any update), and the tables of the objects from their description in the backup, which may hold nothing but plain
 * columns of six kinds. So no command to the database is ever read from the file.
 */
export async function restoreBackup(file: string, into: RestoreInto, step: (text: string) => void = () => undefined): Promise<Restored> {
  step('Checking the backup');
  const opened = await BackupFile.open(file, VERSION, await knownMigrations());
  let place: Place | null = null;
  try {
    // Before all of it is read: a small file can hold more than any disk has room for.
    const [free, needed] = [await freeBytes(into.dataFolder), opened.unpacked + AIR];
    if (free < needed) throw new BackupProblem(`The disk has too little room: ${bytesInWords(needed)} are needed beside your data of now, and ${bytesInWords(free)} are free.`);
    await opened.check();
    // On a server for a team the restored data is a team's, whatever it was before.
    if (into.teamServer || ofATeam(opened.contents)) refuseBeforeRestore(await adminsIn(opened), into.teamServer, into.admin ?? null);
    await mkdir(into.dataFolder, { recursive: true });
    place = await openPlace(into);
    await startJournal(place);
    step('Unpacking the files');
    await unpackFiles(opened, place.newFiles);
    step('Making the tables');
    const closed = await makeDatabase(opened, place, into, step);
    step('Changing over');
    await finish(place);
    return { ...opened.contents, closed };
  } catch (error) {
    if (place && !(await place.undo().catch(() => true))) throw new BackupProblem('The backup is restored, but a file of the old data is still in use. Close other programs, then start Sales Suite: it finishes the rest by itself.', { cause: error });
    throw diskProblem(error) ?? databaseProblem(error) ?? error;
  } finally {
    await place?.close();
    opened.close();
  }
}

/** What PostgreSQL refuses for a reason outside of this program. */
function databaseProblem(error: unknown): BackupProblem | null {
  const why = (text: string): BackupProblem => new BackupProblem(text, { cause: error });
  const code = codeOf(error);
  if (code === '42501') return why('The user of the database may not make a database. Give it that right (ALTER USER … CREATEDB), then try again.');
  if (code === '53100') return why('The disk of the database is full. Make room on it, then try again.');
  if (code === '55006') return why('Another program uses the database. Stop Sales Suite and everything else that works on it, then try again.');
  if (code === 'ECONNREFUSED' || code === '28P01' || code === '3D000' || code === 'ENOTFOUND') return why('The database can\'t be reached, or it refuses the sign-in. Look at the setting DATABASE_URL.');
  return null;
}

async function unpackFiles(opened: BackupFile, into: string): Promise<void> {
  await mkdir(join(into, 'files'), { recursive: true, mode: 0o700 });
  for (const part of opened.dataParts) {
    const path = join(into, ...part.name.slice(DATA.length).split('/'));
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await opened.read(part, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    await toDisk(path);
  }
}

async function makeDatabase(opened: BackupFile, place: Place, into: RestoreInto, step: (text: string) => void): Promise<Closed | null> {
  const { contents } = opened;
  const url = await beside(place);
  const db = createPgDatabase({ connectionString: url, max: 4, connectionTimeoutMillis: 10_000, statement_timeout: 0, idle_in_transaction_session_timeout: 0, application_name: 'sales-suite-restore' });
  let isOpen = true;
  try {
    const names = new Set(contents.migrations.map((m) => m.name));
    await migrate(db, (await allMigrations()).filter((m) => names.has(m.name)));
    await loadRows(db, opened, step);
    step('Comparing the tables with the backup');
    await compareRows(db, contents.tables);
    await db.query('ANALYZE');

    // The program's own start, on the new tables: what a newer version adds, the indexes of the objects, and its designs.
    step('Starting the program with the restored data');
    const files = join(place.newFiles, 'files');
    const core = await createCore({ db, storage: folderStorage(files), dataFiles: localFileStore(files), encryptionKey: await fieldKey(place.newFiles) });
    isOpen = false;
    try {
      await core.platform.schema.ensureTables(core.systemContext('migration'));
      await setModeFor(db, into.teamServer);
      const closed = await closeTeamAfter(core, contents.madeAt, into.admin ?? null);
      await fillIn(core);
      return closed;
    } finally {
      await closeCore(core);
    }
  } finally {
    if (isOpen) await db.close();
  }
}

/** On a connection told the same as the one that wrote the backup: a time is another text in another time zone, and so another sum. */
async function compareRows(db: PgDatabase, tables: readonly TableContent[]): Promise<void> {
  const client = await db.pool.connect();
  client.on('error', () => undefined);
  try {
    await client.query(COPY_SESSION);
    const own: Db = { query: ((sql: string, params?: readonly unknown[]) => client.query(sql, params as unknown[])) as unknown as Db['query'] };
    for (const table of tables) {
      const { rows, sum } = await countAndSum(own, table);
      if (rows !== table.rows || sum !== table.sum) throw new BackupProblem(`The table ${table.name} is not the same after the restore as in the backup.`);
    }
  } finally {
    client.release(true);
  }
}

const sameShape = (a: TableShape, b: TableShape): boolean =>
  a.columns.length === b.columns.length && a.columns.every((c, i) => { const d = b.columns[i]!; return c.name === d.name && c.type === d.type && c.collation === d.collation && c.notNull === d.notNull; });

function objectTable({ name, columns, key }: TableContent): string {
  const lines = columns.map((c) => `${quoted(c.name)} ${c.type}${c.collation ? ' COLLATE "C"' : ''}${c.notNull && !key.includes(c.name) ? ` NOT NULL${c.type === 'boolean' ? ' DEFAULT false' : ''}` : ''}`);
  return `CREATE TABLE ${quoted(name)} (${[...lines, ...(key.length > 0 ? [`PRIMARY KEY (${key.map(quoted).join(', ')})`] : [])].join(', ')})`;
}

async function loadRows(db: PgDatabase, opened: BackupFile, step: (text: string) => void): Promise<void> {
  const { tables, sequences, parts } = opened.contents;
  for (const table of tables.filter((t) => isObjectTable(t.name))) await db.query(objectTable(table));
  const made = await tableShapes(db);
  const other = tables.find((t) => !made.has(t.name) || !sameShape(t, made.get(t.name)!));
  if (other || made.size !== tables.length) throw new BackupProblem(`This backup is damaged or was changed: ${other ? `the table ${other.name} is not the one its version has` : 'a table is missing in it'}. Use another backup.`);

  // Rows may point at rows of a table that comes later, so the rules between tables are taken away and made again when all are there.
  const { rows: links } = await db.query<{ table: string; name: string; rule: string }>("SELECT conrelid::regclass::text AS table, quote_ident(conname) AS name, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE contype = 'f' AND connamespace = current_schema()::regnamespace");
  for (const { table, name } of links) await db.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
  // A few tables begin with a row.
  await db.query(`TRUNCATE ${tables.map((t) => quoted(t.name)).join(', ')}`);

  step('Reading the rows in');
  const byName = new Map(parts.map((p) => [p.name, p]));
  const client = await db.pool.connect();
  client.on('error', () => undefined);
  try {
    await client.query(COPY_SESSION);
    for (const table of tables) {
      const part = byName.get(tablePart(table.name));
      if (part) await opened.read(part, client.query(copyFrom(`COPY ${quoted(table.name)} (${columnList(table)}) FROM STDIN`)) as unknown as Writable);
    }
  } finally {
    client.release(true);
  }

  for (const { table, name, rule } of links) await db.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${rule}`);
  const there = new Set(await sequenceNames(db));
  for (const s of sequences) {
    // The numbers were checked to be whole numbers when the list of contents was read.
    if (!there.has(s.name)) await db.query(`CREATE SEQUENCE ${quoted(s.name)} START WITH ${s.start} MINVALUE ${s.min}`);
    await db.query('SELECT setval($1::regclass, $2::bigint, $3)', [quoted(s.name), s.last, s.called]);
  }
}
