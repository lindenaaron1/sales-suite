import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { runBackupCommand } from '../../../src/server/backup/commands.js';
import { restoreBackup } from '../../../src/server/backup/restore.js';
import { settingsFrom } from '../../../src/server/settings.js';
import { writeBackup } from '../../../src/server/backup/write.js';
import { allTables, installation, program, type Installation } from './installation.js';

describe.skipIf(NO_TEST_POSTGRES)('the backup of a team', () => {
  let from: Installation, to: Installation, out: string;
  beforeAll(async () => {
    [from, to, out] = [await installation(), await installation(), await mkdtemp(join(tmpdir(), 'sales-backup-out-'))];
    await (await program(from)).stop();
    // Rows as the sign-in writes them: three people below each other, and one of everything that lets somebody in or counts their tries.
    await from.db.query(`UPDATE team_state SET mode = 'server', team = 'Müller & Söhne', team_id = 'made-up-id';
      INSERT INTO team_people (user_id, login_name, role_id, state, password_hash, added_at) VALUES ('u3', 'rep', 'rep', 'active', 'scrambled-3', now()), ('u2', 'manager', 'manager', 'active', 'scrambled-2', now()), ('u1', 'admin', 'admin', 'active', 'scrambled-1', now());
      UPDATE team_people SET otp_secret = 'sealed-secret-of-' || user_id WHERE user_id IN ('u1', 'u3');
      UPDATE team_people SET manager_id = 'u2' WHERE user_id = 'u3'; UPDATE team_people SET manager_id = 'u1' WHERE user_id = 'u2';
      INSERT INTO team_sessions (hash, id, user_id, step, device, address, started, last_seen, last_click, ends) VALUES ('hash-of-session-canary', 'id-of-session-canary', 'u1', 'in', 'A browser', '127.0.0.1', now(), now(), now(), now() + interval '7 days');
      INSERT INTO team_invitations (hash, user_id, what, made_at, expires) VALUES ('hash-of-invitation-canary', 'u3', 'join', now(), now() + interval '3 days');
      INSERT INTO team_ai_keys (hash, id, user_id, label, made_at) VALUES ('hash-of-key-canary', 'id-of-key-canary', 'u1', 'A program', now());
      INSERT INTO team_tries (key, count, last_at) VALUES ('hash-of-tries-canary', 3, now());
      INSERT INTO team_log (at, who, what, text) VALUES (now(), 'u1', 'sign-in', 'Somebody signed in.')`);
  });
  afterAll(async () => {
    await from?.close();
    await to?.close();
    await rm(out, { recursive: true, force: true });
  });

  it('holds the people and their scrambled passwords, but nothing that lets somebody in without one', async () => {
    const file = join(out, 'team.zip');
    const { contents } = await writeBackup({ db: from.db, dataFolder: from.folder }, file);
    expect(contents.team).toEqual({ id: 'made-up-id', name: 'Müller & Söhne', mode: 'server' });
    expect(contents.tables.filter((t) => t.withoutRows).map((t) => t.name)).toEqual(['team_ai_keys', 'team_invitations', 'team_sessions', 'team_tries']);
    expect(contents.parts.filter((p) => /team_(sessions|invitations|ai_keys|tries)/.test(p.name))).toEqual([]);
    // The people, their scrambled passwords and the history are in it.
    expect(contents.tables.filter((t) => ['team_people', 'team_log', 'team_state'].includes(t.name)).map((t) => [t.name, t.rows])).toEqual([['team_log', 1], ['team_people', 3], ['team_state', 1]]);

    const tables = await allTables(from.db);
    // A name that is no admin's who can sign in: nothing is restored.
    const before = await allTables(to.db);
    await to.release();
    await expect(restoreBackup(file, { databaseUrl: to.url, dataFolder: to.folder, teamServer: true, admin: 'rep' })).rejects.toThrow(/Nobody with the sign-in name "rep" is an admin of this backup who can sign in\. Its admins: admin\./);
    expect(await allTables(to.db)).toEqual(before);
    await to.release();
    const { closed } = await restoreBackup(file, { databaseUrl: to.url, dataFolder: to.folder, teamServer: true });
    // The people are as they were on the day of the backup. So the sign-in is closed to everybody but an admin until one has looked at them.
    expect(closed).toEqual({ mode: 'server', admins: ['admin'], named: null });
    const restored = await allTables(to.db);
    expect((await to.db.query("SELECT value->>'madeAt' AS made, value->>'admin' AS admin FROM team_settings WHERE key = 'restored'")).rows).toEqual([{ made: contents.madeAt, admin: null }]);
    expect((await to.db.query('SELECT what, who, text FROM team_log ORDER BY id DESC LIMIT 1')).rows).toEqual([{ what: 'restored', who: null, text: expect.stringMatching(/^The backup of \d{4}-\d\d-\d\d \d\d:\d\d UTC was restored\./) }]);
    expect((await to.db.query("SELECT user_id FROM crm_notices WHERE title = 'A backup was restored'")).rows).toEqual([{ user_id: 'u1' }]);
    // These three lines are all that the restore adds to what the backup held.
    for (const name of ['team_settings', 'team_log', 'crm_notices']) {
      expect(restored[name]!.rows, name).toBe(tables[name]!.rows + 1);
      delete restored[name];
      delete tables[name];
    }
    for (const name of ['team_ai_keys', 'team_invitations', 'team_sessions', 'team_tries']) {
      expect(tables[name]!.rows, name).toBe(1);
      expect(restored[name]).toMatchObject({ rows: 0, columns: tables[name]!.columns });
      delete restored[name];
      delete tables[name];
    }
    expect(restored).toEqual(tables);
    await to.release();
    // Away from its server the team signs in as one of an office, and never without a sign-in.
    expect((await restoreBackup(file, { databaseUrl: to.url, dataFolder: to.folder, teamServer: false })).closed).toEqual({ mode: 'office', admins: ['admin'], named: null });
    expect((await to.db.query('SELECT mode, team FROM team_state')).rows).toEqual([{ mode: 'office', team: 'Müller & Söhne' }]);
    await to.release();

    // The command says what the restore did to everybody's sign-in, and who goes first.
    const command = async (env: Record<string, string>, ...words: string[]): Promise<string> => {
      const said: string[] = [];
      expect(await runBackupCommand('restore', [file, ...words], { settings: () => settingsFrom({ DATABASE_URL: to.url, DATA_FOLDER: to.folder, ...env }), say: (line) => said.push(line), complain: (line) => said.push(line) }), said.join('\n')).toBe(0);
      await to.release();
      return said.join('\n');
    };
    const THEN = /Everybody has the password, the authenticator and the role they had when the backup was made \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\), and whoever was switched off since is on again\. Sessions, invitations and AI keys are gone and have to be made anew\.\n/;
    const inOffice = await command({});
    expect(inOffice).toMatch(THEN);
    expect(inOffice).toContain('\nNobody else can sign in until an admin has signed in on this computer, in Sales Suite itself, and looked at the list of people that the program shows then.\nStart Sales Suite now.');
    const onServer = await command({ TEAM_SERVER: '1', PUBLIC_ADDRESS: 'https://crm.example.com' }, '--admin=Admin');
    expect(onServer).toMatch(THEN);
    expect(onServer).toContain('\nNobody else can sign in until admin has signed in and looked at the list of people that the program shows then.\nStart Sales Suite now.');
    expect((await to.db.query("SELECT value->>'admin' AS admin FROM team_settings WHERE key = 'restored'")).rows).toEqual([{ admin: 'u1' }]);
    expect((await readFile(file)).includes('canary')).toBe(false);
  }, 300_000);

  it('with more than one admin who can sign in is restored on a server only when one of them is named', async () => {
    // A second admin, and three more who can't sign in: one is switched off, one has not joined, one has no authenticator.
    await from.db.query(`INSERT INTO team_people (user_id, login_name, role_id, state, password_hash, otp_secret, added_at) VALUES ('u4', 'second', 'admin', 'active', 'scrambled-4', 'sealed-4', now()),
      ('u5', 'gone', 'admin', 'off', 'scrambled-5', 'sealed-5', now()), ('u6', 'new', 'admin', 'invited', NULL, NULL, now()), ('u7', 'half', 'admin', 'active', 'scrambled-7', NULL, now())`);
    const file = join(out, 'two-admins.zip');
    await writeBackup({ db: from.db, dataFolder: from.folder }, file);
    const run = async (command: 'check' | 'restore', env: Record<string, string>, ...words: string[]): Promise<{ readonly code: number; readonly said: string[]; readonly wrong: string[] }> => {
      const [said, wrong]: [string[], string[]] = [[], []];
      const code = await runBackupCommand(command, [file, ...words], { settings: () => settingsFrom({ DATABASE_URL: to.url, DATA_FOLDER: to.folder, ...env }), say: (line) => said.push(line), complain: (line) => wrong.push(line) });
      await to.release();
      return { code, said, wrong };
    };
    const SERVER = { TEAM_SERVER: '1', PUBLIC_ADDRESS: 'https://crm.example.com' };
    expect((await run('check', {})).said.at(-1)).toBe('Admins who can sign in: admin, second');

    // Without a name nothing is made and nothing is changed: whoever was switched off since the backup must not be the first to sign in.
    const before = await allTables(to.db);
    await to.release();
    const stopped = await run('restore', SERVER);
    expect([stopped.code, stopped.wrong]).toEqual([1, ['This backup has more than one admin who can sign in: admin, second. One of them must be named, because whoever was switched off since the backup was made is on again in it, and only the named admin signs in before the list of people was looked at. Type the command again with --admin=admin or --admin=second behind the file. Your data is as it was before.']]);
    expect(stopped.said).toEqual(['Checking the backup...']);
    expect(await allTables(to.db)).toEqual(before);
    await to.release();
    // Somebody who can't sign in is no admin to name.
    const wrong = await run('restore', SERVER, '--admin=gone');
    expect([wrong.code, wrong.wrong, wrong.said]).toEqual([1, ['Nobody with the sign-in name "gone" is an admin of this backup who can sign in. Its admins: admin, second. Your data is as it was before.'], ['Checking the backup...']]);

    const named = await run('restore', SERVER, '--admin=second');
    expect([named.code, named.wrong]).toEqual([0, []]);
    expect(named.said.join('\n')).toContain('\nNobody else can sign in until second has signed in and looked at the list of people that the program shows then.\nStart Sales Suite now.');
    expect((await to.db.query("SELECT value->>'admin' AS admin FROM team_settings WHERE key = 'restored'")).rows).toEqual([{ admin: 'u4' }]);
    await to.release();
    // In an office only the main computer itself lets an admin in, so nobody has to be named there.
    const inOffice = await run('restore', {});
    expect([inOffice.code, inOffice.wrong]).toEqual([0, []]);
    expect(inOffice.said.join('\n')).toContain('\nNobody else can sign in until an admin has signed in on this computer, in Sales Suite itself, and looked at the list of people that the program shows then.\nStart Sales Suite now.');
  }, 300_000);
});
