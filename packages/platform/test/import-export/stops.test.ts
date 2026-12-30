import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserContext } from '../../src/contracts.js';
import type { ImportExport, ImportExportOptions } from '../../src/import-export/index.js';
import { person } from '../support/platform.js';
import type { ImportPlan } from '../../src/api.js';
import { byRef, kit, plan, testLeads, type Kit } from './support.js';

/**
 * Work that goes on in somebody's name stops when the person is switched off or loses the right while it runs, not only
 * when it is taken up after a restart.
 */
let k: Kit;
beforeAll(async () => { k = await kit({ batchSize: 5 }); });
afterAll(async () => { await k.db.close(); });
beforeEach(async () => {
  await k.db.query('DELETE FROM crm_imports');
  await k.db.query('DELETE FROM crm_exports');
  await k.db.query('DELETE FROM o_lead');
  k.log.length = 0;
});

const leadCount = (): Promise<number> => k.records.count(k.ctx(), { object: 'Lead', fields: [] });

/** A server for which the person is there for the first `times` questions and gone after that. */
function goneAfter(times: number, more: Partial<ImportExportOptions> = {}): ImportExport {
  let asked = 0;
  return k.server({ userFor: async (id): Promise<UserContext | null> => (++asked > times ? null : person(id)), ...more });
}

/** The same with a person who stays and loses the right. */
function refusedAfter(times: number, work: 'import' | 'export'): ImportExport {
  let asked = 0;
  return k.server({ stillMay: (_user, what) => what !== work || ++asked <= times });
}

async function planned(server: ImportExport, rows: number, more: Partial<ImportPlan> = {}): Promise<string> {
  const uploaded = await server.imports.upload(k.ctx(), { fileName: 'made up.csv', content: testLeads(rows), object: 'Lead' });
  await server.imports.plan(k.ctx(), uploaded.id, plan(Object.fromEntries(uploaded.columns.map((c) => [c.name, c.suggested])), more));
  return uploaded.id;
}

/** Previewed and imported by the server that everybody may use. */
async function importedAll(rows: number): Promise<string> {
  const id = await planned(k.data, rows);
  await k.data.imports.preview(k.ctx(), id);
  await k.data.imports.finished(id);
  await k.data.imports.run(k.ctx(), id);
  await k.data.imports.finished(id);
  return id;
}

describe('an import whose person goes while it runs', () => {
  it('stops before the next batch, keeps what is saved, and the owner can go on with it', async () => {
    const id = await planned(k.data, 12);
    await k.data.imports.preview(k.ctx(), id);
    await k.data.imports.finished(id);
    // There for the first batch, gone before the second.
    const server = goneAfter(1);
    await server.imports.run(k.ctx(), id);
    await server.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({
      status: 'failed', message: 'This stopped because the person who started it has no User record any more. The rows done so far are saved. The owner can start it again, and it goes on where it stopped.',
    });
    expect(await leadCount()).toBe(5);
    await k.data.imports.run(k.ctx(), id);
    await k.data.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'done', counts: { create: 12 } });
    expect(await leadCount()).toBe(12);
  });

  it('stops the same way when the person stays and may no longer import', async () => {
    const id = await planned(k.data, 12);
    await k.data.imports.preview(k.ctx(), id);
    await k.data.imports.finished(id);
    const server = refusedAfter(1, 'import');
    await server.imports.run(k.ctx(), id);
    await server.imports.finished(id);
    const view = await k.data.imports.get(k.ctx(), id);
    expect([view.status, await leadCount()]).toEqual(['failed', 5]);
    expect(view.message).toContain('the person who started it may no longer import');
  });

  it('changes nothing when the person goes while the records are still being copied for the undo', async () => {
    await importedAll(12);
    const id = await planned(k.data, 12, byRef);
    await k.data.imports.preview(k.ctx(), id);
    await k.data.imports.finished(id);
    const server = goneAfter(0);
    await server.imports.run(k.ctx(), id);
    await server.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'failed', message: 'This stopped because the person who started it has no User record any more. Nothing was changed. The owner can start it again.' });
  });

  it('ends a preview as one that was never made', async () => {
    const server = goneAfter(1);
    const id = await planned(server, 12);
    await server.imports.preview(k.ctx(), id);
    await server.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({ status: 'planned', message: 'This stopped because the person who started it has no User record any more. Nothing was changed.' });
    expect(await leadCount()).toBe(0);
  });

  it('stops an undo before its next part; chosen again it goes on where it stopped', async () => {
    const id = await importedAll(130);
    expect(await leadCount()).toBe(130);
    const server = goneAfter(1);
    await server.imports.undo(k.ctx(), id);
    await server.imports.finished(id);
    expect(await k.data.imports.get(k.ctx(), id)).toMatchObject({
      status: 'done', message: 'This stopped because the person who started it has no User record any more. The owner can choose Undo import again, and it goes on where it stopped.',
    });
    expect(await leadCount()).toBe(30);
    await k.data.imports.undo(k.ctx(), id);
    await k.data.imports.finished(id);
    expect([(await k.data.imports.get(k.ctx(), id)).status, await leadCount()]).toEqual(['undone', 0]);
  });
});

describe('an export whose person goes while it runs', () => {
  const request = { source: { object: 'Lead', spec: { object: 'Lead', fields: ['Company'] } }, columns: ['Company'], format: 'csv' } as const;

  it('writes no file for somebody who is gone', async () => {
    await importedAll(3);
    const server = goneAfter(0);
    const { id } = await server.exports.start(k.ctx(), request);
    expect(await server.exports.settled(k.ctx('job'), id)).toMatchObject({ status: 'failed', message: 'The export stopped because the person who started it has no User record any more.' });
    await expect(server.exports.file(k.ctx(), id)).rejects.toThrow('This export is not ready.');
  });

  it('writes no file for somebody who may no longer export', async () => {
    await importedAll(3);
    // Allowed when the work begins, not any more when it comes to the rows.
    const server = refusedAfter(1, 'export');
    const { id } = await server.exports.start(k.ctx(), request);
    expect(await server.exports.settled(k.ctx('job'), id)).toMatchObject({ status: 'failed', message: 'The export stopped because the person who started it may no longer export.' });
  });

  it('goes on for the server\'s own work, which nobody is asked for', async () => {
    await importedAll(3);
    const itself = person('system', 'system');
    const server = k.server({ stillMay: (user) => user.role !== 'system', userFor: async (id) => (id === 'system' ? itself : person(id)) });
    const { id } = await server.exports.start(k.ctx('job', itself), request);
    expect((await server.exports.settled(k.ctx('job'), id)).status).toBe('done');
  });
});
