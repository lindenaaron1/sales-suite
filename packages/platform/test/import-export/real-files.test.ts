import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataRows, inspectTable } from '../../src/import-export/read/table.js';
import { bytesOf, csv, imported, kit, leads, previewed, workbook, type Kit } from './support.js';

async function read(bytes: Uint8Array): Promise<{ columns: string[]; rows: (readonly [number, ...string[]])[] }> {
  const open = async function* () { for (let at = 0; at < bytes.length; at += 7) yield bytes.subarray(at, at + 7); };
  const info = await inspectTable(open);
  const rows: (readonly [number, ...string[]])[] = [];
  for await (const { number, cells } of dataRows(open, info.source)) rows.push([number, ...cells]);
  return { columns: info.columns.map((c) => c.name), rows };
}

describe('files as people have them', () => {
  it('refuses a file in which an open quotation mark took several rows for one', async () => {
    await expect(read(csv('Company,Last', 'A,a', '"Big Al,b', 'C,c', 'D,d', '"Foo, LLC",e', 'G,g'))).rejects.toThrow('Row 3 of the file has a quotation mark that is never closed');
    expect((await read(csv('Company,Last', '"""Q"" x', 'y",a', '"Acme" Inc,b', '5" pipe,c'))).rows).toEqual([[2, '"Q" x\r\ny', 'a'], [3, '"Acme" Inc', 'b'], [4, '5" pipe', 'c']]);
  });

  it('sees a quoted cell behind a space', async () => {
    expect((await read(csv('Company, Last, Phone', '"Acme, Inc.", "Smith, Jr.", 5555550100', 'B, ,2', '', '" kept ",,3'))).rows)
      .toEqual([[2, 'Acme, Inc.', 'Smith, Jr.', '5555550100'], [3, 'B', '', '2'], [5, ' kept ', '', '3']]);
  });

  it('sees a quoted cell with a space behind it', async () => {
    expect((await read(csv('Company,Last,Phone', ' "Acme, Inc." ,"Smith, Jr."\t,5555550100', '"two\r\nlines" ,"says ""hi""" , "" '))).rows).toEqual([[2, 'Acme, Inc.', 'Smith, Jr.', '5555550100'], [3, 'two\r\nlines', 'says "hi"', '']]);
    // Marks that belong to the text stay.
    expect((await read(csv('Company,Last', '"""Q"" ",a', '"A" and "B" ,b'))).rows).toEqual([[2, '"Q" ', 'a'], [3, '"A" and "B" ', 'b']]);
  });

  it('keeps the accents of a UTF-8 file that has one wrong byte', async () => {
    const text = Buffer.concat([Buffer.from('Company,City\r\nCafé Müller,Montréal\r\nJoe'), Buffer.from([0x92]), Buffer.from('s,x')]);
    const rows = [[2, 'Café Müller', 'Montréal'], [3, 'Joe\ufffds', 'x']];
    expect(await read(text)).toEqual({ columns: ['Company', 'City'], rows });
    expect(await read(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), text]))).toEqual({ columns: ['Company', 'City'], rows });
    expect((await read(Buffer.from('Company\r\nCafé Müller\r\nGarçon', 'latin1'))).rows).toEqual([[2, 'Café Müller'], [3, 'Garçon']]);
  });

  it('takes "sep=;" for what it is', async () => {
    expect(await read(csv('sep=;', 'Company;Size, about', 'A;1'))).toEqual({ columns: ['Company', 'Size, about'], rows: [[3, 'A', '1']] });
    expect((await read(csv('"sep=,"', 'Company,Last', 'A,1'))).columns).toEqual(['Company', 'Last']);
  });

  it('gives numbers the zeros that Excel shows', async () => {
    const cell = (at: string, value: string | number, more = ''): string => `<c r="${at}"${more}><v>${value}</v></c>`;
    const parts = unzipSync(workbook(`<row r="1">${['A1', 'B1', 'C1', 'D1'].map((at) => cell(at, at, ' t="str"')).join('')}</row><row r="2">${cell('A2', 2134, ' s="1"')}${cell('B2', 12345678, ' s="2"')}${cell('C2', 1234567, ' s="1"')}${cell('D2', 7, ' s="3"')}</row>`));
    parts['xl/styles.xml'] = strToU8(strFromU8(parts['xl/styles.xml']!).replace(/<numFmts>.*<\/numFmts>/, '<numFmts><numFmt numFmtId="164" formatCode="00000"/><numFmt numFmtId="165" formatCode="000\\-00\\-0000"/><numFmt numFmtId="166" formatCode="0"/></numFmts>')
      .replace(/<cellXfs>.*<\/cellXfs>/, '<cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs>'));
    expect((await read(zipSync(parts))).rows).toEqual([[2, '02134', '012-34-5678', '1234567', '7']]);
  });
});

describe('what an import saves', () => {
  let k: Kit;
  beforeAll(async () => { k = await kit(); });
  afterAll(() => k.db.close());
  const saved = async (start: string, name: string): Promise<Record<string, unknown>> =>
    Object.fromEntries([...(await leads(k, [name])).entries()].filter(([ref]) => ref.startsWith(start)).map(([ref, v]) => [ref, v[name]]));
  const file = (start: string, column: string, cells: readonly string[]): Uint8Array => csv(`Company,Last Name,Ref,${column}`, ...cells.map((c, i) => `X,x,${start}${i},"${c}"`));

  it('reads the dates of a column whose days come first', async () => {
    const view = await imported(k, file('D-', 'Retry After', ['03/04/2026', '25/04/2026', '31/12/26', '04.05.2026', '2026/05/04']));
    expect(await saved('D-', 'Retry_After__c')).toEqual({ 'D-0': '2026-04-03', 'D-1': '2026-04-25', 'D-2': '2026-12-31', 'D-3': '2026-05-04', 'D-4': '2026-05-04' });
    expect(view.problems).toEqual([]);
    expect((await previewed(k, file('Z-', 'Retry After', ['03/04/2026', '25/04/2026']))).warnings).toEqual([expect.stringContaining('have the day first')]);
  });

  it('reads all others with the month first', async () => {
    await imported(k, file('M-', 'Retry After', ['03/04/2026', '4/25/2026', '4/26/2026', '27/04/2026']));
    expect(await saved('M-', 'Retry_After__c')).toEqual({ 'M-0': '2026-03-04', 'M-1': '2026-04-25', 'M-2': '2026-04-26' });
  });

  it('refuses an amount that may be a thousand times as much', async () => {
    const view = await imported(k, file('F-', 'Fee', ['1.200', '15.000', '(1,200)']));
    expect(await saved('F-', 'Fee__c')).toEqual({ 'F-2': -1200 });
    expect(view.problems.map((p) => p.message)).toEqual([expect.stringContaining('1.200 may mean 1,200 or 1.2'), expect.stringContaining('15.000 may mean 15,000 or 15')]);
    // Another cell shows that the point is for decimals.
    await imported(k, file('G-', 'Fee', ['1.200', '12.5']));
    expect(await saved('G-', 'Fee__c')).toEqual({ 'G-0': 1.2, 'G-1': 12.5 });
  });

  it('saves no error of Excel over a value', async () => {
    await imported(k, file('E-', 'City', ['Springfield']));
    const view = await imported(k, file('E-', 'City', ['#N/A']), { mode: 'update', matchField: 'Ref__c' });
    expect(view.problems.map((p) => p.message)).toEqual([expect.stringContaining('the Excel error #N/A')]);
    expect(await saved('E-', 'City')).toEqual({ 'E-0': 'Springfield' });
  });

  it('warns before the records of an exported file are added a second time, and brings its times back whole', async () => {
    await k.records.saveMany(k.ctx('job'), 'Lead', [{ values: { LastName: 'R', Company: 'Exported once', Visit_At__c: '2026-03-04T10:15:42Z' } }]);
    const { id } = await k.data.exports.start(k.ctx(), { source: { object: 'Lead', spec: { object: 'Lead', fields: [], filters: [{ field: 'Company', operator: 'equals', value: 'Exported once' }] } }, format: 'csv', columns: 'all' });
    await k.data.exports.finished(id);
    const bytes = await bytesOf((await k.data.exports.file(k.ctx(), id)).content);
    expect((await previewed(k, bytes, { mode: 'update', matchField: 'Id' })).counts).toMatchObject({ update: 0, unchanged: 1 });
    const again = await previewed(k, bytes);
    expect([again.counts?.create, again.warnings]).toEqual([1, [expect.stringContaining('Every row becomes a new record')]]);
  });
});
