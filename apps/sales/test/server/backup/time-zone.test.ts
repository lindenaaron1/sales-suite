import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES, quoted } from '@sales-suite/platform/db';
import { restoreBackup } from '../../../src/server/backup/restore.js';
import { writeBackup } from '../../../src/server/backup/write.js';
import { allTables, installation, onServer, program, type Installation } from './installation.js';

// The installed program gives its database the time zone of the computer.
describe.skipIf(NO_TEST_POSTGRES)('a database with a time zone of its own', () => {
  const user = `sales_zone_${randomBytes(6).toString('hex')}`;
  let one: Installation, out: string;
  beforeAll(async () => {
    [one, out] = [await installation(), await mkdtemp(join(tmpdir(), 'sales-backup-out-'))];
    await onServer(`CREATE ROLE ${user} LOGIN SUPERUSER PASSWORD 'made-up'; ALTER ROLE ${user} SET timezone = 'America/Chicago'`);
  }, 120_000);
  afterAll(async () => {
    try {
      await one?.close();
    } finally {
      // The restored database belongs to this user, and so does one that a failed restore left. Each goes before the user can.
      const { rows } = await onServer(`SELECT datname::text AS name FROM pg_database WHERE pg_get_userbyid(datdba) = '${user}'`);
      for (const { name } of rows as { name: string }[]) await onServer(`DROP DATABASE ${quoted(name)} WITH (FORCE)`);
      await onServer(`DROP ROLE IF EXISTS ${user}`);
      if (out) await rm(out, { recursive: true, force: true });
    }
  });

  it('takes a backup back', async () => {
    const { stop } = await program(one);
    await stop();
    const file = join(out, 'one.zip');
    await writeBackup({ db: one.db, dataFolder: one.folder }, file);
    const tables = await allTables(one.db);
    await one.release();
    const url = new URL(one.url);
    [url.username, url.password] = [user, 'made-up'];
    await restoreBackup(file, { databaseUrl: url.href, dataFolder: one.folder, teamServer: false });
    expect(await allTables(one.db)).toEqual(tables);
  }, 300_000);
});
