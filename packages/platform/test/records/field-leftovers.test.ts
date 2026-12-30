import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/contracts.js';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

/** What stays of a field when it gets another type, another name, or goes; the person of these tests is in Chicago. */
let p: TestPlatform;
let id: string;
beforeAll(async () => {
  p = await testPlatform();
  id = (await p.records.create(p.ctx(), 'Lead', lead('First Co'))).id;
  // The numbers go by the time a record was made, so the first one is the oldest.
  p.clock.now = new Date(p.clock.now.getTime() + 60_000);
});
afterAll(() => p.db.close());

const add = (name: string, body: JsonObject, object = 'Lead') => p.schema.createField(p.ctx('builder'), { object, name, label: name.replace(/__c$/, ''), body });
const edit = async (name: string, body: JsonObject, confirmDataLoss = true) => {
  const { label, version } = (await p.designs.get(p.ctx(), { kind: 'field', name: `Lead.${name}` }))!;
  return p.schema.updateField(p.ctx('builder'), { object: 'Lead', name, label, body, baseVersion: version, confirmDataLoss });
};
const rename = (from: string, to: string) => p.designs.rename(p.ctx('builder'), { kind: 'field', name: `Lead.${from}` }, { name: `Lead.${to}` });
const remove = (name: string) => p.schema.deleteField(p.ctx('builder'), 'Lead', name);
const erase = async (name: string) => p.schema.eraseField(p.ctx('builder'), (await remove(name)).id);
const value = async (field: string, of = id) => (await p.records.get(p.ctx(), 'Lead', of))!.values[field];
const set = (values: JsonObject) => p.records.update(p.ctx(), 'Lead', id, values as never);
const sequences = async () => (await p.db.query<{ relname: string }>("SELECT relname FROM pg_class WHERE relkind = 'S' AND relname LIKE 'seq_%'")).rows.map((r) => r.relname);

describe('a day', () => {
  it('stays the same day when a date gets a time', async () => {
    await add('Signed__c', { type: 'Date' });
    await set({ Signed__c: '2026-01-15' });
    await edit('Signed__c', { type: 'DateTime' });
    expect(await value('Signed__c')).toBe('2026-01-15T06:00:00.000Z');
  });
  it('is the day on the clock of the person when a time is cut off', async () => {
    await add('Met__c', { type: 'DateTime' });
    await set({ Met__c: '2026-07-16T02:00:00.000Z' });
    await edit('Met__c', { type: 'Date' });
    expect(await value('Met__c')).toBe('2026-07-15');
  });
  it('written as text becomes midnight of the person, and a text with a time keeps its moment', async () => {
    const other = (await p.records.create(p.ctx(), 'Lead', lead('Text Co'))).id;
    await add('Said__c', { type: 'Text', length: 80 });
    await set({ Said__c: '2026-07-04' });
    await p.records.update(p.ctx(), 'Lead', other, { Said__c: '2026-07-04T15:00:00.000Z' });
    await edit('Said__c', { type: 'DateTime' });
    expect([await value('Said__c'), await value('Said__c', other)]).toEqual(['2026-07-04T05:00:00.000Z', '2026-07-04T15:00:00.000Z']);
  });
});

describe('an auto number', () => {
  const auto = (startingNumber: number): JsonObject => ({ type: 'AutoNumber', displayFormat: 'N-{0000}', startingNumber });

  it('starts anew under a name that a deleted field had, and leaves nothing behind when it is erased', async () => {
    await add('No__c', auto(1));
    await remove('No__c');
    await add('No__c', auto(500));
    expect(await value('No__c')).toBe('N-0500');
    await erase('No__c');
    for (const { id: gone } of await p.schema.deletedFields(p.ctx('builder'), 'Lead')) await p.schema.eraseField(p.ctx('builder'), gone);
    expect(await sequences()).toEqual([]);
  });
  it('can get the name of a field that is gone, also when that left its numbering behind', async () => {
    await p.db.query('CREATE SEQUENCE seq_o_lead_old__c');
    await add('Now__c', auto(7));
    await rename('Now__c', 'Old__c');
    expect(await value('Old__c')).toBe('N-0007');
    expect((await p.records.create(p.ctx(), 'Lead', lead('Next Co'))).values['Old__c']).not.toBe('N-0001');
  });
  it('starts anew also when the field that had the name before left its numbering behind', async () => {
    await p.db.query('CREATE SEQUENCE seq_o_lead_fresh__c START 900');
    await add('Fresh__c', auto(3));
    expect(await value('Fresh__c')).toBe('N-0003');
  });
  it('that comes back numbers the records that were made without it', async () => {
    await add('Back__c', auto(1));
    const gone = await remove('Back__c');
    const between = (await p.records.create(p.ctx(), 'Lead', lead('Between Co'))).id;
    await p.schema.undeleteField(p.ctx('builder'), gone.id);
    expect(await value('Back__c', between)).toMatch(/^N-\d{4}$/);
    expect(await value('Back__c', between)).not.toBe(await value('Back__c'));
  });
});

describe('a new API name', () => {
  it('goes along in the history of the records, which an erased field leaves', async () => {
    await add('Color__c', { type: 'Text', length: 40, trackHistory: true });
    await set({ Color__c: 'red' });
    await rename('Color__c', 'Paint__c');
    const fields = async () => (await p.records.history(p.ctx(), 'Lead', id)).map((h) => h.field).filter((f) => f === 'Color__c' || f === 'Paint__c');
    expect(await fields()).toEqual(['Paint__c']);
    await erase('Paint__c');
    expect(await fields()).toEqual([]);
  });
  it('does not lose the link to a record that is in the recycle bin', async () => {
    const zone = (await p.records.create(p.ctx(), 'Zone__c', { Name: 'North' })).id;
    await add('Place__c', { type: 'Lookup', referenceTo: 'Zone__c' });
    await set({ Place__c: zone });
    await p.records.remove(p.ctx(), 'Zone__c', zone);
    await rename('Place__c', 'Spot__c');
    await p.records.undelete(p.ctx(), 'Zone__c', zone);
    expect(await value('Spot__c')).toBe(zone);
  });
});

it('a text reads the same when it becomes rich text, and rich text loses its marks, which is said first', async () => {
  await add('Words__c', { type: 'TextArea' });
  await set({ Words__c: 'Price < 5 & > 2\nsecond <img src=x onerror=alert(1)>' });
  await edit('Words__c', { type: 'Html', length: 32768 });
  expect(await value('Words__c')).toBe('Price &lt; 5 &amp; &gt; 2<br>second &lt;img src=x onerror=alert(1)&gt;');
  await set({ Words__c: '<p>One <b>two</b> &amp; &lt;three&gt;</p><p>It&#39;s four</p>' });
  const back: JsonObject = { type: 'LongTextArea', length: 32768 };
  expect(await p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Words__c', body: back })).toMatchObject({ lost: 1, warning: '1 record would lose bold text, the addresses of links or other formatting. The words stay.' });
  await edit('Words__c', back);
  expect(await value('Words__c')).toBe("One two & <three>\nIt's four");
  await edit('Words__c', { type: 'Html', length: 32768 });
  await set({ Words__c: '<p>A picture <img src="data:image/png;base64,AAAA"></p>' });
  expect(await p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Words__c', body: back })).toMatchObject({ lost: 1 });
});

it('rich text keeps every letter that is written as a name or a number when it becomes plain text', async () => {
  await add('Call__c', { type: 'Html', length: 32768 });
  await set({ Call__c: '<p>Call <b>Bob</b> &amp; Ann &ndash; 5&nbsp;pm &eacute;&Eacute; &#8217; &#x2019; &copy; &hellip; &amp;lt; &#38;lt; &unknown; &#0;</p>' });
  await edit('Call__c', { type: 'LongTextArea', length: 32768 });
  expect(await value('Call__c')).toBe('Call Bob & Ann \u2013 5 pm \u00e9\u00c9 \u2019 \u2019 \u00a9 \u2026 &lt; &lt; &unknown; &#0;');
});

it('a text that becomes an e-mail address says how many are none', async () => {
  await add('Mail__c', { type: 'Text', length: 80 });
  const plan = () => p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Mail__c', body: { type: 'Email' } });
  await set({ Mail__c: 'ann@example.com' });
  expect((await plan()).warning).toBeUndefined();
  await set({ Mail__c: 'not an address' });
  expect(await plan()).toMatchObject({ lost: 0, warning: '1 record has a text that is no e-mail address. It stays as it is.' });
  await expect(edit('Mail__c', { type: 'Email' }, false)).rejects.toMatchObject({ code: 'NEEDS_CONFIRMATION' });
});

it('a lookup with values can not point to another kind of record', async () => {
  const zone = (await p.records.create(p.ctx(), 'Zone__c', { Name: 'South' })).id;
  await add('Area__c', { type: 'Lookup', referenceTo: 'Zone__c' });
  await edit('Area__c', { type: 'Lookup', referenceTo: 'Account' });
  await edit('Area__c', { type: 'Lookup', referenceTo: 'Zone__c' });
  await set({ Area__c: zone });
  await expect(edit('Area__c', { type: 'Lookup', referenceTo: 'Account' })).rejects.toMatchObject({ code: 'INVALID', message: expect.stringContaining('1 record has a value') });
  expect(await value('Area__c')).toBe(zone);

  // Its record is in the recycle bin: the link would not come back, and a person is asked first.
  await p.records.remove(p.ctx(), 'Zone__c', zone);
  const other: JsonObject = { type: 'Lookup', referenceTo: 'Account' };
  const said = "1 record had a value in this field that is in the recycle bin now. It won't come back into this field.";
  expect(await p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Area__c', body: other })).toMatchObject({ lost: 1, warning: said });
  await expect(edit('Area__c', other, false)).rejects.toMatchObject({ code: 'NEEDS_CONFIRMATION', message: said });
  await edit('Area__c', other);
  expect((await p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Area__c', body: { type: 'Lookup', referenceTo: 'Zone__c' } })).warning).toBeUndefined();
  await p.records.undelete(p.ctx(), 'Zone__c', zone);
  expect(await value('Area__c')).toBeNull();
});

it('another type names the lists and reports that were made for the old one', async () => {
  await add('Size__c', { type: 'Number', precision: 10, scale: 0 });
  const list = (name: string, body: JsonObject) => p.designs.save(p.ctx('builder'), { kind: 'listView', name: `Lead.${name}`, label: name, body: { columns: ['Size__c'], filterScope: 'Everything', ...body }, baseVersion: null });
  await list('Big ones', { filters: [{ field: 'Size__c', operation: 'greaterThan', value: '10' }] });
  await list('Only shown', {});
  const change = (type: string) => p.schema.previewFieldChange(p.ctx('builder'), { object: 'Lead', name: 'Size__c', body: { type, length: 80 } });
  const { warning } = await change('Text');
  expect(warning).toContain('"Big ones"');
  expect(warning).not.toContain('Only shown');
  expect((await change('Currency')).warning).toBeUndefined();
});

it('an object can have the name of one that came with the program', async () => {
  await p.designs.save(p.ctx('builder'), { kind: 'page', name: 'Zone_Record_Page', label: 'Zone', body: { type: 'RecordPage', sobjectType: 'Zone__c' }, baseVersion: null });
  await p.designs.save(p.ctx('builder'), { kind: 'page', name: 'Lead_Record_Page', label: 'Lead', body: { type: 'RecordPage', sobjectType: 'Lead' }, baseVersion: null });
  await p.schema.createObject(p.ctx('builder'), { name: 'Lead__c', label: 'Dog Lead', pluralLabel: 'Dog Leads', nameField: { type: 'Text', label: 'Name' } });
  expect((await p.designs.getActive(p.ctx(), { kind: 'page', name: 'Lead_Record_Page_2' }))?.body).toMatchObject({ sobjectType: 'Lead__c' });
});

it('looks for a free key prefix only when no other design change is under way', async () => {
  const asked: string[] = [];
  const db = { ...p.db, transaction: ((work, options) => p.db.transaction((tx) => work({ ...tx, query: ((sql, params) => { asked.push(sql); return tx.query(sql, params); }) as typeof tx.query }), options)) as typeof p.db.transaction };
  await p.schema.createObject({ ...p.ctx('builder'), db }, { name: 'Kite__c', label: 'Kite', pluralLabel: 'Kites', nameField: { type: 'Text', label: 'Name' } });
  expect(asked[0]).toContain('pg_advisory_xact_lock(4015501)');
});

it('a copy has its own label inside too', async () => {
  await add('Shade__c', { type: 'Text', length: 40, label: 'Shade' });
  const copy = await p.designs.clone(p.ctx('builder'), { kind: 'field', name: 'Lead.Shade__c' }, { name: 'Lead.Tint__c', label: 'Tint' });
  expect(copy.body['label']).toBe('Tint');
  await expect(p.designs.clone(p.ctx('builder'), { kind: 'object', name: 'Zone__c' }, { name: 'Area__c', label: 'Area' })).rejects.toMatchObject({ message: "An object can't be cloned. Make a new object." });
});

it('an app has a name that can stand in an address', async () => {
  const app = (name: string) => p.designs.save(p.ctx('builder'), { kind: 'app', name, label: 'My Tools', body: { label: 'My Tools', tabs: [] }, baseVersion: null });
  for (const name of ['My Tools', 'a/b', 'Werkzeugkästen', '..', `X${'x'.repeat(80)}`]) await expect(app(name), name).rejects.toMatchObject({ code: 'INVALID' });
  await app('My_Tools');
  await expect(p.designs.rename(p.ctx('builder'), { kind: 'app', name: 'My_Tools' }, { name: 'My Tools' })).rejects.toMatchObject({ code: 'INVALID' });
});
