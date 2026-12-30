import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NO_TEST_POSTGRES } from '@sales-suite/platform/db';
import { restoreBackup } from '../../../src/server/backup/restore.js';
import { writeBackup } from '../../../src/server/backup/write.js';
import { allFiles, installation, program, type Installation } from './installation.js';

describe.skipIf(NO_TEST_POSTGRES)('a backup while people work', () => {
  let from: Installation, to: Installation, out: string;
  beforeAll(async () => { [from, to, out] = [await installation(), await installation(), await mkdtemp(join(tmpdir(), 'sales-backup-out-'))]; });
  afterAll(async () => {
    await from?.close();
    await to?.close();
    await rm(out, { recursive: true, force: true });
  });

  it('holds one moment: what was saved together is together, every record has its file, and nobody was refused', async () => {
    const one = await program(from);
    const { records } = one.core.platform;
    const ctx = one.core.systemContext();
    const [a, b] = await Promise.all(['A', 'B'].map((Name) => records.create(ctx, 'Account', { Name, AnnualRevenue: 1000 })));
    const refused: string[] = [];
    let isOver = false;
    const again = async (work: (n: number) => Promise<unknown>): Promise<number> => {
      let n = 0;
      for (; !isOver; n++) await work(n).catch((error: Error) => refused.push(error.message));
      return n;
    };
    const work = Promise.all([
      // Money goes from one to the other: at every moment both have 2000 together.
      again((n) => one.core.db.transaction(async (tx) => {
        await tx.query('UPDATE o_account SET annualrevenue = annualrevenue - $2 WHERE id = $1', [a!.id, n % 7]);
        await tx.query('UPDATE o_account SET annualrevenue = annualrevenue + $2 WHERE id = $1', [b!.id, n % 7]);
      })),
      again((n) => one.upload('/files', `file ${n}.txt`, Buffer.from(`content ${n}`), { recordId: a!.id })),
      again((n) => one.good('POST', '/builder/fields/Account', { name: `Extra_${n}__c`, label: `Extra ${n}`, body: { label: `Extra ${n}`, type: 'Checkbox', defaultValue: 'true' } })),
    ]);
    for (let i = 1; i <= 3; i++) {
      const { contents } = await writeBackup({ db: from.db, dataFolder: from.folder }, join(out, `${i}.zip`));
      expect(contents.missing).toEqual([]);
    }
    isOver = true;
    const [moves, files, fields] = await work;
    expect(refused).toEqual([]);
    expect(Math.min(moves, files, fields)).toBeGreaterThan(3);
    await one.stop();

    await restoreBackup(join(out, '2.zip'), { databaseUrl: to.url, dataFolder: to.folder, teamServer: false });
    const { rows: [sum] } = await to.db.query<{ sum: number }>('SELECT sum(annualrevenue) AS sum FROM o_account WHERE id = ANY($1::text[])', [[a!.id, b!.id]]);
    expect(sum!.sum).toBe(2000);
    const { rows: keys } = await to.db.query<{ key: string }>('SELECT storagekey AS key FROM o_contentversion');
    const there = await allFiles(to.folder);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((k) => !there[k.key])).toEqual([]);
  });
});
