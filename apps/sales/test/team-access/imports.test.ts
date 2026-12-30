import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImportPlan, ImportView } from '@sales-suite/platform/api';
import { teamWorld, type Person, type TeamWorld } from './world.js';

let world: TeamWorld;
const lead = {} as Record<'a1' | 'b1', string>;

beforeAll(async () => {
  world = await teamWorld();
  lead.a1 = await world.make('Lead', { LastName: 'Thistlewood', Company: 'Thistlewood Supply', Email: 'thistle@example.com', City: 'Northfield' }, 'a1');
  lead.b1 = await world.make('Lead', { LastName: 'Marrowby', Company: 'Marrowby Freight', Email: 'marrow@example.com', City: 'Northfield' }, 'b1');
}, 180_000);
afterAll(() => world.close());

const csv = (...rows: readonly (readonly string[])[]): Buffer => Buffer.from(rows.map((r) => r.join(',')).join('\r\n'));
const lines = (bytes: Buffer): string[] => bytes.toString('utf8').replace('\ufeff', '').trimEnd().split('\r\n');
const cityOf = async (id: string): Promise<unknown> => (await world.core.platform.records.get(world.core.systemContext(), 'Lead', id))!.values['City'];

async function ended(who: Person, id: string, status: ImportView['status']): Promise<ImportView> {
  await world.core.data.imports.finished(id);
  const view = await world.as(who).good<ImportView>('GET', `/data/imports/${id}`);
  expect(view.status, view.message ?? '').toBe(status);
  return view;
}

/** Uploads the file as this person, with these columns for the fields of the same name, and waits for the preview. */
async function previewed(who: Person, file: Buffer, fields: readonly string[], more: Partial<ImportPlan>): Promise<ImportView> {
  const sent = await world.as(who).upload('/data/imports', 'made up leads.csv', file, { object: 'Lead' });
  expect(sent.status, JSON.stringify(sent.body).slice(0, 400)).toBe(200);
  const uploaded = sent.body as ImportView;
  const mapping = uploaded.columns.map((c, i) => ({ column: c.name, field: fields[i]! }));
  await world.as(who).good('PUT', `/data/imports/${uploaded.id}/plan`, { object: 'Lead', mode: 'update', mapping, ...more });
  await world.as(who).good('POST', `/data/imports/${uploaded.id}/preview`, {});
  return ended(who, uploaded.id, 'previewed');
}

const results = async (who: Person, id: string): Promise<string[]> => lines((await world.as(who).call('GET', `/data/imports/${id}/results?which=all`)).bytes);

describe('an import in a team', () => {
  it('is not for a role that may not import', async () => {
    const rep = world.as('a1');
    expect((await rep.call('GET', '/data/imports')).status).toBe(403);
    expect((await rep.upload('/data/imports', 'leads.csv', csv(['Email', 'City'], ['thistle@example.com', 'Ashton']), { object: 'Lead' })).status).toBe(403);
    expect((await rep.call('GET', '/data/import-fields/Lead')).status).toBe(403);
    expect((await rep.call('GET', '/data/import-maps')).status).toBe(403);
    expect(await cityOf(lead.a1)).toBe('Northfield');
  });

  it('changes only what the person may open: a row for a record of another team fails like a row for no record at all', async () => {
    const file = csv(['Email', 'City'], ['thistle@example.com', 'Ashton'], ['marrow@example.com', 'Ashton'], ['nobody@example.com', 'Ashton']);
    const { id, counts } = await previewed('ma', file, ['Email', 'City'], { matchField: 'Email' });
    expect(counts).toEqual({ create: 0, update: 1, unchanged: 0, skipped: 0, failed: 2 });

    await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
    expect((await ended('ma', id, 'done')).counts).toEqual(counts);
    expect(await cityOf(lead.a1)).toBe('Ashton');
    expect(await cityOf(lead.b1)).toBe('Northfield');

    const [, mine, closed, none] = await results('ma', id);
    expect(mine).toContain(',Updated,');
    expect(closed).toContain(',Failed,');
    expect(closed!.replace('marrow@example.com', 'x')).toBe(none!.replace('nobody@example.com', 'x').replace(/^4,/, '3,'));
    expect(closed).not.toContain(lead.b1);
    expect(closed).not.toContain('Marrowby');
  });

  it('finds no record of another team by its id either', async () => {
    const never = `${lead.b1.slice(0, -3)}zzz`;
    const file = csv(['Lead ID', 'City'], [lead.b1, 'Summerdale'], [never, 'Summerdale']);
    const { id, counts } = await previewed('ma', file, ['Id', 'City'], { matchField: 'Id' });
    expect(counts).toEqual({ create: 0, update: 0, unchanged: 0, skipped: 0, failed: 2 });
    const [, closed, none] = await results('ma', id);
    expect(closed!.split(lead.b1).join('x')).toBe(none!.split(never).join('x').replace(/^3,/, '2,'));
    expect(await cityOf(lead.b1)).toBe('Northfield');
  });

  it('of one person is not there for another, and is for the admin', async () => {
    const mine = await world.as('ma').good<readonly ImportView[]>('GET', '/data/imports');
    expect(mine.length).toBeGreaterThan(0);
    expect(await world.as('mb').good('GET', '/data/imports')).toEqual([]);
    expect((await world.as('ada').good<readonly ImportView[]>('GET', '/data/imports')).map((i) => i.id).sort()).toEqual(mine.map((i) => i.id).sort());

    const id = mine[0]!.id;
    const never = `${id.slice(0, -4)}${id.endsWith('0000') ? '1111' : '0000'}`;
    const other = world.as('mb');
    for (const [method, path] of [['GET', ''], ['GET', '/results?which=all'], ['POST', '/preview'], ['POST', '/run'], ['POST', '/undo'], ['POST', '/cancel']] as const) {
      const [closed, none] = [await other.call(method, `/data/imports/${id}${path}`, method === 'POST' ? {} : undefined), await other.call(method, `/data/imports/${never}${path}`, method === 'POST' ? {} : undefined)];
      expect(closed.status, `${method} ${path}`).toBe(404);
      expect(closed.body, `${method} ${path}`).toEqual(none.body);
    }
    expect((await world.as('ada').call('GET', `/data/imports/${id}`)).status).toBe(200);
  });

  it('is taken back by the person who ran it, and only what it changed', async () => {
    const [done] = (await world.as('ma').good<readonly ImportView[]>('GET', '/data/imports')).filter((i) => i.status === 'done');
    await world.as('ma').good('POST', `/data/imports/${done!.id}/undo`, {});
    expect((await ended('ma', done!.id, 'undone')).undo).toEqual({ restored: 1, removed: 0, leftAlone: 0 });
    expect(await cityOf(lead.a1)).toBe('Northfield');
    expect(await cityOf(lead.b1)).toBe('Northfield');
  });
});

describe('what an import says about a record that is closed', () => {
  it('is that it is not there or can\'t be opened, when it is taken back and the record went out of reach meanwhile', async () => {
    const mine = await world.make('Lead', { LastName: 'Orrinsby', Company: 'Orrinsby Glass', Email: 'orrin@example.com', City: 'Northfield' }, 'a2');
    const { id } = await previewed('ma', csv(['Email', 'City'], ['orrin@example.com', 'Ashton']), ['Email', 'City'], { matchField: 'Email' });
    await world.as('ma').good('POST', `/data/imports/${id}/run`, { confirmed: [] });
    await ended('ma', id, 'done');
    expect(await cityOf(mine)).toBe('Ashton');
    await world.set('a2', { manager: 'mb' });
    try {
      await world.as('ma').good('POST', `/data/imports/${id}/undo`, {});
      expect((await ended('ma', id, 'undone')).undo).toEqual({ restored: 0, removed: 0, leftAlone: 1 });
      const [, row] = await results('ma', id);
      expect(row).toContain("The record isn't there any more, or you can't open it");
      expect(row).not.toContain('deleted');
      expect(await cityOf(mine)).toBe('Ashton');
    } finally {
      await world.set('a2', { manager: 'ma' });
    }
  });
});
