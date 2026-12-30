import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../../src/contracts.js';
import { tidyCell, tidyRow } from '../../src/import-export/imports/values.js';
import { detectSeparator } from '../../src/import-export/read/csv.js';
import { dataRows, inspectTable, type SheetRow, type TableInfo } from '../../src/import-export/read/table.js';
import { kindOfFormat } from '../../src/import-export/read/xlsx.js';
import { chooseCurrency } from '../../src/money.js';
import { csv, workbook } from './support.js';

/** In small pieces, so that every cut through a row or a letter is tried. */
const opened = (bytes: Uint8Array, size = 7) => async function* () {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size);
};

async function read(bytes: Uint8Array): Promise<{ columns: string[]; rows: SheetRow[]; rowCount: number }> {
  const open = opened(bytes);
  const info = await inspectTable(open);
  const rows: SheetRow[] = [];
  for await (const row of dataRows(open, info.source)) rows.push(row);
  return { columns: info.columns.map((c) => c.name), rows, rowCount: info.rowCount };
}

describe('CSV', () => {
  it('reads UTF-8 with and without the mark, and Windows-1252', async () => {
    const text = 'Company,City\r\nCafé Exemple,Montréal';
    const expected = [{ number: 2, cells: ['Café Exemple', 'Montréal'] }];
    expect((await read(Buffer.from(`\ufeff${text}`))).columns).toEqual(['Company', 'City']);
    expect((await read(Buffer.from(`\ufeff${text}`))).rows).toEqual(expected);
    expect((await read(Buffer.from(text))).rows).toEqual(expected);
    expect((await read(Buffer.from(text, 'latin1'))).rows).toEqual(expected);
    expect((await read(Buffer.from(`\ufeff${text.replaceAll(',', '\t')}`, 'utf16le'))).rows).toEqual(expected);
  });

  it('keeps line breaks and quotes inside a cell, and numbers the rows as Excel does', async () => {
    const { rows, rowCount } = await read(csv('Company,Notes', '"Example, Inc.","line 1', 'line ""2"""', '', ',,', 'Sample LLC,x'));
    expect(rows).toEqual([{ number: 2, cells: ['Example, Inc.', 'line 1\r\nline "2"'] }, { number: 5, cells: ['Sample LLC', 'x'] }]);
    expect(rowCount).toBe(2);
  });

  it('finds the separator and names repeated and blank headings', async () => {
    expect([detectSeparator('a\tb,c\td\n'), detectSeparator('"a,b,c";d;e'), detectSeparator('one')]).toEqual(['\t', ';', ',']);
    expect((await read(csv('reason to call,reason to call,,x', '1,2,3,4'))).columns).toEqual(['reason to call', 'reason to call (2)', 'Column C', 'x']);
  });

  it('finds the separator of a table under a title with a comma in it', async () => {
    const lines = ['Contacts, December 2026', '', 'Name;City;Note', 'Ann Sample;Ashton, TX;"x, y"', 'Ben Sample;Barrow;a, b, c'];
    expect((await read(csv(...lines))).rows.map((r) => r.cells.length)).toEqual([3, 3, 3]);
    expect(detectSeparator('Offices; all\nName\tCity\nAnn\tAshton\n')).toBe('\t');
    // A table with commas stays one, whatever else is in its cells.
    expect([
      'Name,Topics,City\nAnn,Glass;Wood,Ashton\nBen,Wood;Stone,Barrow, TX\n', 'Contacts, December 2026\nName,City\nAnn,Ashton\n', 'Name,Note\nAnn;x\n', 'Contacts, all\n\n',
    ].map(detectSeparator)).toEqual([',', ',', ',', ',']);
  });

  it('says what is wrong without quoting the file', async () => {
    await expect(read(csv('a,b', '"secret,1'))).rejects.toThrow('Row 2 of the file has a quotation mark that is never closed');
    await expect(read(csv('a,b'))).rejects.toThrow('no rows under its headings');
    await expect(read(new Uint8Array())).rejects.toThrow('empty');
    await expect(read(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0]))).rejects.toThrow('old .xls file');
  });
});

describe('Excel', () => {
  const cell = (at: string, value: string | number, attributes = ''): string => `<c r="${at}"${attributes}><v>${value}</v></c>`;

  it('reads texts, numbers, dates, percentages and yes/no', async () => {
    const shared = ['<si><t>Company</t></si>', '<si><r><t>Example </t></r><r><t xml:space="preserve">&amp; Sons</t></r><rPh><t>no</t></rPh></si>'];
    const sheet = `<row r="1">${cell('A1', 0, ' t="s"')}<c r="B1" t="inlineStr"><is><t>B</t></is></c>${'CDEFGH'.split('').map((l) => `<c r="${l}1" t="str"><v>${l}</v></c>`).join('')}</row>
      <row r="4">${cell('A4', 1, ' t="s"')}${cell('B4', '5.5555501E9')}${cell('C4', '0.0')}${cell('D4', 46374, ' s="1"')}${cell('E4', '46374.611111111109', ' s="2"')}${cell('F4', '8.5000000000000006E-3', ' s="3"')}${cell('G4', 1, ' t="b"')}${cell('H4', '1.5', ' s="4"')}</row>
      <row r="5"><c r="A5" s="1"/><c r="C5"/></row>
      <row r="6">${cell('B6', 7)}</row>`;
    const { rows, columns } = await read(workbook(sheet, shared));
    expect(columns).toEqual(['Company', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    expect(rows).toEqual([
      { number: 4, cells: ['Example & Sons', '5555550100', '0', '2026-12-18', '2026-12-18 14:40:00', '0.85%', 'TRUE', '1.5'] },
      { number: 6, cells: ['', '7'] },
    ]);
  });

  it('counts days from 1904 where the workbook does, and reads character escapes', async () => {
    const sheet = `<row r="1">${cell('A1', 'x', ' t="str"')}${cell('B1', 'y', ' t="str"')}</row><row r="2">${cell('A2', 44912, ' s="1"')}${cell('B2', 'a_x000D_b &#233;', ' t="str"')}</row>`;
    expect((await read(workbook(sheet, [], { date1904: true }))).rows[0]!.cells).toEqual(['2026-12-18', 'a\rb é']);
  });

  it('tells dates from numbers by their format', () => {
    expect(['yyyy-mm-dd', '[h]:mm', '0.0%', '#,##0;[Red]-#,##0', '"day" 0', 'General', '_($* #,##0.00_)'].map(kindOfFormat)).toEqual(['date', 'duration', 'percent', 'number', 'number', 'number', 'number']);
    expect(['h:mm', '[hh]:mm:ss;@', '[$-409][mm]:ss', '[s]', 'd [h]:mm', '[Red]h:mm'].map(kindOfFormat)).toEqual(['date', 'duration', 'duration', 'duration', 'date', 'date']);
  });

  it('reads a duration as hours, also more than 24 of them, and never as a day in 1900', async () => {
    const durations = [1.0625, 0.0625, 0, 4.4791666666666661, 0.99999999, 1234.5, -0.5];
    const sheet = `<row r="1">${cell('A1', 'Hours', ' t="str"')}</row>${durations.map((d, i) => `<row r="${i + 2}">${cell(`A${i + 2}`, d, ' s="4"')}</row>`).join('')}`;
    const { rows } = await read(workbook(sheet, [], { format: '[h]:mm' }));
    expect(rows.map((r) => r.cells[0])).toEqual(['25:30:00', '01:30:00', '00:00:00', '107:30:00', '24:00:00', '29628:00:00', '-0.5']);
  });

  it('refuses a file that ends early', async () => {
    const whole = workbook(`<row r="1">${cell('A1', 'x', ' t="str"')}</row><row r="2">${cell('A2', 1)}</row>`);
    await expect(read(whole.subarray(0, 200))).rejects.toThrow(/Excel/);
  });

  it('refuses parts that would fill the memory of the server', async () => {
    const rows = `<row r="1">${cell('A1', 'x', ' t="str"')}</row><row r="2">${cell('A2', 1)}</row>`;
    await expect(read(workbook(rows, [], { relations: ' '.repeat(11_000_000) }))).rejects.toMatchObject({ code: 'TOO_LARGE', message: expect.stringContaining('CSV') });
    await expect(read(workbook(rows, [`<si><t>${'x'.repeat(9_000_000)}</t></si>`]))).rejects.toMatchObject({ code: 'TOO_LARGE' });
  });

  it('is not kept busy by a million tags that are never closed', async () => {
    const open = '<c>'.repeat(1_000_000);
    const sheet = `<row r="1">${cell('A1', 'x', ' t="str"')}</row><row r="2">${cell('A2', 7)}${open}</row><row r="2"><c t="inlineStr">${'<rPh'.repeat(500_000)}${'<t>'.repeat(500_000)}</c>${cell('B9', 8)}</row>`;
    const { rows } = await read(workbook(sheet));
    expect(rows).toEqual([{ number: 2, cells: ['7'] }, { number: 3, cells: ['', '8'] }]);
  });
});

describe('a file that somebody made to hold up the server', () => {
  /** How long the reading took, and the longest time in which nothing else had a turn. */
  async function timed(bytes: Uint8Array): Promise<{ info?: TableInfo; why?: unknown; took: number; longest: number }> {
    const open = opened(bytes, 65_536);
    const start = performance.now();
    let [last, longest] = [start, 0];
    const look = (): void => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    };
    const timer = setInterval(look, 5);
    const read = async (): Promise<{ info?: TableInfo; why?: unknown }> => {
      const info = await inspectTable(open);
      for await (const _ of dataRows(open, info.source));
      return { info };
    };
    const found = await read().catch((why: unknown) => ({ why }));
    clearInterval(timer);
    look();
    return { ...found, took: performance.now() - start, longest };
  }
  const text = (at: string, value: string): string => `<c r="${at}" t="str"><v>${value}</v></c>`;
  const sheet = (rows: number, row: (n: number) => string): Uint8Array => workbook(`<row r="1">${text('A1', 'Company')}</row>${Array.from({ length: rows }, (_, i) => `<row r="${i + 2}">${row(i + 2)}</row>`).join('')}`);

  it('says at once that a file has too many columns', async () => {
    const headings = await timed(csv(Array(6_000).fill('a').join(','), '1'));
    expect(headings.why).toMatchObject({ code: 'TOO_LARGE', message: expect.stringContaining('something in column HVT. A file can have 1,000 columns at most') });
    expect(headings.took).toBeLessThan(3_000);
    const far = await timed(sheet(5_000, (n) => text(`XFD${n}`, 'x')));
    expect(far.why).toMatchObject({ code: 'TOO_LARGE', message: expect.stringContaining('Row 2 of the file has something in column XFD.') });
    expect(far.took).toBeLessThan(3_000);
  });

  it('numbers a thousand headings of the same words quickly, and never twice the same', async () => {
    const { info, took } = await timed(csv(['a (3)', ...Array<string>(998).fill('a'), 'A'].join(','), '1'));
    const names = info!.columns.map((c) => c.name);
    expect([names.length, new Set(names.map((n) => n.toLowerCase())).size]).toEqual([1_000, 1_000]);
    expect(names.slice(0, 4)).toEqual(['a (3)', 'a', 'a (2)', 'a (4)']);
    expect(took).toBeLessThan(3_000);
  });

  it('takes no notice of empty cells, however far out they are', async () => {
    const { info, took } = await timed(sheet(5_000, (n) => `${text(`A${n}`, 'x')}<c r="XFC${n}" s="1"/><c r="XFD${n}" t="str"><v> </v></c>`));
    expect(info).toMatchObject({ rowCount: 5_000, columns: [{ name: 'Company' }] });
    expect(took).toBeLessThan(5_000);
    const wide = await timed(csv('Company,City', `x,y${','.repeat(100_000)}`));
    expect(wide.info).toMatchObject({ rowCount: 1, columns: [{ name: 'Company' }, { name: 'City' }] });
  });

  it.each([
    ['CSV', () => csv(`a,b${'\n1,2'.repeat(400_000)}`)], ['Excel', () => sheet(150_000, (n) => text(`A${n}`, 'x'))], ['Excel with nothing in its rows', () => sheet(400_000, () => '')],
  ])('lets others have a turn while it reads a long file (%s)', async (_, bytes) => {
    expect((await timed(bytes())).longest).toBeLessThan(1_000);
  });
});

describe('cells', () => {
  const tidy = (name: string, type: FieldDef['type'], text: string): string => tidyCell({ object: 'Lead', name, label: name, type, custom: false, createable: true, updateable: true }, text);

  it('writes phones, states and countries one way', () => {
    expect(['5555550100', '5555550100.0', '1-555-555-0100', '+1 (555) 555-0100', '(555) 555-0100'].map((t) => tidy('Phone', 'phone', t))).toEqual(Array(5).fill('(555) 555-0100'));
    expect(['5555550100,1304', '555.555.0100 x1304', '555-555-0100 Ext. 1304'].map((t) => tidy('Company_Phone__c', 'phone', t))).toEqual(Array(3).fill('(555) 555-0100 ext. 1304'));
    expect(tidy('Phone', 'phone', '+44 20 5550 0100')).toBe('+44 20 5550 0100');
    expect(tidy('Phone_E164__c', 'string', '555-555-0100')).toBe('+15555550100');
    expect([tidy('State', 'string', 'il'), tidy('BillingState', 'string', 'Illinois'), tidy('State', 'string', 'Elsewhere')]).toEqual(['Illinois', 'Illinois', 'Elsewhere']);
    expect([tidy('Country', 'string', 'US'), tidy('Country', 'string', 'U.S.A.'), tidy('Country', 'string', 'CA'), tidy('Country', 'string', 'United States')]).toEqual(['United States', 'United States', 'Canada', 'United States']);
    expect([tidy('State', 'string', 'NEW YORK'), tidy('State', 'string', 'district of columbia')]).toEqual(['New York', 'District of Columbia']);
    expect([tidy('PostalCode', 'string', '60540.0'), tidy('Company', 'string', "'=1+1")]).toEqual(['60540', '=1+1']);
  });

  it('takes a zero for no phone, and only there', () => {
    expect(['0', '0.0'].flatMap((t) => [tidy('Phone', 'phone', t), tidy('Phone_E164__c', 'string', t)])).toEqual(Array(4).fill(''));
    expect([tidy('Deal_Number__c', 'string', '0'), tidy('Deal_Number__c', 'string', '001'), tidy('Ref__c', 'string', '12-3456789')]).toEqual(['0', '001', '12-3456789']);
    expect(tidy('Phone', 'phone', '+155555501001304')).toBe('(555) 555-0100 ext. 1304');
  });

  it('reads amounts as accounting formats write them', () => {
    const amounts = { '($1,200)': '-1,200', '$(1,250.00)': '-1,250.00', '$ 1,250': '1,250', '-$5': '-5', '$-': '0', ' $ -   ': '0', 1250.5: '1250.5' };
    expect(Object.keys(amounts).map((t) => tidy('Fee__c', 'currency', t))).toEqual(Object.values(amounts));
    expect(tidy('Rate__c', 'percent', '(8.5%)')).toBe('-8.5');
    // Not amounts: the field refuses them and the person sees which row it was.
    for (const wrong of ['-', '(5', '12 5', 'n/a', '1,5', '12,34', '0,99', '1234,50', '$1,5', '5%', '(8.5%)']) expect(tidy('Fee__c', 'currency', wrong)).toBe(wrong);
  });

  it('reads an amount with the sign of the chosen currency', () => {
    try {
      chooseCurrency('EUR');
      expect(['€ 5.25', '€1,250.00', '-€5', '(€1,200)', '$7'].map((t) => tidy('Fee__c', 'currency', t))).toEqual(['5.25', '1,250.00', '-5', '-1,200', '7']);
      expect(tidy('Fee__c', 'currency', '€1,5')).toBe('€1,5');
      chooseCurrency('CHF');
      expect(tidy('Fee__c', 'currency', 'CHF 1,250.00')).toBe('1,250.00');
    } finally {
      chooseCurrency(null);
    }
  });

  it('reads checkboxes and years of two digits', () => {
    expect(['1.0', 'x', 'X', 't', '0.0', 'f', 'Yes'].map((t) => tidy('DoNotCall', 'boolean', t))).toEqual(['true', 'true', 'true', 'true', 'false', 'false', 'Yes']);
    expect(['7/1/60', '7/1/99', '7/1/00', '7-1-59', '7/1/2026'].map((t) => tidy('Retry_After__c', 'date', t))).toEqual(['7/1/1960', '7/1/1999', '7/1/2000', '7-1-2059', '7/1/2026']);
    expect(tidy('Visit_At__c', 'datetime', '12/18/26 2:40 PM')).toBe('12/18/2026 2:40 PM');
  });

  it('gives a US ZIP code its first zero back, but no foreign one', () => {
    const fields = ['PostalCode', 'State', 'Country', 'MailingPostalCode'].map((name, index) => ({ index, field: { object: 'Lead', name, label: name, type: 'string', custom: false, createable: true, updateable: true } as FieldDef }));
    const codes = (...cells: string[]) => { const { PostalCode, MailingPostalCode } = tidyRow(fields, cells); return [PostalCode, MailingPostalCode]; };
    expect(codes('2134.0', '', 'USA', '60540')).toEqual(['02134', '60540']);
    expect(codes('7030-1234', 'NJ', '', '')).toEqual(['07030-1234', '']);
    expect(codes('1050', '', 'Belgium', '')).toEqual(['1050', '']);
    // Neither a country nor a state of the United States says that a digit is missing.
    expect(codes('8001', '', '', '1050')).toEqual(['8001', '1050']);
    expect(codes('8001', 'Zurich', '', '')).toEqual(['8001', '']);
  });
});
