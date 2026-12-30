import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { beside, finish, openPlace, settle, startJournal, type Place } from '../../../src/server/backup/changeover.js';
import { restoreBackup } from '../../../src/server/backup/restore.js';
import { writeBackup } from '../../../src/server/backup/write.js';
import { allFiles, allTables, installation, onServer, open, program, type Installation } from './installation.js';

const databases = async (): Promise<string[]> => (await onServer("SELECT datname FROM pg_database WHERE datname ~ '_(restoring|before)_'")).rows.map((r: { datname: string }) => r.datname);

describe.skipIf(NO_TEST_POSTGRES)('changing over to the restored state', () => {
  let at: Installation;
  beforeEach(async () => {
    at = await installation();
    await writeFile(join(at.folder, 'field-key'), 'old key');
    await at.db.query("CREATE TABLE crm_mark AS SELECT 'old' AS state");
    await at.release();
  });
  afterEach(async () => {
    await at.close();
    expect((await databases()).filter((name) => name.startsWith(new URL(at.url).pathname.slice(1, 30)))).toEqual([]);
  });

  /** A new state beside the old one, as a restore makes it. */
  async function prepared(): Promise<Place> {
    const place = await openPlace({ databaseUrl: at.url, dataFolder: at.folder });
    await startJournal(place);
    const db = open(await beside(place));
    await db.query("CREATE TABLE crm_mark AS SELECT 'new' AS state");
    await db.close();
    await writeFile(join(place.newFiles, 'field-key'), 'new key');
    return place;
  }
  /** What the program would find, which must belong together. */
  const state = async (): Promise<readonly unknown[]> => {
    const db = open(at.url);
    try {
      return [(await db.query<{ state: string }>('SELECT state FROM crm_mark')).rows[0]!.state, await readFile(join(at.folder, 'field-key'), 'utf8'), (await readdir(at.folder)).sort()];
    } finally {
      await db.close();
    }
  };

  it('gives the whole new state, and nothing is left of the old one', async () => {
    const place = await prepared();
    await finish(place);
    await place.close();
    expect(await state()).toEqual(['new', 'new key', ['field-key']]);
  });

  it.each([['names', 'old'], ['old field-key', 'new'], ['new field-key', 'new'], ['drop', 'new'], ['clear', 'new']])('cut off before "%s", the next start finds one whole state: the %s one', async (step, which) => {
    const place = await prepared();
    await expect(finish(place, (now) => { if (now === step) throw new Error('power cut'); })).rejects.toThrow('power cut');
    await place.close();
    expect(existsSync(join(at.folder, 'restoring.json'))).toBe(true);
    expect(await settle({ databaseUrl: at.url, dataFolder: at.folder })).toBe(step === 'names' || step === 'clear' ? 'undone' : 'finished');
    expect(await state()).toEqual([which, `${which} key`, ['field-key']]);
    expect(await settle({ databaseUrl: at.url, dataFolder: at.folder })).toBeNull();
  });

  it('leaves everything as it was while another program uses the database, and a start waits for the end of a restore', async () => {
    const place = await prepared();
    await expect(settle({ databaseUrl: at.url, dataFolder: at.folder })).rejects.toThrow(/being restored just now/);
    await expect(openPlace({ databaseUrl: at.url, dataFolder: at.folder })).rejects.toThrow(/Another restore is going on/);
    const other = open(at.url);
    await other.query('SELECT 1');
    await expect(finish(place)).rejects.toMatchObject({ code: '55006' });
    expect(await place.undo()).toBe(true);
    await place.close();
    // The other program is still at work: a connection that waited ten seconds without a question would have been closed.
    await other.query('SELECT 1');
    await expect(openPlace({ databaseUrl: at.url, dataFolder: at.folder })).rejects.toThrow('Sales Suite is running with this data. Stop it first, then restore.');
    await other.close();
    expect(await state()).toEqual(['old', 'old key', ['field-key']]);
  });

  it('takes no names of databases from a note that somebody changed', async () => {
    await writeFile(join(at.folder, 'restoring.json'), JSON.stringify({ database: 'x', beside: 'postgres', before: 'template1' }));
    await expect(settle({ databaseUrl: at.url, dataFolder: at.folder })).rejects.toThrow(/"restoring.json" in the data folder is damaged/);
  });
});

describe.skipIf(NO_TEST_POSTGRES)('a restore that does not work', () => {
  let from: Installation, out: string, file: string;
  beforeAll(async () => {
    [from, out] = [await installation(), await mkdtemp(join(tmpdir(), 'sales-backup-out-'))];
    await (await program(from)).stop();
    file = join(out, 'one.zip');
    await writeBackup({ db: from.db, dataFolder: from.folder }, file);
  });
  afterAll(async () => {
    await from?.close();
    await rm(out, { recursive: true, force: true });
  });

  it('leaves the data as it was: while the program runs, and with a wrong sum of a table', async () => {
    const { core, stop } = await program(from);
    await core.platform.records.create(core.systemContext(), 'Account', { Name: 'After the backup' });
    const into = { databaseUrl: from.url, dataFolder: from.folder, teamServer: false };
    await expect(restoreBackup(file, into)).rejects.toThrow(/is running with this data/);
    await stop();
    const [tables, files] = [await allTables(from.db), await allFiles(from.folder)];
    await from.release();

    const { BackupFile } = await import('../../../src/server/backup/zip-read.js');
    const right = BackupFile.open.bind(BackupFile);
    BackupFile.open = async (...given) => {
      const opened = await right(...given);
      const first = opened.contents.tables.find((t) => t.rows > 0);
      return Object.assign(opened, { contents: { ...opened.contents, tables: opened.contents.tables.map((t) => (t === first ? { ...t, sum: '1' } : t)) } });
    };
    try {
      await expect(restoreBackup(file, into)).rejects.toThrow(/is not the same after the restore as in the backup/);
    } finally {
      BackupFile.open = right;
    }
    expect(await allTables(from.db)).toEqual(tables);
    expect(await allFiles(from.folder)).toEqual(files);
    expect((await readdir(from.folder)).sort()).toEqual(['field-key']);
    expect(await databases()).toEqual([]);
  });
});
