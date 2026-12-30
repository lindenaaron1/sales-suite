import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { quoted } from '@sales-suite/platform/db';
import { exists, remove, rename, toDisk } from './disk.js';
import { BackupProblem, DATA_ITEMS } from './format.js';

/**
 * How a restored state takes the place of the present one. Both databases stand on the same server and both sets of files in the same
 * folder, so changing over is only giving names: first the two databases in one step, then the files. A note in the data folder says
 * what goes on. After a power cut the next start reads it: when the databases have changed names already, it finishes with the files;
 * otherwise it throws the new state away. Either way the data and the files belong together.
 */
interface Note {
  readonly database: string;
  /** The new one, until it gets the name. */
  readonly beside: string;
  /** The old one, from then on. */
  readonly before: string;
}

export interface Where { readonly databaseUrl: string; readonly dataFolder: string }

export interface Place {
  readonly note: Note;
  readonly newFiles: string;
  readonly oldFiles: string;
  readonly folder: string;
  readonly admin: pg.Client;
  readonly databaseUrl: string;
  /** Throws the new state away. False: it has taken over already, and only the files may still have to follow. */
  undo(): Promise<boolean>;
  close(): Promise<void>;
}

const NOTE = 'restoring.json';
const FOLDER = 'restoring';
const LOCK = 4_015_530;
/** The name under which the server and its jobs work on the database. */
const PROGRAM = 'sales-suite';

const databaseOf = (url: string): string => decodeURIComponent(new URL(url).pathname.slice(1)) || 'postgres';
function withDatabase(address: string, name: string): string {
  const url = new URL(address);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.href;
}

/** Names of databases are given away and taken from here: a connection to another database of the same server. */
async function openAdmin(databaseUrl: string): Promise<pg.Client> {
  const own = databaseOf(databaseUrl);
  let last: unknown;
  for (const name of ['postgres', 'template1'].filter((n) => n !== own)) {
    const client = new pg.Client({ connectionString: withDatabase(databaseUrl, name), connectionTimeoutMillis: 10_000, application_name: 'sales-suite-restore' });
    client.on('error', () => undefined);
    try {
      await client.connect();
      return client;
    } catch (error) {
      last = error;
      await client.end().catch(() => undefined);
    }
  }
  throw last;
}

const isThere = async (admin: pg.Client, name: string): Promise<boolean> => (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount === 1;
const drop = (admin: pg.Client, name: string): Promise<unknown> => admin.query(`DROP DATABASE IF EXISTS ${quoted(name)} WITH (FORCE)`);

async function placeFor({ databaseUrl, dataFolder }: Where, admin: pg.Client, note: Note): Promise<Place> {
  const folder = join(dataFolder, FOLDER);
  const place: Place = {
    note, folder: dataFolder, admin, databaseUrl, newFiles: join(folder, 'new'), oldFiles: join(folder, 'old'),
    async undo() {
      // Once the new database has the name there is no way back, only on.
      if (await isThere(admin, note.before)) return false;
      await drop(admin, note.beside);
      await clear(dataFolder);
      return true;
    },
    close: () => admin.end(),
  };
  return place;
}

async function clear(dataFolder: string): Promise<void> {
  await remove(join(dataFolder, FOLDER));
  await remove(join(dataFolder, NOTE));
}

/** One restore at a time for each database. The lock goes with the connection, also when the program is cut off. */
const gotLock = async (admin: pg.Client, databaseUrl: string): Promise<boolean> => (await admin.query<{ got: boolean }>('SELECT pg_try_advisory_lock($1, hashtext($2)) AS got', [LOCK, databaseOf(databaseUrl)])).rows[0]!.got;

/** Said before the long work begins: a database that somebody uses can't give its name away in the end. */
async function refuseWhileUsed(admin: pg.Client, database: string): Promise<void> {
  const { rows } = await admin.query<{ program: string }>("SELECT DISTINCT application_name AS program FROM pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend' AND pid <> pg_backend_pid()", [database]);
  if (rows.some((r) => r.program === PROGRAM)) throw new BackupProblem('Sales Suite is running with this data. Stop it first, then restore.');
  if (rows.length > 0) throw new BackupProblem(`Another program uses the database${rows[0]!.program ? ` (${rows[0]!.program})` : ''}. Close it first, then restore.`);
}

/** Makes sure that nothing else works on the data, and tidies up what an earlier restore left. */
export async function openPlace(where: Where): Promise<Place> {
  const admin = await openAdmin(where.databaseUrl);
  try {
    if (!(await gotLock(admin, where.databaseUrl))) throw new BackupProblem('Another restore is going on already. Wait until it is done.');
    await settleWith(where, admin);
    const database = databaseOf(where.databaseUrl);
    await refuseWhileUsed(admin, database);
    const mark = randomBytes(4).toString('hex');
    // A name has room for 63 letters.
    const short = database.slice(0, 40);
    return await placeFor(where, admin, { database, beside: `${short}_restoring_${mark}`, before: `${short}_before_${mark}` });
  } catch (error) {
    await admin.end();
    throw error;
  }
}

export async function startJournal({ folder, note, newFiles }: Place): Promise<void> {
  const path = join(folder, NOTE);
  await writeFile(`${path}.part`, JSON.stringify(note), { mode: 0o600 });
  await toDisk(`${path}.part`);
  await rename(`${path}.part`, path);
  await mkdir(newFiles, { recursive: true, mode: 0o700 });
}

/** Makes the new database, empty, with the same rules for letters as the present one, and gives its address. */
export async function beside({ admin, note, databaseUrl }: Place): Promise<string> {
  const { rows: [now] } = await admin.query<{ collate: string; ctype: string; provider: string }>('SELECT datcollate AS collate, datctype AS ctype, datlocprovider AS provider FROM pg_database WHERE datname = $1', [note.database]);
  if (!now) throw new BackupProblem(`There is no database "${note.database}" on the server. Make an empty one with this name first.`);
  const literal = (text: string): string => `'${text.replaceAll("'", "''")}'`;
  const letters = now.provider === 'c' ? ` LC_COLLATE ${literal(now.collate)} LC_CTYPE ${literal(now.ctype)}` : '';
  await admin.query(`CREATE DATABASE ${quoted(note.beside)} TEMPLATE template0 ENCODING 'UTF8'${letters}`);
  return withDatabase(databaseUrl, note.beside);
}

/** Gives the new state the names of the old one, then removes the old one. `after`: for tests, told before each step. */
export async function finish(place: Place, after: (step: string) => void = () => undefined): Promise<void> {
  const { admin, note } = place;
  after('names');
  await admin.query('BEGIN');
  try {
    await admin.query(`ALTER DATABASE ${quoted(note.database)} RENAME TO ${quoted(note.before)}`);
    await admin.query(`ALTER DATABASE ${quoted(note.beside)} RENAME TO ${quoted(note.database)}`);
    await admin.query('COMMIT');
  } catch (error) {
    await admin.query('ROLLBACK');
    throw error;
  }
  await complete(place, after);
}

/** The databases have changed names: the files follow. Every step can be done again from the start. */
async function complete({ admin, note, folder, newFiles, oldFiles }: Place, after: (step: string) => void = () => undefined): Promise<void> {
  await mkdir(oldFiles, { recursive: true, mode: 0o700 });
  for (const item of DATA_ITEMS) {
    const [from, to, old] = [join(newFiles, item), join(folder, item), join(oldFiles, item)];
    // What a backup doesn't bring stays, and what isn't there any more has its place already.
    if (!(await exists(from))) continue;
    after(`old ${item}`);
    if (await exists(to)) {
      await remove(old);
      await rename(to, old);
    }
    after(`new ${item}`);
    await rename(from, to);
  }
  after('drop');
  await drop(admin, note.before);
  after('clear');
  await clear(folder);
}

async function readNote(dataFolder: string): Promise<Note | null> {
  const text = await readFile(join(dataFolder, NOTE), 'utf8').catch(() => null);
  if (text === null) return null;
  const note = JSON.parse(text) as Note;
  // The names go into commands, and anybody who may write in this folder could write this file.
  if (!/_restoring_[0-9a-f]{8}$/.test(note.beside) || !/_before_[0-9a-f]{8}$/.test(note.before)) throw new BackupProblem(`The file "${NOTE}" in the data folder is damaged. Delete it, then start again.`);
  return note;
}

async function settleWith(where: Where, admin: pg.Client): Promise<'finished' | 'undone' | null> {
  const note = await readNote(where.dataFolder);
  if (!note) return null;
  const place = await placeFor(where, admin, note);
  if (await isThere(admin, note.before)) {
    await complete(place);
    return 'finished';
  }
  // Without the old database and without the new one the last step was only the tidying up, or nothing had been made yet.
  await place.undo();
  return 'undone';
}

/** At every start of the server: finishes or undoes a restore that was cut off. Costs nothing when there was none. */
export async function settle(where: Where): Promise<'finished' | 'undone' | null> {
  if (!(await exists(join(where.dataFolder, NOTE)))) return null;
  const admin = await openAdmin(where.databaseUrl);
  try {
    if (!(await gotLock(admin, where.databaseUrl))) throw new BackupProblem('A backup is being restored just now. Start Sales Suite when that is done.');
    return await settleWith(where, admin);
  } finally {
    await admin.end();
  }
}
