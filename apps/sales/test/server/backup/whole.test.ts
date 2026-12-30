import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { checkBackup, restoreBackup } from '../../../src/server/backup/restore.js';
import { setModeFor } from '../../../src/server/backup/in-a-team.js';
import { writeBackup, type Written } from '../../../src/server/backup/write.js';
import { allFiles, allTables, fillWithOddThings, installation, program, rulesOf, type Installation } from './installation.js';

describe.skipIf(NO_TEST_POSTGRES)('a backup of everything', () => {
  let from: Installation, to: Installation, out: string, written: Written;
  beforeAll(async () => {
    [from, to, out] = [await installation(), await installation(), await mkdtemp(join(tmpdir(), 'sales-backup-out-'))];
    await fillWithOddThings(from);
    written = await writeBackup({ db: from.db, dataFolder: from.folder }, join(out, 'one.zip'));
  });
  afterAll(async () => {
    await from?.close();
    await to?.close();
    await rm(out, { recursive: true, force: true });
  });

  it('is one file, without anything beside it', async () => {
    expect(await readdir(out)).toEqual(['one.zip']);
    expect(written.contents.missing).toEqual([]);
    expect(written.contents.leftOut).toEqual([]);
    expect(written.contents.tables.filter((t) => t.rows > 0).length).toBeGreaterThan(15);
  });

  it('gives the same tables, rules and files in another installation, and the program goes on with them', async () => {
    const [tables, rules, files] = [await allTables(from.db), await rulesOf(from.db), await allFiles(from.folder)];
    await restoreBackup(join(out, 'one.zip'), { databaseUrl: to.url, dataFolder: to.folder, teamServer: false });
    expect(await allTables(to.db)).toEqual(tables);
    expect(await allFiles(to.folder)).toEqual(files);
    // The table of a deleted object is there with its rows; its indexes come with the object, when somebody brings it back.
    expect(await rulesOf(to.db)).toEqual(rules.filter((r) => !/^CREATE INDEX \w+_o_raft__c_/.test(r)));
    expect(await readdir(to.folder)).toEqual(['field-key', 'files']);

    const { core, stop } = await program(to);
    const boat = await core.platform.records.create(core.systemContext(), 'Boat__c', {});
    expect((await core.platform.records.get(core.systemContext(), 'Boat__c', boat.id))?.values['Name']).toBe('B-0012');
    const [raft] = await core.platform.designs.bin(core.systemContext(), { kind: 'object' });
    await core.platform.designs.undelete(core.systemContext(), raft!.id);
    await stop();
    const ofRafts = (lines: readonly string[]): readonly string[] => lines.filter((r) => r.includes('o_raft__c'));
    expect(ofRafts(await rulesOf(to.db))).toEqual(ofRafts(rules));
    await to.release();
  });

  it('goes back and forth without a change', async () => {
    // Out of the second installation into the first one, over what is there.
    const tables = await allTables(to.db);
    await writeBackup({ db: to.db, dataFolder: to.folder }, join(out, 'two.zip'));
    await from.release();
    await restoreBackup(join(out, 'two.zip'), { databaseUrl: from.url, dataFolder: from.folder, teamServer: false });
    expect(await allTables(from.db)).toEqual(tables);
    expect(await allFiles(from.folder)).toEqual(await allFiles(to.folder));
  });

  it('leaves out what is not Sales Suite\'s, and says so; a missing file is named and stops nothing', async () => {
    await from.db.query('CREATE TABLE of_somebody_else (id int); CREATE TABLE crm_by_hand (id int); CREATE SEQUENCE other_seq');
    await mkdir(join(from.folder, 'logs'));
    await writeFile(join(from.folder, 'logs', 'server.log'), 'a log');
    await writeFile(join(from.folder, 'files', 'name with spaces.txt'), 'somebody put this here');
    await writeFile(join(from.folder, 'files', 'half.part'), 'being written');
    const [gone] = written.contents.parts.filter((p) => /^data\/files\/[0-9a-f-]{36}$/.test(p.name)).map((p) => p.name.slice('data/'.length));
    await rm(join(from.folder, gone!));
    const { contents } = await writeBackup({ db: from.db, dataFolder: from.folder }, join(out, 'three.zip'));
    expect(contents.missing).toEqual([gone]);
    expect(contents.leftOut).toEqual(['table crm_by_hand', 'table of_somebody_else', 'table other_seq', 'file files/name with spaces.txt']);
    expect(contents.parts.filter((p) => /^data\/.*(log|part)/.test(p.name))).toEqual([]);
    await from.db.query('ALTER TABLE o_lead ADD COLUMN by_hand integer');
    await expect(writeBackup({ db: from.db, dataFolder: from.folder }, join(out, 'four.zip'))).rejects.toThrow('The table o_lead has a column that Sales Suite didn\'t make: "by_hand" (integer).');
    await from.db.query('ALTER TABLE o_lead DROP COLUMN by_hand');
    expect((await readdir(out)).sort()).toEqual(['one.zip', 'three.zip', 'two.zip']);
    expect((await checkBackup(join(out, 'three.zip'))).contents.missing).toEqual([gone]);
  });

  it('gives a team the way in that fits the new place', async () => {
    const modes: unknown[] = [];
    // A database in which the program has never started has no team yet: nothing happens there.
    const never = await installation();
    try {
      await setModeFor(never.db, true);
      expect((await never.db.query<{ there: boolean }>("SELECT to_regclass('team_state') IS NOT NULL AS there")).rows).toEqual([{ there: false }]);
    } finally {
      await never.close();
    }
    for (const [before, server] of [['solo', false], ['office', false], ['server', false], ['solo', true], ['office', true], ['server', true]] as const) {
      await from.db.query('UPDATE team_state SET mode = $1', [before]);
      await setModeFor(from.db, server);
      modes.push((await from.db.query<{ mode: string }>('SELECT mode FROM team_state')).rows[0]!.mode);
    }
    expect(modes).toEqual(['solo', 'office', 'office', 'server', 'server', 'server']);
  });
});
