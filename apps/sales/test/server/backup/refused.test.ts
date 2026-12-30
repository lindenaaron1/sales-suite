import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkBackup, restoreBackup } from '../../../src/server/backup/restore.js';
import { contentsFor, KEY, rawZip, type RawFile } from './raw-zip.js';

let folder: string;
beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'sales-refused-')); });
afterAll(() => rm(folder, { recursive: true, force: true }));

/** Restores the file where no database answers: whoever says something about the backup itself has touched nothing. */
async function refusal(bytes: Buffer): Promise<string> {
  const file = join(folder, 'some.zip');
  await writeFile(file, bytes);
  const dataFolder = join(folder, 'data-of-now');
  const words = await restoreBackup(file, { databaseUrl: 'postgres://nobody@127.0.0.1:1/none', dataFolder, teamServer: false }).then(() => 'restored', (error: Error) => error.message);
  expect(existsSync(dataFolder)).toBe(false);
  expect(await checkBackup(file).then(() => 'whole', (error: Error) => error.message)).toBe(words);
  return words;
}
const zip = async (files: readonly RawFile[], change = {}): Promise<Buffer> => rawZip([...files, await contentsFor(files, change)]);
const file = (name: string, text = 'made up'): RawFile => ({ name, bytes: Buffer.from(text) });
const A_FILE = 'data/files/0b5b9c5e-0000-4000-8000-000000000001';
const TABLE = { name: 'o_boat', columns: [{ name: 'id', type: 'text', collation: 'C', notNull: true }, { name: 'sold', type: 'boolean', collation: null, notNull: true }], key: ['id'], rows: 2, sum: '1' };
const ROWS = file('tables/o_boat.copy', 'a1\tt\na2\tf\n');

describe('a backup that is refused before anything is touched', () => {
  it('while a right one is whole', async () => {
    const path = join(folder, 'right.zip');
    await writeFile(path, await zip([KEY, file(A_FILE), ROWS], { tables: [TABLE] }));
    expect((await checkBackup(path)).contents.tables).toHaveLength(1);
  });

  it.each([
    ['../outside'], ['data/files/../../outside'], ['/etc/outside'], ['C:/outside'], ['data\\files\\outside'], ['data/files/aux.txt'], ['data/files/name.'], ['data/files/a:b'], ['data/logs/x'], ['data/files/half.part'], ['tables/pg_authid.copy'], ['program.exe'], ['data/files/'],
  ])('holds a file named %s', async (name) => {
    expect(await refusal(await zip([KEY, file(name)]))).toMatch(/^This backup is damaged or was changed/);
    // The same when its list keeps quiet about it.
    expect(await refusal(rawZip([KEY, file(name), await contentsFor([KEY])]))).toMatch(/^This backup is damaged or was changed/);
  });

  it('holds a link, a file twice, or one that nobody listed', async () => {
    const link = { ...file(A_FILE, '/etc/passwd'), mode: 0o120777 };
    expect(await refusal(await zip([KEY, link]))).toMatch(/holds a link/);
    expect(await refusal(rawZip([KEY, KEY, await contentsFor([KEY])]))).toMatch(/two files of one name/);
    const [one, two] = [file('data/files/imports/a/upload', '1'), file('data/files/imports/A/upload', '2')];
    expect(await refusal(await zip([KEY, one, two]))).toMatch(/lists a file twice/);
    expect(await refusal(rawZip([KEY, file(A_FILE), await contentsFor([KEY])]))).toMatch(/not the ones it lists/);
    expect(await refusal(rawZip([KEY, await contentsFor([KEY, file(A_FILE)])]))).toMatch(/not the ones it lists/);
    expect(await refusal(rawZip([await contentsFor([KEY]), KEY, await contentsFor([KEY])]))).toMatch(/two files of one name/);
  });

  it('has another content than it says', async () => {
    const right = file(A_FILE, 'made up 1');
    const changed = rawZip([KEY, file(A_FILE, 'made up 2'), await contentsFor([KEY, right])]);
    expect(await refusal(changed)).toMatch(/is not what was written/);
    const list = await contentsFor([KEY]);
    expect(await refusal(rawZip([KEY, { ...list, crc: 7 }]))).toMatch(/list of contents is not what was written/);
    // Two rows are listed.
    const short = file('tables/o_boat.copy', 'a1\tt\n');
    expect(await refusal(await zip([KEY, short], { tables: [TABLE] }))).toMatch(/doesn't hold the rows it should/);
    const withNull = file('tables/o_boat.copy', 'a1\tt\na\0\tf\n');
    expect(await refusal(await zip([KEY, withNull], { tables: [TABLE] }))).toMatch(/doesn't hold the rows it should/);
    expect(await refusal(rawZip([KEY, { ...file(A_FILE), packed: Buffer.from([255, 255, 255, 255]) }, await contentsFor([KEY, file(A_FILE)])]))).toMatch(/can't be read/);
  });

  it('is cut off, or no backup at all', async () => {
    const whole = await zip([KEY, file(A_FILE, 'x'.repeat(5000))]);
    expect(await refusal(whole.subarray(0, whole.length - 30))).toMatch(/not a backup of Sales Suite, or it is not complete/);
    expect(await refusal(Buffer.from('made up text'))).toMatch(/not a backup of Sales Suite/);
    expect(await refusal(Buffer.alloc(0))).toMatch(/not a backup of Sales Suite/);
    expect(await refusal(rawZip([file('letter.txt')]))).toMatch(/not a backup of Sales Suite/);
    expect(await refusal(rawZip([file('backup.json', '{"name":"other"}')]))).toMatch(/not a backup of Sales Suite/);
    expect(await refusal(rawZip([file('backup.json', 'no list')]))).toMatch(/can't be read/);
  });

  it('is a bomb: files that lie over each other, or more than was said', async () => {
    const zeros = { ...file(A_FILE), bytes: Buffer.alloc(1_000_000) };
    const again = [1, 2, 3].map((n): RawFile => ({ ...zeros, name: `data/files/copy${n}`, sameAs: 1 }));
    const all = [KEY, zeros, ...again];
    expect(await refusal(rawZip([...all, await contentsFor(all)]))).toMatch(/lie over each other/);
    const more = { ...zeros, says: 10 };
    expect(await refusal(rawZip([KEY, more, await contentsFor([KEY, more])]))).toMatch(/can't be read/);
    const encrypted = { ...file(A_FILE), flags: 1 };
    expect(await refusal(await zip([KEY, encrypted]))).toMatch(/packed in a way/);
    expect(await refusal(await zip([KEY, { ...file(A_FILE), method: 12, packed: Buffer.from('x') }]))).toMatch(/packed in a way/);
  });

  it('says that it unpacks to more than there is room for, which is seen before it is read', async () => {
    const many = Array.from({ length: 5000 }, (_, i): RawFile => ({ ...file(`data/files/f${i}`), says: 4_000_000_000 }));
    const path = join(folder, 'large.zip');
    await writeFile(path, await zip([KEY, ...many]));
    await expect(restoreBackup(path, { databaseUrl: 'postgres://nobody@127.0.0.1:1/none', dataFolder: join(folder, 'data-of-now'), teamServer: false })).rejects.toThrow(/too little room: 20000 GB are needed/);
  });

  it('comes from another program, a newer version, or an earlier way of making backups', async () => {
    expect(await refusal(await zip([KEY], { app: 'erisa-suite' }))).toBe('This is a backup of another program, not of Sales Suite.');
    const newer = /^This backup was made with a newer version of Sales Suite \(.+\)\. Install that version or a newer one first\.$/;
    expect(await refusal(await zip([KEY], { version: '99.0.0' }))).toMatch(newer);
    expect(await refusal(await zip([KEY], { format: 3 }))).toMatch(newer);
    expect(await refusal(await zip([KEY], { migrations: [{ name: 'sales/9999_later.sql', checksum: 'x' }] }))).toMatch(newer);
    expect(await refusal(rawZip([file('database/PG_VERSION', '16'), file('backup.json', JSON.stringify({ app: 'sales-suite', format: 1, version: '0.0.0', madeAt: '2026-12-21T18:00:00.000Z', system: 'win32-x64' }))]))).toMatch(/earlier version.*File, Restore/);
  });

  it('describes tables in a way that no backup does', async () => {
    const wrong = async (table: object, files = [KEY, ROWS]): Promise<string> => refusal(await zip(files, { tables: [{ ...TABLE, ...table }] }));
    const column = (change: object): object => ({ columns: [{ ...TABLE.columns[0], ...change }, TABLE.columns[1]] });
    expect(await wrong(column({ type: 'text); DROP TABLE crm_designs; --' }))).toMatch(/of a kind that no object has/);
    expect(await wrong(column({ name: 'id" text' }))).toMatch(/list of contents is not complete/);
    expect(await wrong(column({ collation: 'other' }))).toMatch(/of a kind that no object has/);
    expect(await wrong(column({ type: 'text); DROP TABLE crm_designs; --', collation: null }))).toMatch(/of a kind that no object has/);
    expect(await wrong({ name: 'pg_authid' })).toMatch(/list of contents is not complete/);
    expect(await wrong({ key: ['nothing'] })).toMatch(/described wrongly/);
    expect(await wrong({}, [KEY])).toMatch(/not where they belong/);
    expect(await refusal(await zip([KEY, ROWS]))).toMatch(/a table it doesn't list/);
    expect(await refusal(await zip([KEY, ROWS], { tables: [TABLE, TABLE] }))).toMatch(/lists a table twice/);
    expect(await refusal(await zip([KEY, file('tables/team_sessions.copy', 'x\n')], { tables: [{ ...TABLE, name: 'team_sessions', rows: 1 }] }))).toMatch(/holds sign-ins/);
    expect(await refusal(await zip([], {}))).toMatch(/key of the encrypted fields is missing/);
    expect(await refusal(await zip([KEY], { sequences: [{ name: 'crm_x', start: '1; DROP', min: '0', last: '1', called: true }] }))).toMatch(/list of contents is not complete/);
  });

  it('says it when the file or its drive is not there', async () => {
    await expect(checkBackup(join(folder, 'nothing.zip'))).rejects.toThrow(/is not there/);
    await expect(checkBackup(folder)).rejects.toThrow('This is not a file.');
  });
});
