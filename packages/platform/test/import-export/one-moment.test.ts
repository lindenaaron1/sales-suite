import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { migrate, NO_TEST_POSTGRES } from '../../src/db/index.js';
import { createImportExport, importExportMigrations } from '../../src/import-export/index.js';
import type { FileStore } from '../../src/import-export/files/store.js';
import { csv, imported, kit, undone } from './support.js';
import { person, testPlatform, type TestPlatform } from '../support/platform.js';

// The in-memory database has one connection: nobody works while the files are written.
describe.skipIf(NO_TEST_POSTGRES)('the export of all data', () => {
  let p: TestPlatform;
  beforeAll(async () => {
    p = await testPlatform();
    await migrate(p.db, await importExportMigrations());
  });
  afterAll(() => p.db.close());

  it('shows one moment, though people go on working', async () => {
    let made = '';
    let file = Buffer.alloc(0);
    const files: FileStore = {
      async write(_key, content) {
        for await (const chunk of content as AsyncIterable<Uint8Array>) {
          file = Buffer.concat([file, chunk]);
          // The file of the accounts is over, that of the opportunities still to come.
          if (made !== '' || !file.includes('Lead.csv')) continue;
          made = (await p.records.create(p.ctx(), 'Account', { Name: 'Added meanwhile' })).id;
          await p.records.create(p.ctx(), 'Opportunity', { Name: 'Belongs to it', AccountId: made, CloseDate: '2026-12-31' });
        }
        return { bytes: file.length, sha256: '' };
      },
      async *read() { yield file; },
      remove: async () => undefined,
    };
    const data = createImportExport({ platform: p, files, userFor: async () => person() });
    const { id } = await data.exports.startFull(p.ctx('job'));
    expect((await data.exports.settled(p.ctx('job'), id)).status).toBe('done');
    const texts = Object.fromEntries(Object.entries(unzipSync(file)).map(([name, bytes]) => [name, strFromU8(bytes)]));
    expect(made).not.toBe('');
    expect([texts['Account.csv']!.includes(made), texts['Opportunity.csv']!.includes(made)]).toEqual([false, false]);
  });
});

describe.skipIf(NO_TEST_POSTGRES)('undoing an import', () => {
  it('leaves a record that somebody is just adding a task to', async () => {
    const k = await kit();
    try {
      const { id } = await imported(k, csv('Company,Last Name', 'Kept Co,Tester', 'Other Co,Tester'));
      const { records } = await k.records.query(k.ctx('job'), { object: 'Lead', fields: ['Id'], filters: [{ field: 'Company', operator: 'equals', value: 'Kept Co' }] });
      const undoing = await k.records.transaction(k.ctx(), async (ctx) => {
        await k.records.create(ctx, 'Task', { Subject: 'Call back', WhoId: records[0]!.id });
        const back = undone(k, id);
        await new Promise((done) => { setTimeout(done, 1500); });
        return { back };
      });
      expect((await undoing.back).undo).toEqual({ restored: 0, removed: 1, leftAlone: 1 });
      expect((await k.records.query(k.ctx(), { object: 'Task', fields: ['Subject'] })).records).toHaveLength(1);
    } finally { await k.db.close(); }
  });
});
