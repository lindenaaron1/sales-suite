import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExportView, ImportView } from '@sales-suite/platform/api';
import { teamWorld, type TeamWorld } from './world.js';

/** Work that goes on after its request: it stops when its person is switched off or loses the right while it runs. */
let world: TeamWorld;

beforeAll(async () => { world = await teamWorld(); }, 180_000);
afterAll(() => world.close());

/** Three batches of an import. */
const ROWS = 450;
const file = (word: string): Buffer => Buffer.from(['Last Name,Company', ...Array.from({ length: ROWS }, (_, i) => `${word} ${i},${word} Works ${i}`)].join('\r\n'));
const leadsOf = async (word: string): Promise<number> => (await world.core.db.query<{ n: number }>('SELECT count(*)::int AS n FROM o_lead WHERE company LIKE $1 AND NOT isdeleted', [`${word} Works %`])).rows[0]!.n;

/**
 * Makes `change` once, at the first moment after `when` holds at which the server asks who a person is: for work in the
 * background that is between two of its parts.
 */
function once(when: () => Promise<boolean>, change: () => Promise<void>): () => void {
  const { users } = world.core;
  const real = users.byId.bind(users);
  let made = false;
  const spy = vi.spyOn(users, 'byId').mockImplementation(async (...given) => {
    if (!made && await when()) {
      made = true;
      await change();
    }
    return real(...given);
  });
  return () => spy.mockRestore();
}

/** Uploads, plans and previews as the manager `ma`, who may import. */
async function previewed(word: string): Promise<string> {
  const ma = world.as('ma');
  const sent = await ma.upload('/data/imports', 'made up leads.csv', file(word), { object: 'Lead' });
  expect(sent.status, JSON.stringify(sent.body).slice(0, 300)).toBe(200);
  const uploaded = sent.body as ImportView;
  await ma.good('PUT', `/data/imports/${uploaded.id}/plan`, { object: 'Lead', mode: 'insert', mapping: uploaded.columns.map((c, i) => ({ column: c.name, field: ['LastName', 'Company'][i]! })) });
  await ma.good('POST', `/data/imports/${uploaded.id}/preview`, {});
  await world.core.data.imports.finished(uploaded.id);
  return uploaded.id;
}

const importOf = (id: string): Promise<ImportView> => world.as('ada').good<ImportView>('GET', `/data/imports/${id}`);
const ALL = { see: true, create: true, edit: true, delete: true, import: true, export: true };
const PROGRAM = { builder: false, reports: true, transfer: true };

describe('an import', () => {
  it('stops before its next batch when its person is switched off, and goes on when they are back', async () => {
    const id = await previewed('Alder');
    const restore = once(async () => (await leadsOf('Alder')) >= 200, () => world.set('ma', { state: 'off' }));
    try {
      await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
      await world.core.data.imports.finished(id);
    } finally {
      restore();
    }
    const stopped = await importOf(id);
    expect([stopped.status, await leadsOf('Alder')]).toEqual(['failed', 200]);
    expect(stopped.message).toBe('This stopped because the person who started it has no User record any more. The rows done so far are saved. The owner can start it again, and it goes on where it stopped.');

    await world.set('ma', { state: 'active' });
    await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
    await world.core.data.imports.finished(id);
    expect([(await importOf(id)).status, await leadsOf('Alder')]).toEqual(['done', ROWS]);
  });

  it('stops before its next batch when the role loses the right to import these records, also while it keeps it for others', async () => {
    const id = await previewed('Birch');
    const restore = once(async () => (await leadsOf('Birch')) >= 200, async () => { await world.as('ada').good('PUT', '/team/roles/manager', { objects: { Lead: { ...ALL, import: false } }, others: ALL, program: PROGRAM }); });
    try {
      await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
      await world.core.data.imports.finished(id);
    } finally {
      restore();
      await world.as('ada').good('PUT', '/team/roles/manager', { objects: {}, others: ALL, program: PROGRAM });
    }
    const stopped = await importOf(id);
    expect([stopped.status, await leadsOf('Birch')]).toEqual(['failed', 200]);
    expect(stopped.message).toContain('the person who started it may no longer import');
  });

  it('is taken back only as far as its person was still there', async () => {
    const id = await previewed('Cedar');
    await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
    await world.core.data.imports.finished(id);
    expect(await leadsOf('Cedar')).toBe(ROWS);
    // The undo goes a hundred rows at a time.
    const restore = once(async () => (await leadsOf('Cedar')) <= ROWS - 100, () => world.set('ma', { state: 'off' }));
    try {
      await world.as('ma').good('POST', `/data/imports/${id}/undo`, {});
      await world.core.data.imports.finished(id);
    } finally {
      restore();
      await world.set('ma', { state: 'active' });
    }
    const stopped = await importOf(id);
    expect([stopped.status, await leadsOf('Cedar')]).toEqual(['done', ROWS - 100]);
    expect(stopped.message).toContain('The owner can choose Undo import again');
  });
});

describe('an export', () => {
  it('writes no file when its person is switched off before the rows are read', async () => {
    const running = async (): Promise<boolean> => (await world.core.db.query("SELECT 1 FROM crm_exports WHERE status = 'running'")).rows.length > 0;
    const restore = once(running, () => world.set('ma', { state: 'off' }));
    let id = '';
    try {
      ({ id } = await world.as('ma').good<ExportView>('POST', '/data/exports', { source: { object: 'Lead', spec: { fields: ['Company'] } }, columns: ['Company'], format: 'csv' }));
      await world.core.data.exports.finished(id);
    } finally {
      restore();
      await world.set('ma', { state: 'active' });
    }
    expect(await world.as('ada').good<ExportView>('GET', `/data/exports/${id}`)).toMatchObject({ status: 'failed', message: 'The export stopped because the person who started it has no User record any more.' });
    expect((await world.as('ma').call('GET', `/data/exports/${id}/file`)).status).not.toBe(200);
  });
});
