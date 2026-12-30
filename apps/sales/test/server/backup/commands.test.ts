import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { isBackupCommand, runBackupCommand } from '../../../src/server/backup/commands.js';
import { settingsFrom, type ServerSettings } from '../../../src/server/settings.js';
import { allTables, installation, program, type Installation } from './installation.js';
import { contentsFor, KEY, rawZip, type RawFile } from './raw-zip.js';

let out: string;
beforeAll(async () => { out = await mkdtemp(join(tmpdir(), 'sales commands ü ')); });
afterAll(() => rm(out, { recursive: true, force: true }));

async function run(settings: () => ServerSettings, command: 'backup' | 'check' | 'restore', ...words: string[]): Promise<{ readonly code: number; readonly said: string; readonly wrong: string }> {
  const [said, wrong]: [string[], string[]] = [[], []];
  const code = await runBackupCommand(command, words, { settings, say: (l) => said.push(l), complain: (l) => wrong.push(l) });
  return { code, said: said.join('\n'), wrong: wrong.join('\n') };
}
const none = (): ServerSettings => settingsFrom({});

describe('the words of a command', () => {
  it('are explained when they are wrong', async () => {
    expect([isBackupCommand('backup'), isBackupCommand('reset-admin'), isBackupCommand(undefined)]).toEqual([true, false, false]);
    for (const words of [[], ['a.zip', 'b.zip'], ['a.zip', '--force']]) expect(await run(none, 'backup', ...words)).toMatchObject({ code: 2, wrong: expect.stringContaining('restore <file.zip>') });
    expect((await run(none, 'restore', 'a.zip', '--replace')).code).toBe(2);
    // The admin who may sign in first after a restore is named once, with a name, and only for a restore.
    for (const words of [['a.zip', '--admin='], ['a.zip', '--admin=dana', '--admin=kim'], ['a.zip', '--admin', 'dana'], ['--admin=dana']]) expect((await run(none, 'restore', ...words)).code, words.join(' ')).toBe(2);
    for (const command of ['backup', 'check'] as const) expect((await run(none, command, 'a.zip', '--admin=dana')).code, command).toBe(2);
    expect(await run(none, 'restore', 'a.zip', '--admin=dana')).toMatchObject({ code: 1, wrong: expect.stringContaining('These settings are missing or not usable: DATABASE_URL.') });
  });

  it('need no database for a check, and say what is missing for the rest', async () => {
    const file = join(out, 'small.zip');
    await writeFile(file, rawZip([KEY, await contentsFor([KEY], { team: { id: 'x', name: 'Made-up Team', mode: 'office' }, missing: ['files/a'], leftOut: ['table other'] })]));
    const { code, said } = await run(none, 'check', file);
    expect(code).toBe(0);
    expect(said).toMatch(/^This backup is whole \(.+\)\.\nMade 2026-12-21 18:00 UTC with version .+, team "Made-up Team": 0 records and 0 files\.\n1 files .+ not in it\.\nNot taken along.+: table other\.$/);
    expect(await run(none, 'backup', join(out, 'x.zip'))).toMatchObject({ code: 1, wrong: 'These settings are missing or not usable: DATABASE_URL.' });
    expect(await run(none, 'check', join(out, 'nothing.zip'))).toMatchObject({ code: 1, said: '', wrong: expect.stringMatching(/is not there/) });
  });
});

describe('the check of a team\'s backup', () => {
  /** A table as a backup holds it: one row in a line, a tab between the values, `\N` for nothing. */
  const table = (name: string, columns: readonly string[], rows: readonly (readonly (string | null)[])[]): { readonly part: RawFile; readonly listed: object } => ({
    part: { name: `tables/${name}.copy`, bytes: Buffer.from(rows.map((row) => `${row.map((value) => value ?? '\\N').join('\t')}\n`).join('')) },
    listed: { name, columns: columns.map((column) => ({ name: column, type: 'text', collation: null, notNull: false })), key: [], rows: rows.length, sum: '0' },
  });
  const ROLES = table('team_roles', ['id', 'label', 'admin'], [['admin', 'Admin', 't'], ['rep', 'Rep', 'f'], ['owner', 'Owner\\twith a tab', 't']]);
  const people = (rows: readonly (readonly (string | null)[])[]) => table('team_people', ['user_id', 'login_name', 'role_id', 'state', 'password_hash', 'otp_secret'], rows);
  const SEVERAL = people([
    ['u1', 'mia', 'admin', 'active', 'scrambled', 'sealed'], ['u2', 'robin', 'rep', 'active', 'scrambled', 'sealed'], ['u3', 'dana', 'owner', 'active', 'scrambled', 'sealed'],
    // An admin who is switched off, one who has not joined, and one without an authenticator can't sign in.
    ['u4', 'zoe', 'admin', 'off', 'scrambled', 'sealed'], ['u5', 'kim', 'admin', 'invited', null, null], ['u6', 'lee', 'admin', 'active', 'scrambled', null],
  ]);
  const said = async (name: string, mode: string | null, tables: readonly { readonly part: RawFile; readonly listed: object }[]): Promise<string[]> => {
    const file = join(out, name);
    const parts = [KEY, ...tables.map((t) => t.part)];
    await writeFile(file, rawZip([...parts, await contentsFor(parts, { team: mode === null ? null : { id: 'x', name: 'Made-up Team', mode }, tables: tables.map((t) => t.listed) })]));
    const answer = await run(none, 'check', file);
    expect([answer.code, answer.wrong]).toEqual([0, '']);
    return answer.said.split('\n');
  };

  it('ends with one line that names the admins who can sign in, sorted, for whoever restores it on a server', async () => {
    for (const mode of ['server', 'office']) expect((await said(`${mode}.zip`, mode, [ROLES, SEVERAL])).at(-1), mode).toBe('Admins who can sign in: dana, mia');
    expect((await said('one.zip', 'server', [ROLES, people([['u1', 'mia', 'admin', 'active', 'scrambled', 'sealed'], ['u2', 'robin', 'rep', 'active', 'scrambled', 'sealed']])])).at(-1)).toBe('Admins who can sign in: mia');
  });

  it('has no such line for a team without an admin who can sign in, and none for the data of one person', async () => {
    const none = [await said('nobody.zip', 'server', [ROLES, people([['u5', 'kim', 'admin', 'invited', null, null], ['u2', 'robin', 'rep', 'active', 'scrambled', 'sealed']])]), await said('empty.zip', 'office', [ROLES, people([])]),
      await said('alone.zip', 'solo', [ROLES, SEVERAL]), await said('no-team.zip', null, [])];
    for (const lines of none) expect(lines.join('\n')).not.toMatch(/Admins|sign in/);
  });
});

describe.skipIf(NO_TEST_POSTGRES)('the commands on an installation', () => {
  let from: Installation, to: Installation;
  const of = ({ url, folder }: Installation) => (): ServerSettings => settingsFrom({ DATABASE_URL: url, DATA_FOLDER: folder });
  beforeAll(async () => {
    [from, to] = [await installation(), await installation()];
    const { core, stop } = await program(from);
    await core.platform.records.create(core.systemContext(), 'Account', { Name: 'Made up' });
    await stop();
  });
  afterAll(async () => {
    await from?.close();
    await to?.close();
  });

  it('back up, refuse to write over a file, and restore into an installation that never ran', async () => {
    const file = join(out, 'whole.zip');
    const made = await run(of(from), 'backup', file);
    expect(made).toMatchObject({ code: 0, wrong: '' });
    expect(made.said).toMatch(/The backup is ready: .+whole\.zip .*\n[\s\S]*Keep this file where only you can get at it/);
    expect(await run(of(from), 'backup', file)).toMatchObject({ code: 1, wrong: expect.stringMatching(/is there already/) });
    expect(await run(of(from), 'backup', file, '--replace')).toMatchObject({ code: 0 });
    const restored = await run(of(to), 'restore', file);
    expect(restored).toMatchObject({ code: 0, wrong: '', said: expect.stringMatching(/The backup is restored\.[\s\S]*Start Sales Suite now\.$/) });
    // The data of one person: nothing is said about anybody's sign-in.
    expect(restored.said).not.toMatch(/sign in|password/);
    expect(await allTables(to.db)).toEqual(await allTables(from.db));
    await to.release();
  });

  it('say why in a sentence and leave nothing behind', async () => {
    const before = await readdir(out);
    expect((await run(of(from), 'backup', join(out, 'no such folder', 'x.zip'))).wrong).toMatch(/folder or the file is not there/);
    expect((await run(of(from), 'backup', join(from.folder, 'x.zip'))).wrong).toMatch(/inside the folder that the backup is made of/);
    expect((await run(of({ ...from, folder: out }), 'backup', join(tmpdir(), 'never.zip'))).wrong).toMatch(/"field-key" is not in the data folder/);
    expect((await run(() => ({ ...of(from)(), databaseUrl: 'postgres://nobody@127.0.0.1:1/none' }), 'restore', join(out, 'whole.zip'))).wrong).toMatch(/database can't be reached.*Your data is as it was before\.$/);
    expect(await readdir(out)).toEqual(before);
    expect((await readdir(from.folder)).sort()).toEqual(['field-key']);
  });

  it('refuse a user of the database who may not make databases', async () => {
    const user = `made_up_${process.pid}`;
    await from.db.query(`CREATE ROLE ${user} LOGIN PASSWORD 'made-up'`);
    try {
      const url = new URL(to.url);
      [url.username, url.password] = [user, 'made-up'];
      const { code, wrong } = await run(() => ({ ...of(to)(), databaseUrl: url.href }), 'restore', join(out, 'whole.zip'));
      expect([code, wrong]).toEqual([1, 'The user of the database may not make a database. Give it that right (ALTER USER … CREATEDB), then try again. Your data is as it was before.']);
    } finally {
      await from.db.query(`DROP ROLE ${user}`);
    }
  });
});
