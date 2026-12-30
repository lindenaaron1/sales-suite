import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import type { ExportRequest, ImportPlan, ImportView } from '@sales-suite/platform/api';
import { FULL_TABLES } from '../../src/server/data/full-tables.js';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 4 }); }, 180_000);
afterAll(() => world.close());

const good = async (answer: ReturnType<ServerWorld['call']>): Promise<any> => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body).slice(0, 500)).toBe(200);
  return body;
};
const lines = (bytes: Buffer): string[] => bytes.toString('utf8').replace('\ufeff', '').trimEnd().split('\r\n');
const csv = (...rows: readonly (readonly string[])[]): Buffer => Buffer.from(rows.map((r) => r.join(',')).join('\r\n'));

const mail = (n: number): string => `imported${n}@example.com`;
const FIELDS = ['Email', 'LastName', 'Company', 'Title', 'City', 'PostalCode', 'Phone', 'Status', 'HasOptedOutOfEmail', 'Website'] as const;

/** The leads this file imports, by their number. */
async function imported(): Promise<Map<number, RecordValues>> {
  const { records } = await world.core.platform.records.query(world.core.systemContext(), { object: 'Lead', fields: ['Id', ...FIELDS], filters: [{ field: 'Email', operator: 'startsWith', value: 'imported' }] });
  return new Map(records.map((r) => [Number(/\d+/.exec(String(r.values['Email']))![0]), r.values]));
}

/** Fields the server never suggests: a person chooses them on purpose. */
const CHOSEN: Readonly<Record<string, string>> = { 'Email Opt Out': 'HasOptedOutOfEmail' };

/** Uploads the file, takes the fields the server suggests for its columns, and waits for the preview. */
async function previewed(file: Buffer, more: Partial<ImportPlan>): Promise<ImportView> {
  const uploaded = await good(world.upload('/data/imports', 'made up leads.csv', file, { object: 'Lead' })) as ImportView;
  const names = uploaded.columns.map((c) => c.name);
  expect(uploaded.columns.filter((c) => c.suggested === null).map((c) => c.name)).toEqual(names.filter((n) => n in CHOSEN));
  const mapping = uploaded.columns.map((c) => ({ column: c.name, field: c.suggested ?? CHOSEN[c.name]! }));
  await good(world.call('PUT', `/data/imports/${uploaded.id}/plan`, { object: 'Lead', mode: 'insert', mapping, ...more }));
  await good(world.call('POST', `/data/imports/${uploaded.id}/preview`, {}));
  return ended(uploaded.id, 'previewed');
}

async function ended(id: string, status: ImportView['status']): Promise<ImportView> {
  await world.core.data.imports.finished(id);
  const view = await good(world.call('GET', `/data/imports/${id}`)) as ImportView;
  expect(view.status, view.message ?? '').toBe(status);
  return view;
}

async function run(id: string, confirmed: readonly string[] = []): Promise<ImportView> {
  await good(world.call('POST', `/data/imports/${id}/run`, { confirmed }));
  return ended(id, 'done');
}

const undo = async (id: string): Promise<ImportView> => {
  await good(world.call('POST', `/data/imports/${id}/undo`, {}));
  return ended(id, 'undone');
};
const results = async (id: string, which = 'all'): Promise<string[]> => lines((await world.call('GET', `/data/imports/${id}/results?which=${which}`)).bytes);
const byMail = { mode: 'update', matchField: 'Email' } as const;

describe('an import of leads, from the file to the records and back', () => {
  it('adds 25 test leads, as the preview said', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => i + 1).map((n) => [
      mail(n), `Made-up ${n}`, n === 6 ? 'Café Zoë 6 LLC' : `Imported ${n} LLC`, 'Office Manager', 'Northfield', '12345', `555555${String(100 + n).padStart(4, '0')}`,
    ]);
    const { id, counts } = await previewed(csv(['Email', 'Last Name', 'Company', 'Title', 'City', 'Postal Code', 'Phone'], ...rows), {});
    expect(counts).toEqual({ create: 25, update: 0, unchanged: 0, skipped: 0, failed: 0 });
    expect((await imported()).size).toBe(0);

    expect((await run(id)).counts).toEqual(counts);
    const leads = await imported();
    expect(leads.size).toBe(25);
    expect(leads.get(3)).toMatchObject({ City: 'Northfield', Phone: '(555) 555-0103', Status: 'New' });
    expect(leads.get(6)!['Company']).toBe('Café Zoë 6 LLC');
    const made = await results(id);
    expect(made[0]).toMatch(/,Result,Record ID,Error$/);
    expect(made.slice(1).filter((l) => l.includes(',Created,'))).toHaveLength(25);
  });

  it('updates them by e-mail, where a blank cell keeps the value, and puts them back', async () => {
    const before = await imported();
    const file = csv(['Email', 'Title', 'City', 'Email Opt Out'], [mail(1), 'Controller', '', 'true'], [mail(3), '', 'Northfield', ''], [mail(4), 'Owner', 'Ashton', ''], [mail(5), '', 'Summerdale', ''], [mail(999), 'Owner', '', '']);
    const { id, counts, needsConfirmation, preview } = await previewed(file, byMail);
    expect(counts).toEqual({ create: 0, update: 3, unchanged: 1, skipped: 0, failed: 1 });
    expect(preview![3]!.fields).toMatchObject([{ name: 'City', from: 'Northfield', to: 'Summerdale' }]);
    expect(await imported()).toEqual(before);

    // An e-mail opt-out can't be taken back, so it is only set on purpose.
    expect(needsConfirmation).toMatchObject([{ name: 'HasOptedOutOfEmail' }]);
    expect((await world.call('POST', `/data/imports/${id}/run`, {})).status).toBe(400);
    expect((await run(id, ['HasOptedOutOfEmail'])).counts).toEqual(counts);
    const { rows: [kept] } = await world.core.db.query('SELECT backed_up, backup IS NOT NULL AS copy FROM crm_imports WHERE id = $1', [id]);
    expect(kept).toEqual({ backed_up: true, copy: true });

    const leads = await imported();
    expect(leads.get(1)).toMatchObject({ Title: 'Controller', City: 'Northfield', HasOptedOutOfEmail: true });
    expect(leads.get(2)).toEqual(before.get(2));
    expect(leads.get(3)).toEqual(before.get(3));
    expect(leads.get(4)).toMatchObject({ Title: 'Owner', City: 'Ashton' });
    expect(leads.get(5)).toMatchObject({ Title: 'Office Manager', City: 'Summerdale' });
    expect((await results(id)).slice(1).map((l) => /,(Updated|Unchanged|Failed),/.exec(l)?.[1])).toEqual(['Updated', 'Unchanged', 'Updated', 'Updated', 'Failed']);
    expect(await results(id, 'failed')).toHaveLength(2);

    expect((await undo(id)).undo).toEqual({ restored: 3, removed: 0, leftAlone: 0 });
    const back = await imported();
    for (const n of [3, 4, 5]) expect(back.get(n), String(n)).toEqual(before.get(n));
    expect(back.get(1)).toMatchObject({ Title: 'Office Manager', City: 'Northfield', HasOptedOutOfEmail: true });
    expect((await results(id))[1]).toContain('Put back');
  });

  it('never takes an e-mail opt-out off, and saves the other rows', async () => {
    const { id, counts, problems } = await previewed(csv(['Email', 'Title', 'Email Opt Out'], [mail(1), 'Owner', 'false'], [mail(7), 'Owner', 'false']), { ...byMail, blankClears: true });
    expect(counts).toMatchObject({ update: 1, failed: 1 });
    expect(problems).toMatchObject([{ message: expect.stringContaining("can't be turned off by an import") }]);
    await run(id, ['HasOptedOutOfEmail']);
    const leads = await imported();
    expect(leads.get(1)).toMatchObject({ Title: 'Office Manager', HasOptedOutOfEmail: true });
    expect(leads.get(7)).toMatchObject({ Title: 'Owner', HasOptedOutOfEmail: false });
  });

  it('fills only empty fields when asked to', async () => {
    const before = await imported();
    const { id } = await previewed(csv(['Email', 'Title', 'Website'], [mail(8), 'Owner', 'https://example.com'], [mail(9), 'Owner', '']), { ...byMail, fillOnly: true });
    expect((await run(id)).counts).toMatchObject({ update: 1, unchanged: 1 });
    expect((await imported()).get(8)).toEqual({ ...before.get(8), Website: 'https://example.com' });
    expect((await undo(id)).undo).toMatchObject({ restored: 1 });
    expect(await imported()).toEqual(before);
  });

});

describe('an export', () => {
  const started = async (source: ExportRequest['source'], more: Partial<ExportRequest> = {}): Promise<string> => {
    const { id } = await good(world.call('POST', '/data/exports', { source, format: 'csv', columns: 'visible', ...more }));
    await world.core.data.exports.finished(id);
    return id;
  };
  const fileOf = async (id: string): Promise<Buffer> => {
    const file = await world.call('GET', `/data/exports/${id}/file`);
    expect(file.status, JSON.stringify(file.body).slice(0, 500)).toBe(200);
    return file.bytes;
  };
  const labels = (columns: readonly { readonly label: string }[]): string => columns.map((c) => c.label).join(',');
  const firstCells = (rows: readonly string[]): string[] => rows.slice(1).map((l) => l.split(',')[0]!);

  it('of the list "All Leads" has its columns and rows in its order, with every accent', async () => {
    const list = { object: 'Lead', name: 'AllLeads', query: {} };
    const screen = await good(world.call('POST', '/lists/Lead/AllLeads/query', { limit: 200 }));
    expect(screen.total).toBe(30);
    const bytes = await fileOf(await started({ list }));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const rows = lines(bytes);
    expect(rows[0]).toBe(labels(screen.columns));
    expect(firstCells(rows)).toEqual(screen.records.map((r: { values: RecordValues }) => r.values['Name']));
    expect(rows.join('\n')).toContain('Café Zoë 6 LLC');

    const sheet = await fileOf(await started({ list }, { format: 'xlsx' }));
    expect(sheet.subarray(0, 2).toString()).toBe('PK');
    const all = lines(await fileOf(await started({ list }, { columns: 'all' })));
    expect(all[0]!.split(',').length).toBeGreaterThan(rows[0]!.split(',').length);
    expect(all[0]).toMatch(/(^|,)Email(,|$)/);
  });

  it('of the recently viewed leads has them in the order of the screen', async () => {
    const [a, b, c] = [await world.lead(), await world.lead(1), await world.lead(2)];
    for (const id of [b, c, a]) {
      world.clock.now = new Date(world.clock.now.getTime() + 60_000);
      await good(world.call('GET', `/pages/record/Lead/${id}`));
    }
    const screen = await good(world.call('POST', '/lists/Lead/RecentlyViewedLeads/query', { limit: 200 }));
    expect(screen.records.map((r: { id: string }) => r.id)).toEqual([a, c, b]);
    const list = { object: 'Lead', name: 'RecentlyViewedLeads', query: {} };
    const names = (records: readonly { values: RecordValues }[]): unknown[] => records.map((r) => r.values['Name']);
    expect(firstCells(lines(await fileOf(await started({ list }))))).toEqual(names(screen.records));

    const sort = [{ field: 'Company', direction: 'asc' as const }];
    const sorted = await good(world.call('POST', '/lists/Lead/RecentlyViewedLeads/query', { limit: 200, sort }));
    expect(firstCells(lines(await fileOf(await started({ list: { ...list, query: { sort } } }))))).toEqual(names(sorted.records));
  });

  it('of everything holds every object, and what the program keeps beside them', async () => {
    const ownerId = world.me;
    const [a, b] = [await world.lead(), await world.lead(1)];
    const write = async (Title: string): Promise<string> => {
      const { id } = await good(world.call('POST', '/records/Note', { values: { Title, Body: '<p>First</p>' } }));
      world.clock.now = new Date(world.clock.now.getTime() + 20 * 60_000);
      await good(world.call('PATCH', `/records/Note/${id}`, { values: { Body: '<p>Second</p>' } }));
      return id;
    };
    const [secret, open, gone] = [await write('On nothing'), await write('On two leads'), await write('In the bin')];
    for (const id of [open, gone]) {
      await good(world.call('PUT', `/notes/${id}/records`, { recordIds: [a, b] }));
    }
    await good(world.upload(`/notes/${secret}/pictures`, 'plan.png', Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40, 1)])));
    await good(world.call('DELETE', `/records/Note/${gone}`));
    const post = await good(world.call('POST', `/feed/${a}`, { html: 'Which day?', type: 'poll', pollChoices: ['Monday', 'Friday'] }));
    await good(world.call('POST', `/feed/posts/${post.id}/vote`, { choiceId: '2' }));
    await good(world.call('POST', `/feed/posts/${post.id}/like`, {}));
    const favorites = ['Home', 'Leads'].map((label, i) => ({ id: `f${i}`, label, kind: 'page', href: `/sales/${i}`, icon: '' }));
    await good(world.call('PUT', '/favorites', { favorites }));

    const { id } = await good(world.call('POST', '/data/exports/full', {}));
    await world.core.data.exports.finished(id);
    const parts = unzipSync(await fileOf(id));
    const objects = (await world.core.platform.records.objects()).map((o) => o.name);
    expect(objects).toEqual(expect.arrayContaining(['CampaignMember', 'EntitySubscription', 'Note', 'Topic', 'TopicAssignment', 'UserDefinedLabel', 'UserDefinedLabelAssignment']));
    expect(Object.keys(parts).sort()).toEqual([...objects, 'FieldHistory', ...FULL_TABLES.map((t) => t.name)].map((n) => `${n}.csv`).sort());
    /** The rows of a file by its headings, only those that hold `some` text. */
    const rows = (name: string, some: string): Record<string, string>[] => {
      const [heads, ...found] = lines(Buffer.from(parts[`${name}.csv`]!)).map((l) => l.split(','));
      return found.filter((cells) => cells.includes(some)).map((cells) => Object.fromEntries(heads!.map((h, i) => [h, cells[i]!])));
    };

    expect(strFromU8(parts['Note.csv']!)).toContain('On nothing');
    expect(rows('NoteVersion', secret)).toMatchObject([
      { Title: 'On nothing', Body: '<p>First</p>', CreatedById: ownerId }, { Title: 'On nothing', Body: '<p>Second</p>', CreatedById: ownerId },
    ]);
    expect(rows('NoteVersion', open).map((v) => v['Body'])).toEqual(['<p>First</p>', '<p>Second</p>']);
    expect(rows('NoteRecord', open).map((r) => r['RecordId'])).toEqual([a, b].sort());
    expect(rows('NotePicture', secret)).toMatchObject([{ Name: 'plan.png', ContentType: 'image/png', ContentSize: '48' }]);
    for (const name of ['NoteVersion', 'NoteRecord']) expect(rows(name, gone), name).toEqual([]);
    expect(rows('FeedPollChoice', post.id).map((c) => [c['Choice'], c['Label']])).toEqual([['1', 'Monday'], ['2', 'Friday']]);
    expect(rows('FeedPollVote', post.id)).toMatchObject([{ UserId: ownerId, Choice: '2' }]);
    expect(rows('FeedLike', post.id)).toMatchObject([{ UserId: ownerId }]);
    expect(rows('Favorite', ownerId).map((f) => [f['Position'], f['Label'], f['Address']])).toEqual([['1', 'Home', '/sales/0'], ['2', 'Leads', '/sales/1']]);
  });
});
