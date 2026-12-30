import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ExportRequest } from '../../src/api.js';
import type { QuerySpec, RunContext } from '../../src/contracts.js';
import type { ExportSources, FileStore, FinishedEvent, StoredTable } from '../../src/import-export/index.js';
import { htmlText } from '../../src/import-export/exports/tables.js';
import { dataRows, inspectTable } from '../../src/import-export/read/table.js';
import { csvTexts } from '../../src/import-export/write/csv.js';
import { MEMBER, person } from '../support/platform.js';
import { bytesOf, imported, kit, previewed, type Kit } from './support.js';

const LIST: QuerySpec = { object: 'Lead', fields: [], filters: [{ field: 'City', operator: 'notEqual', value: 'Hidden City' }], sort: [{ field: 'Company', direction: 'desc' }] };
const COLUMNS = ['Company', 'Phone', 'Deal_Size__c', 'DoNotCall', 'Visit_At__c', 'Retry_After__c', 'Zone__c', 'Allowed_Area__c'];

/** Stands for the server's own lists and reports. */
const sources: ExportSources = {
  list: async () => ({ name: 'All leads (sales)', spec: LIST, columns: COLUMNS.map((field) => ({ field, label: field === 'Company' ? 'Business' : undefined })) }),
  report: async (_ctx, name, _layout, body) => ({
    name, columns: [{ label: 'Status', type: 'string' }, { label: 'Leads', type: 'int' }],
    rows: (async function* () { yield { cells: ['New', null], bold: true }; yield { cells: ['=A1', 2] }; if (body) yield { cells: [JSON.stringify(body), 3] }; })(),
  }),
};

let k: Kit;
let first: string;
beforeAll(async () => {
  k = await kit({ sources });
  const zone = await k.records.create(k.ctx(), 'Zone__c', { Name: 'Clifton', Allowed__c: true });
  const saved = await k.records.saveMany(k.ctx(), 'Lead', [
    { values: { Company: 'Café "Exemple", Inc.', LastName: 'Tester', Phone: '(555) 555-0100', Ref__c: '12-0000001', Deal_Size__c: 1_250_000, Visit_At__c: '2026-12-18T20:40:00.000Z', Retry_After__c: '2027-01-04', Zone__c: zone.id, Notes__c: 'line 1\nline 2', Secret_Note__c: 'hidden words' } },
    { values: { Company: '=HYPERLINK("https://example.com","x")', LastName: '+1+cmd', Ref__c: '12-0000002', City: '@Ashton', DoNotCall: true } },
    { values: { Company: 'Out', LastName: 'Tester', City: 'Hidden City' } },
  ]);
  first = saved[0]!.id!;
});
afterAll(async () => { await k.db.close(); });

const list = { list: { object: 'Lead', name: 'All', query: {} } };

async function exported(request: Omit<ExportRequest, 'source'> & { source?: ExportRequest['source'] }, ctx: RunContext = k.ctx()): Promise<{ bytes: Buffer; fileName: string; rowCount: number | null }> {
  const { id } = await k.data.exports.start(ctx, { source: list, ...request });
  await k.data.exports.finished(id);
  const view = await k.data.exports.get(ctx, id);
  expect(view).toMatchObject({ status: 'done', message: null });
  const file = await k.data.exports.file(ctx, id);
  const bytes = await bytesOf(file.content);
  expect(bytes.length).toBe(view.bytes);
  return { bytes, fileName: file.fileName, rowCount: view.rowCount };
}

async function readBack(bytes: Uint8Array): Promise<{ headings: string[]; rows: (readonly string[])[] }> {
  const open = async function* () { yield bytes; };
  const info = await inspectTable(open);
  const rows = [];
  for await (const row of dataRows(open, info.source)) rows.push(row.cells);
  return { headings: info.columns.map((c) => c.name), rows };
}

describe('exports', () => {
  it('writes the visible columns of a list as CSV that Excel reads', async () => {
    const { bytes, fileName, rowCount } = await exported({ columns: 'visible', format: 'csv' });
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString('utf8').slice(1).split('\r\n')).toEqual([
      'Business,Phone,Deal Size,Do Not Call,Visit At,Retry After,Zone,Allowed Area',
      '"Café ""Exemple"", Inc.",(555) 555-0100,1250000,false,12/18/2026 2:40 PM,1/4/2027,Clifton,true',
      `"'=HYPERLINK(""https://example.com"",""x"")",,,true,,,,false`,
      '',
    ]);
    expect([fileName, rowCount]).toEqual(['All leads (sales) 2026-12-21.csv', 2]);
  });

  it('writes the same as an Excel workbook with real numbers and dates, and no formula', async () => {
    const { bytes } = await exported({ columns: 'visible', format: 'xlsx' });
    const { headings, rows } = await readBack(bytes);
    expect(headings[0]).toBe('Business');
    expect(rows).toEqual([
      ['Café "Exemple", Inc.', '(555) 555-0100', '1250000', 'FALSE', '2026-12-18 14:40:00', '2027-01-04', 'Clifton', 'TRUE'],
      ['=HYPERLINK("https://example.com","x")', '', '', 'TRUE', '', '', '', 'FALSE'],
    ]);
    const parts = unzipSync(bytes);
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<c r="C2" s="10"><v>1250000</v></c>');
    expect(strFromU8(parts['xl/workbook.xml']!)).toContain('name="All leads (sales)"');
  });

  it('gives all fields, chosen fields and ticked rows, and hides what a person may not see', async () => {
    const all = await readBack((await exported({ columns: 'all', format: 'csv' })).bytes);
    expect(all.headings).toEqual(expect.arrayContaining(['Record ID', 'Full Name', 'Notes', 'Secret note', 'Priority', 'Created Date']));
    expect(all.rows[0]).toContain('line 1\nline 2');
    const caller = await readBack((await exported({ columns: 'all', format: 'csv' }, k.ctx('page', person(MEMBER, 'member')))).bytes);
    expect(caller.headings).not.toContain('Secret note');
    const chosen = await exported({ source: { object: 'Lead', spec: { object: 'Lead', fields: [], filters: [{ field: 'Ref__c', operator: 'isNull', value: false }], logic: '1' } }, columns: ['Ref__c', 'Zone__r.Name', 'OwnerId'], format: 'csv' });
    expect((await readBack(chosen.bytes)).headings).toEqual(['Ref', 'Zone: Zone Name', 'Owner']);
    expect(chosen.rowCount).toBe(2);
    expect((await exported({ columns: 'visible', format: 'csv', ids: [first] })).rowCount).toBe(1);
  });

  it('gives back the same leads when its file is imported again', async () => {
    const { bytes } = await exported({ columns: ['Ref__c', 'Company', 'LastName', 'City', 'Retry_After__c', 'Deal_Size__c'], format: 'csv' });
    const again = await previewed(k, bytes, { mode: 'update', matchField: 'Ref__c' });
    expect(again.counts).toMatchObject({ unchanged: 2, update: 0, failed: 0 });
  });

  it('writes reports from their rows', async () => {
    const { bytes } = await exported({ source: { report: 'Leads by status' }, columns: 'all', format: 'xlsx', reportLayout: 'formatted' });
    expect((await readBack(bytes)).rows).toEqual([['New'], ['=A1', '2']]);
    await expect(k.data.exports.start(k.ctx(), { source: { report: 'x' }, columns: 'all', format: 'csv', reportLayout: 'formatted' })).rejects.toThrow('Excel');
    await expect(k.data.exports.start(k.ctx(), { source: { object: 'Lead', spec: { object: 'Lead', fields: [] } }, columns: ['Nothing__c'], format: 'csv' })).rejects.toThrow('no field');
  });

  it('exports a report as it was changed on the screen, and does not keep the changes', async () => {
    const body = { label: 'Leads by status', filters: [{ column: 'City', value: 'Ashton' }] };
    const { bytes } = await exported({ source: { report: 'Leads by status', body }, columns: 'all', format: 'csv' });
    expect((await readBack(bytes)).rows.at(-1)).toEqual([JSON.stringify(body), '3']);
    const { rows } = await k.db.query("SELECT request->'source' AS source FROM crm_exports ORDER BY created_at DESC, finished_at DESC");
    expect(rows).toContainEqual({ source: { report: 'Leads by status' } });
    expect(JSON.stringify(rows)).not.toContain('Ashton');
  });

  it('makes a formula harmless in a column of numbers too, and leaves negative numbers alone', async () => {
    const rows = (async function* () { yield { cells: ['=1+1'] }; yield { cells: [-5.5] }; yield { cells: ['-5.5'] }; })();
    let text = '';
    for await (const piece of csvTexts({ columns: [{ label: '=Fee', type: 'currency' }], rows })) text += piece;
    expect(text).toBe("\ufeff'=Fee\r\n'=1+1\r\n-5.5\r\n-5.5\r\n");
  });

  it('turns the links of formulas into their words', () => {
    expect(htmlText('<a href="tel:+15555550100" target="_self">Call &amp; talk</a><br>now')).toBe('Call & talk\nnow');
  });

  it('exports more records than one page holds, each once', async () => {
    const names = Array.from({ length: 2100 }, (_, i) => `Made-up zone ${String(i).padStart(4, '0')}`);
    await k.records.saveMany(k.ctx(), 'Zone__c', names.map((Name) => ({ values: { Name } })));
    const { bytes, rowCount } = await exported({ source: { object: 'Zone__c', spec: { object: 'Zone__c', fields: ['Name'], filters: [{ field: 'Name', operator: 'startsWith', value: 'Made-up' }, { field: 'Name', operator: 'equals', value: 'none' }], logic: '1 OR 2' } }, columns: ['Id'], format: 'csv' });
    expect(rowCount).toBe(2100);
    expect(new Set((await readBack(bytes)).rows.map((r) => r[0])).size).toBe(2100);
    const sorted = await exported({ source: { object: 'Zone__c', spec: { object: 'Zone__c', fields: ['Name'], filters: [{ field: 'Name', operator: 'startsWith', value: 'Made-up' }], sort: [{ field: 'Name', direction: 'desc' }] } }, columns: ['Name'], format: 'csv' });
    expect((await readBack(sorted.bytes)).rows.map((r) => r[0])).toEqual([...names].reverse());
  });

  it('says when Excel can not hold a text whole', async () => {
    const source = { report: 'Long texts', body: { note: 'x'.repeat(40_000) } };
    const noteOf = async (format: 'csv' | 'xlsx'): Promise<string | null> => {
      const { id } = await k.data.exports.start(k.ctx(), { source, columns: 'all', format });
      await k.data.exports.finished(id);
      return (await k.data.exports.get(k.ctx(), id)).message;
    };
    expect(await noteOf('xlsx')).toBe('1 text was longer than an Excel cell can hold (32,767 characters) and had the end cut off. Export as CSV to get them whole.');
    expect(await noteOf('csv')).toBeNull();
  });

  it('gives a file only to its maker and the owner', async () => {
    const caller = k.ctx('page', person(MEMBER, 'member'));
    const ofOwner = await k.data.exports.start(k.ctx(), { source: list, columns: 'visible', format: 'csv' });
    const ofCaller = await k.data.exports.start(caller, { source: list, columns: 'visible', format: 'csv' });
    await k.data.idle();
    await expect(k.data.exports.file(caller, ofOwner.id)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    for (const ctx of [caller, k.ctx()]) expect((await k.data.exports.file(ctx, ofCaller.id)).bytes).toBeGreaterThan(0);
  });
});

describe('the full export', () => {
  it("holds the server's own tables whole, however many pages they are read in", async () => {
    await k.db.query("CREATE TABLE made_up_pairs AS SELECT 'n' || (i / 7) AS a, i % 7 AS b, i % 2 = 0 AS even FROM generate_series(1, 2500) AS i");
    const pairs: StoredTable = {
      name: 'Pairs', from: 'made_up_pairs', key: [{ sql: 'a', type: 'text' }, { sql: 'b', type: 'integer' }],
      columns: [{ label: 'A', type: 'string', sql: 'a' }, { label: 'B', type: 'int', sql: 'b' }, { label: 'Even', type: 'boolean', sql: 'even' }],
    };
    const { exports } = k.server({ fullTables: [pairs] });
    const { id } = await exports.startFull(k.ctx('job'));
    await exports.finished(id);
    const lines = strFromU8(unzipSync(await bytesOf((await exports.file(k.ctx(), id)).content))['Pairs.csv']!).trimEnd().split('\r\n').slice(1);
    expect([lines.length, new Set(lines).size]).toEqual([2500, 2500]);
    expect(lines).toContain('n1,3,true');
  });

  it('makes one CSV per object in a zip, kept 48 hours', async () => {
    await imported(k, Buffer.from('Company,Last Name\nLoaded,Tester'));
    const { id } = await k.data.exports.startFull(k.ctx('job'));
    await k.data.exports.finished(id);
    const file = await k.data.exports.file(k.ctx(), id);
    expect(file).toMatchObject({ contentType: 'application/zip', fileName: 'All data 2026-12-21.zip' });
    const parts = unzipSync(await bytesOf(file.content));
    expect(Object.keys(parts).sort()).toEqual(['Account', 'Campaign', 'CampaignMember', 'FieldHistory', 'Lead', 'Opportunity', 'Task', 'User', 'Zone__c'].map((n) => `${n}.csv`));
    const { headings, rows } = await readBack(parts['Lead.csv']!);
    expect(headings).toEqual(expect.arrayContaining(['Id', 'Ref__c', 'CreatedDate', 'OwnerId', 'Secret_Note__c']));
    expect(headings).not.toContain('Priority__c');
    expect(rows).toHaveLength(4);
    expect(strFromU8(parts['Lead.csv']!)).toContain('2026-12-18T20:40:00.000Z');

    const caller = k.ctx('page', person(MEMBER, 'member'));
    await expect(k.data.exports.startFull(caller)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    await expect(k.data.exports.file(caller, id)).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    expect((await k.server({ mayTakeAll: () => true }).exports.file(caller, id)).bytes).toBe(file.bytes);

    expect(file.key).toMatch(/^exports\//);
    expect(await k.data.exports.purge(k.ctx('job'))).toBe(0);
    expect((await bytesOf(k.files.read(file.key))).length).toBe(file.bytes);
    k.clock.now = new Date(k.clock.now.getTime() + 49 * 3_600_000);
    await expect(k.data.exports.file(k.ctx(), id)).rejects.toThrow('48 hours');
    expect(await k.data.exports.purge(k.ctx('job'))).toBeGreaterThan(1);
    const [logged] = (await k.data.exports.list(k.ctx())).filter((e) => e.id === id);
    expect(logged).toMatchObject({ status: 'expired', kind: 'full', rowCount: expect.any(Number) });
    await expect(bytesOf(k.files.read(file.key))).rejects.toThrow('no longer kept');
  });

  it.each(['finishes', 'fails'])('leaves the file and the notice to the server that took over, when the slow one %s later', async (how) => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const events: FinishedEvent[] = [];
    const onFinished = (event: FinishedEvent): void => { events.push(event); };
    const written: string[] = [];
    const files: FileStore = {
      ...k.files,
      async write(key, content) {
        written.push(key);
        await gate;
        if (how === 'fails') throw new Error('no connection');
        return k.files.write(key, content);
      },
    };
    const slow = k.server({ files, onFinished });
    const { id } = await slow.exports.start(k.ctx(), { source: list, columns: 'visible', format: 'csv' });
    await k.db.query("UPDATE crm_exports SET lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const other = k.server({ onFinished });
    const settled = Promise.all([slow.exports.settled(k.ctx('job'), id), k.data.exports.settled(k.ctx('job'), id)]);
    expect(await other.resume(k.ctx('job'))).toBe(1);
    await other.idle();
    open();
    await slow.idle();
    expect((await settled).map((e) => e.status)).toEqual(['done', 'done']);
    expect(events).toEqual([{ what: 'export', id, userId: k.ctx().user.id, ok: true }]);
    expect((await bytesOf((await k.data.exports.file(k.ctx(), id)).content)).toString()).toContain('Café');
    expect(written).toHaveLength(1);
    await expect(bytesOf(k.files.read(written[0]!))).rejects.toThrow('no longer kept');
    expect(k.log).toEqual([]);
  });

  it('is made again after a restart, and logs nothing about the data', async () => {
    const { id } = await k.data.exports.start(k.ctx(), { source: list, columns: 'visible', format: 'csv' });
    await k.data.exports.finished(id);
    await k.db.query("UPDATE crm_exports SET status = 'running', lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const other = k.server();
    expect(await other.resume(k.ctx('job'))).toBe(1);
    await other.idle();
    expect((await k.data.exports.get(k.ctx(), id)).status).toBe('done');
    expect(k.log).toEqual([]);
  });

  it('is not made for a person who may no longer export', async () => {
    const { id } = await k.data.exports.start(k.ctx(), { source: list, columns: 'visible', format: 'csv' });
    await k.data.exports.finished(id);
    await k.db.query("UPDATE crm_exports SET status = 'running', file_key = NULL, lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const other = k.server({ stillMay: (_user, work) => work !== 'export' });
    await other.resume(k.ctx('job'));
    expect(await other.exports.settled(k.ctx('job'), id)).toMatchObject({ status: 'failed', message: 'The export stopped because the person who started it may no longer export.' });

    await k.db.query("UPDATE crm_exports SET status = 'running', lease = 'gone', lease_until = now() - interval '1 minute' WHERE id = $1", [id]);
    const alone = k.server({ userFor: async () => null });
    await alone.resume(k.ctx('job'));
    expect(await alone.exports.settled(k.ctx('job'), id)).toMatchObject({ status: 'failed', message: 'The export stopped because the person who started it has no User record any more.' });
  });

  it('is given up when it hangs, and made by the next try', async () => {
    const files: FileStore = { ...k.files, write: () => new Promise(() => undefined) };
    const hanging = k.server({ files, leaseSeconds: 1, stuckSeconds: 0.5 });
    k.log.length = 0;
    const { id } = await hanging.exports.start(k.ctx(), { source: list, columns: 'visible', format: 'csv' });
    await vi.waitFor(() => { expect(k.log).toEqual([`Export ${id} has not moved, so it is given up to the next try.`]); }, 10_000);
    await vi.waitFor(async () => { expect(await k.server().resume(k.ctx('job'))).toBe(1); }, 10_000);
    expect(await k.data.exports.settled(k.ctx('job'), id)).toMatchObject({ status: 'done' });
  });
});
