import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableFile } from '../../src/import-export/index.js';
import { dataRows, inspectTable } from '../../src/import-export/read/table.js';
import { parseInstant } from '../../src/records/query/dates.js';
import { lead } from '../support/platform.js';
import { bytesOf, kit, previewed, ref, type Kit } from './support.js';

const file = (iso: readonly string[], format: 'csv' | 'xlsx', timeZone: string) =>
  bytesOf(tableFile({ name: 'Times', columns: [{ label: 'At', type: 'datetime' }], rows: (async function* () { for (const at of iso) yield { cells: [at] }; })() }, format, timeZone));

async function cellsOf(bytes: Uint8Array): Promise<string[]> {
  const open = async function* () { yield bytes; };
  const texts: string[] = [];
  for await (const row of dataRows(open, (await inspectTable(open)).source)) texts.push(row.cells[0]!);
  return texts;
}

const [FIRST, SECOND, AFTER] = ['2026-11-01T06:30:00.000Z', '2026-11-01T07:30:00.000Z', '2026-11-01T08:00:00.000Z'];

describe('the hour that comes twice in autumn', () => {
  it('has the name of the time behind the second one only, in both kinds of file', async () => {
    const times = [FIRST, SECOND, AFTER, '2026-12-18T20:40:00.000Z'];
    expect(await cellsOf(await file(times, 'csv', 'America/Chicago'))).toEqual(['11/1/2026 1:30 AM', '11/1/2026 1:30 AM CST', '11/1/2026 2:00 AM', '12/18/2026 2:40 PM']);
    const book = await file(times, 'xlsx', 'America/Chicago');
    expect(await cellsOf(book)).toEqual(['2026-11-01 01:30:00', '2026-11-01 01:30:00 CST', '2026-11-01 02:00:00', '2026-12-18 14:40:00']);
    // Still a date for Excel, in a format of its own. A file without such an hour has none.
    const parts = unzipSync(book);
    expect(strFromU8(parts['xl/worksheets/sheet1.xml']!)).toMatch(/<c r="A3" s="22"><v>46327\.0625<\/v><\/c>/);
    expect(strFromU8(parts['xl/styles.xml']!)).toContain('formatCode="m/d/yyyy h:mm AM/PM &quot;CST&quot;"');
    expect(strFromU8(unzipSync(await file([FIRST, AFTER], 'xlsx', 'America/Chicago'))['xl/styles.xml']!)).not.toContain('CST');
    // As Excel writes the format when it saves the file again.
    const saved = zipSync({ ...parts, 'xl/styles.xml': strToU8(strFromU8(parts['xl/styles.xml']!).replace('m/d/yyyy h:mm AM/PM &quot;CST&quot;', 'm/d/yyyy\\ h:mm\\ AM/PM\\ &quot;CST&quot;')) });
    expect((await cellsOf(saved))[1]).toBe('2026-11-01 01:30:00 CST');
  });

  it('comes back as the same moment from every zone, and so does every other quarter of an hour of that day', async () => {
    const zones = ['America/Chicago', 'Europe/Berlin', 'Europe/London', 'America/St_Johns', 'America/Havana', 'Australia/Adelaide', 'Australia/Lord_Howe', 'Africa/Casablanca', 'Antarctica/Troll', 'America/Santiago', 'Asia/Kolkata', 'UTC'];
    // The nights of 2026 in which the clocks go back somewhere, and one in spring.
    const nights = ['2026-02-14', '2026-03-08', '2026-03-21', '2026-04-04', '2026-10-24', '2026-11-01'];
    const times = nights.flatMap((night) => Array.from({ length: 36 * 4 }, (_, i) => new Date(Date.parse(`${night}T00:00:00Z`) + i * 900_000).toISOString()));
    for (const zone of zones) {
      for (const format of ['csv', 'xlsx'] as const) {
        const back = (await cellsOf(await file(times, format, zone))).map((text) => parseInstant(text, zone)?.toISOString() ?? text);
        expect(back.filter((at, i) => at !== times[i]), `${zone} ${format}`).toEqual([]);
      }
    }
  });

  it('is read by the name of the time, which has to be right', () => {
    const at = (text: string, zone = 'America/Chicago') => parseInstant(text, zone)?.toISOString() ?? null;
    expect([at('11/1/2026 1:30 AM'), at('11/1/2026 1:30 AM CDT'), at('11/1/2026 1:30 AM CST'), at('2026-11-01 01:30 GMT-6')]).toEqual([FIRST, FIRST, SECOND, SECOND]);
    expect([at('10/25/2026 2:30 AM GMT+1', 'Europe/Berlin'), at('10/25/2026 2:30 AM GMT+2', 'Europe/Berlin')]).toEqual(['2026-10-25T01:30:00.000Z', '2026-10-25T00:30:00.000Z']);
    // In summer nobody there has winter time; other names, a day alone and a time that spring skips are refused as before.
    for (const wrong of ['7/1/2026 1:30 AM CST', '11/1/2026 1:30 AM EST', '11/1/2026 CST', '3/8/2026 2:30 AM CST', '11/1/2026 1:30 AM soon']) expect([wrong, at(wrong)]).toEqual([wrong, null]);
    expect(at('12/18/2026 2:40 PM')).toBe('2026-12-18T20:40:00.000Z');
  });
});

describe('an export that is imported again', () => {
  let k: Kit;
  beforeAll(async () => { k = await kit(); });
  afterAll(() => k.db.close());

  it('changes no time, also in that hour', async () => {
    await k.records.saveMany(k.ctx(), 'Lead', [FIRST, SECOND, AFTER].map((Visit_At__c, i) => ({ values: lead(`Night ${i}`, { Ref__c: ref(i), Visit_At__c }) })));
    for (const format of ['csv', 'xlsx'] as const) {
      const { id } = await k.data.exports.start(k.ctx(), { source: { object: 'Lead', spec: { object: 'Lead', fields: [] } }, columns: ['Ref__c', 'Visit_At__c'], format });
      await k.data.exports.finished(id);
      const again = await previewed(k, await bytesOf((await k.data.exports.file(k.ctx(), id)).content), { mode: 'update', matchField: 'Ref__c' });
      expect(again.counts, format).toMatchObject({ unchanged: 3, update: 0, failed: 0 });
    }
  });
});
