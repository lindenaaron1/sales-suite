import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RecordValues, SaveHook } from '../../src/contracts.js';
import { checkPlan } from '../../src/import-export/imports/plan.js';
import { RowPlanner } from '../../src/import-export/imports/rows.js';
import { readBackup, type CleanUpdate } from '../../src/import-export/index.js';
import { MEMBER, OWNER, person } from '../support/platform.js';
import { byRef, csv, ref, imported, kit, leads, plan, previewed, resultLines, testLeads, undone, workbook, type Kit } from './support.js';

const NOTE = 'A task of the automation';
const seenWithin: unknown[] = [];

/** Stands for automations: they fill fields before the save, save the record once more after it, make a task, and one fails as a database does. */
const automation: SaveHook = {
  name: 'Test automation',
  async beforeSave(_ctx, { object, record: { values } }) {
    if (object !== 'Lead') return;
    if (values['Company'] === 'Same business') values['Ref__c'] = '12-7770001';
    if (values['Company'] === 'Stubborn') values['Website'] = 'https://example.com/kept';
  },
  async afterSave(ctx, { object, old, record }) {
    if (object === 'Task' && record.values['Subject'] === NOTE) seenWithin.push([ctx.source, ctx.within, ctx.dryRun ?? false]);
    if (object !== 'Lead') return;
    if (record.values['City'] === 'Broken City') throw new Error('value "Broken City" violates a rule of the table');
    if (record.values['Website'] === 'https://example.com/noted' && old?.values['Website'] !== 'https://example.com/noted') {
      await k.records.create({ ...ctx, source: 'automation' }, 'Task', { Subject: NOTE });
    }
    if (record.values['City'] !== 'Echo City' || old?.values['City'] === 'Echo City') return;
    await k.records.update(ctx, 'Lead', record.id, { Street: 'Filled by an automation', Attempts__c: 7 });
  },
};

let k: Kit;
beforeAll(async () => { k = await kit({}, { hooks: [automation] }); });
afterAll(async () => { await k.db.close(); });

const messages = (error: unknown): string => String((error as Error).message);

describe('imports from start to end', () => {
  it('1: adds 25 leads, as the preview said', async () => {
    const before = await previewed(k, testLeads());
    expect(before).toMatchObject({ status: 'previewed', rowCount: 25, counts: { create: 25, update: 0, unchanged: 0, skipped: 0, failed: 0 }, canUndo: false, warnings: [], needsConfirmation: [] });
    expect(before.preview).toHaveLength(10);
    expect(before.preview![0]!.fields).toContainEqual({ name: 'Phone', label: 'Phone', from: null, to: '(555) 555-0100' });
    expect(await k.records.count(k.ctx(), { object: 'Lead', fields: [] })).toBe(0);

    await k.data.imports.run(k.ctx(), before.id);
    await k.data.imports.finished(before.id);
    const after = await k.data.imports.get(k.ctx(), before.id);
    expect(after).toMatchObject({ status: 'done', progress: 100, counts: before.counts, canUndo: true, problems: [], cancelled: false, runBy: OWNER });
    const lines = await resultLines(k, before.id);
    expect(lines[0]).toBe('Company,Last Name,Ref,Phone,City,State/Province,Deal Size,Result,Record ID,Error');
    expect(lines.slice(1).filter((l) => /,Created,00Q\w{15},$/.test(l))).toHaveLength(25);
    expect((await leads(k, ['Company', 'State', 'Deal_Size__c', 'Status', 'OwnerId'])).get(ref(3))).toMatchObject({ Company: 'Example Widgets 3, LLC', State: 'Illinois', Deal_Size__c: 1_250_000, Status: 'New', OwnerId: OWNER });
  });

  it('2 and 5: updates by Ref, keeps values under blank cells, backs up first, and undoes it all', async () => {
    const fields = ['Company', 'City', 'Phone', 'Deal_Size__c'];
    const old = await leads(k, fields);
    const rows = Array.from({ length: 25 }, (_, i) => `${ref(i)},${i % 2 ? '' : 'Ashton'},${i % 5 ? '' : '900000'}`);
    const done = await imported(k, csv('Ref,City,Deal Size', ...rows), byRef);
    expect(done.counts).toEqual({ create: 0, update: 15, unchanged: 10, skipped: 0, failed: 0 });
    const now = await leads(k, fields);
    expect(now.get(ref(0))).toMatchObject({ City: 'Ashton', Deal_Size__c: 900_000 });
    expect(now.get(ref(5))).toMatchObject({ City: 'Northfield', Deal_Size__c: 900_000 });
    expect(now.get(ref(1))).toEqual(old.get(ref(1)));

    const { rows: [backup] } = await k.db.query<{ backup: { key: string; records: number; readBackAt: string }; started_at: string }>('SELECT backup, started_at FROM crm_imports WHERE id = $1', [done.id]);
    expect(backup!.backup).toMatchObject({ records: 25, readBackAt: expect.any(String) });
    const kept = new Map<unknown, unknown>();
    for await (const record of readBackup(k.files, backup!.backup.key)) kept.set(record.values['Ref__c'], record.values['City']);
    expect(kept.size).toBe(25);
    expect(kept.get(ref(0))).toBe('Northfield');

    const back = await undone(k, done.id);
    expect(back).toMatchObject({ status: 'undone', undo: { restored: 15, removed: 0, leftAlone: 0 }, canUndo: false, problems: [] });
    expect(await leads(k, fields)).toEqual(old);
    expect((await resultLines(k, done.id))[1]).toMatch(/,Updated,00Q\w{15},,Put back$/);
  });

  it('3: a row that breaks a rule fails with its message and the others are saved', async () => {
    const id = String((await leads(k, [])).get(ref(1))!['Id']);
    await k.records.update(k.ctx(), 'Lead', id, { HasOptedOutOfEmail: true });
    const file = csv('Ref,City,E-mail Opt Out,Lead Status', `${ref(0)},Elton,,`, `${ref(1)},Elton,No,`, `${ref(2)},Elton,,Visit planned`, '99-9999999,Elton,,', `${ref(3)},Elton,,`);
    const mapping = plan({ Ref: 'Ref__c', City: 'City', 'E-mail Opt Out': 'HasOptedOutOfEmail', 'Lead Status': 'Status' }).mapping;
    const before = await previewed(k, file, { ...byRef, mapping });
    expect(before.needsConfirmation!.map((f) => f.name)).toEqual(['HasOptedOutOfEmail', 'Status']);
    await expect(k.data.imports.run(k.ctx(), before.id, { confirmed: ['HasOptedOutOfEmail'] })).rejects.toThrow('This import changes Lead Status');

    const done = await imported(k, file, { ...byRef, mapping }, ['HasOptedOutOfEmail', 'Status']);
    expect(done.counts).toEqual(before.counts);
    expect(done.counts).toMatchObject({ update: 2, failed: 3 });
    expect(done.problems).toEqual([
      { row: 3, message: "E-mail Opt Out can't be turned off by an import" },
      { row: 4, message: 'Pick a date and time for the visit.' },
      { row: 5, message: 'No lead has this Ref, so nothing was changed' },
    ]);
    const now = await leads(k, ['City', 'HasOptedOutOfEmail']);
    expect([0, 1, 2, 3].map((n) => now.get(ref(n))!['City'])).toEqual(['Elton', 'Northfield', 'Northfield', 'Elton']);
    expect(now.get(ref(1))!['HasOptedOutOfEmail']).toBe(true);
    const failed = await resultLines(k, done.id, 'failed');
    expect(failed).toHaveLength(4);
    expect(failed[1]).toContain(`${ref(1)},Elton,No,,Failed`);
    expect(await resultLines(k, done.id, 'succeeded')).toHaveLength(3);
  });

  it('4: "Fill only empty fields" leaves every filled value alone', async () => {
    const done = await imported(k, csv('Ref,City,Website', `${ref(4)},Jasper,https://example.com`, `${ref(5)},Jasper,`), { ...byRef, fillOnly: true });
    expect(done.counts).toMatchObject({ update: 1, unchanged: 1 });
    expect((await leads(k, ['City', 'Website'])).get(ref(4))).toMatchObject({ City: 'Northfield', Website: 'https://example.com' });
  });

  it('8: undoing the first load removes only what nobody touched since', async () => {
    const more = await imported(k, csv('Company,Last Name,Ref', `Sample One,Tester,${ref(101)}`, `Sample Two,Tester,${ref(102)}`, `Sample Three,Tester,${ref(103)}`));
    const now = await leads(k, []);
    await k.records.update(k.ctx(), 'Lead', String(now.get(ref(102))!['Id']), { City: 'Luton' });
    await k.records.create(k.ctx(), 'Task', { Subject: 'Call', WhoId: now.get(ref(103))!['Id']! });
    const back = await undone(k, more.id);
    expect(back.undo).toEqual({ restored: 0, removed: 1, leftAlone: 2 });
    expect(back.problems.map((p) => p.message)).toEqual(['This record was changed after the import, so it was left as it is', 'Something was added to this record after the import, so it was left as it is']);
    const left = await leads(k, []);
    expect([101, 102, 103].map((n) => left.has(ref(n)))).toEqual([false, true, true]);
    expect((await k.records.recycleBin(k.ctx(), { object: 'Lead' })).items).toHaveLength(1);
  });

  it('undoing a load deletes its records together, and still leaves what somebody touched, in every batch', async () => {
    const file = csv('Company,Last Name,Ref', ...Array.from({ length: 230 }, (_, i) => `Load ${i},Tester,${ref(5000 + i)}`));
    const { id } = await imported(k, file);
    const now = await leads(k, []);
    for (const n of [5000, 5150]) await k.records.update(k.ctx(), 'Lead', String(now.get(ref(n))!['Id']), { City: 'Luton' });
    await k.records.create(k.ctx(), 'Task', { Subject: 'Call', WhoId: now.get(ref(5229))!['Id']! });
    const [together, alone] = [vi.spyOn(k.records, 'removeMany'), vi.spyOn(k.records, 'remove')];
    try {
      const back = await undone(k, id);
      expect(back).toMatchObject({ status: 'undone', undo: { restored: 0, removed: 227, leftAlone: 3 } });
      expect(back.problems.map((p) => p.row)).toEqual([2, 152, 231]);
      expect(together.mock.calls.map(([, object, ids]) => [object, ids.length])).toEqual([['Lead', 98], ['Lead', 100], ['Lead', 29]]);
      expect(alone).not.toHaveBeenCalled();
    } finally {
      together.mockRestore();
      alone.mockRestore();
    }
    const left = await leads(k, ['City']);
    expect([5000, 5001, 5150, 5229].map((n) => left.has(ref(n)))).toEqual([true, false, true, true]);
    expect((await k.records.recycleBin(k.ctx(), { object: 'Lead', limit: 1000 })).items.filter((i) => i.name?.includes('Tester')).length).toBeGreaterThanOrEqual(227);
  });
});

describe('choices', () => {
  it('adds and updates in one import, with an owner, a lead source and a campaign', async () => {
    const campaign = await k.records.create(k.ctx(), 'Campaign', { Name: 'Made-up campaign' });
    const file = csv('Ref,Company,Last Name,City', `${ref(0)},,,Gilroy`, `${ref(200)},New Example,Tester,Belmont`, `${ref(1)},,,Northfield`);
    const done = await imported(k, file, { mode: 'upsert', matchField: 'Ref__c', ownerId: MEMBER, leadSource: 'Web', campaignId: campaign.id });
    expect(done.counts).toMatchObject({ create: 1, update: 1, unchanged: 1 });
    const now = await leads(k, ['OwnerId', 'LeadSource', 'City']);
    expect(now.get(ref(200))).toMatchObject({ OwnerId: MEMBER, LeadSource: 'Web' });
    expect(now.get(ref(0))).toMatchObject({ OwnerId: OWNER, LeadSource: null, City: 'Gilroy' });
    const members = { object: 'CampaignMember', fields: ['LeadId'], filters: [{ field: 'CampaignId', operator: 'equals', value: campaign.id }] } as const;
    expect(await k.records.count(k.ctx(), members)).toBe(3);
    expect((await undone(k, done.id)).undo).toMatchObject({ removed: 1, leftAlone: 0 });
    expect(await k.records.count(k.ctx(), members)).toBe(0);
  });

  it('blank cells clear a field only when asked, and never E-mail Opt Out', async () => {
    const mapping = plan({ Ref: 'Ref__c', Website: 'Website', STOP: 'HasOptedOutOfEmail' }).mapping;
    await k.records.update(k.ctx(), 'Lead', String((await leads(k, [])).get(ref(4))!['Id']), { HasOptedOutOfEmail: true });
    await imported(k, csv('Ref,Website,STOP', `${ref(4)},,`), { ...byRef, mapping, blankClears: true }, ['HasOptedOutOfEmail']);
    expect((await leads(k, ['Website', 'HasOptedOutOfEmail'])).get(ref(4))).toMatchObject({ Website: null, HasOptedOutOfEmail: true });
  });

  it('undoing an import that set E-mail Opt Out leaves it on', async () => {
    const mapping = plan({ Ref: 'Ref__c', City: 'City', STOP: 'HasOptedOutOfEmail' }).mapping;
    const done = await imported(k, csv('Ref,City,STOP', `${ref(6)},Elton,Yes`), { ...byRef, mapping }, ['HasOptedOutOfEmail']);
    expect((await undone(k, done.id)).undo!.restored).toBe(1);
    expect((await leads(k, ['City', 'HasOptedOutOfEmail'])).get(ref(6))).toMatchObject({ City: 'Northfield', HasOptedOutOfEmail: true });
    expect((await resultLines(k, done.id))[1]).toContain('except E-mail Opt Out');
  });

  it('finds lookups by name, and refuses rows that repeat, match nothing to match on, or match twice', async () => {
    for (const [name, code] of [['Clifton', true], ['Twice', true], ['Twice', false]] as const) await k.records.create(k.ctx(), 'Zone__c', { Name: name, Allowed__c: code });
    const shown = (await previewed(k, csv('Ref,Zone,Assigned To', `${ref(7)},clifton,carl@example.com`), byRef)).preview![0]!.fields;
    expect(shown.map((f) => [f.name, f.from, f.fromName, f.toName])).toEqual(expect.arrayContaining([['Zone__c', null, undefined, 'Clifton'], ['Assigned_To__c', null, undefined, 'Carl Member']]));
    const done = await imported(k, csv('Ref,Zone,Assigned To', `${ref(7)},clifton,carl@example.com`, `${ref(7)},Clifton,`, `,Clifton,`, `${ref(8)},Twice,`, `${ref(9)},Nowhere,`), byRef);
    expect(done.counts).toMatchObject({ update: 1, failed: 4 });
    expect(done.problems.map((p) => p.message)).toEqual([
      'Another row above has the same Ref, so this one was not used', "Ref is blank, so this row can't be matched", 'Zone: more than one Zone has this name', 'Zone: no Zone has this name',
    ]);
    // A lead is also found by its unique Ref, and the message says so.
    const campaigns = plan({ Campaign: 'CampaignId', Lead: 'LeadId' }).mapping;
    await k.records.create(k.ctx(), 'Campaign', { Name: 'Lookup check' });
    const members = await imported(k, csv('Campaign,Lead', `Lookup check,${ref(7)}`, 'Lookup check,99-7777777'), { object: 'CampaignMember', mode: 'insert', mapping: campaigns });
    expect(members.counts).toMatchObject({ create: 1, failed: 1 });
    expect(members.problems.map((p) => p.message)).toEqual(['Lead: no Lead has this name or Ref']);
    expect((await leads(k, ['Zone__r.Name', 'Assigned_To__c'])).get(ref(7))).toMatchObject({ 'Zone__r.Name': 'Clifton', Assigned_To__c: MEMBER });
    const byCity = await previewed(k, csv('Last Name,City', 'Tester 10,Elton', 'Tester,Elton'), { mode: 'update', matchField: 'Id', mapping: plan({ 'Last Name': 'LastName', City: 'City' }).mapping }).catch(messages);
    expect(byCity).toBe('Map a column to Record ID: the rows are matched by it.');
  });

  it('changes nothing when a row matches more than one record', async () => {
    for (const code of [true, false]) await k.records.create(k.ctx(), 'Zone__c', { Name: 'Double', Allowed__c: code });
    const zones = { object: 'Zone__c', matchField: 'Name', mapping: plan({ Zone: 'Name', Allowed: 'Allowed__c' }).mapping } as const;
    for (const mode of ['update', 'upsert'] as const) {
      const done = await imported(k, csv('Zone,Allowed', 'double,Yes'), { ...zones, mode });
      expect(done.counts).toMatchObject({ create: 0, update: 0, failed: 1 });
      expect(done.problems).toEqual([{ row: 2, message: 'This row matches more than one record (2)' }]);
    }
  });

  it('matches by Ref and deal number together', async () => {
    const file = csv('Ref,Deal Number,Company,Last Name', `${ref(300)},001,First Plan,Tester`);
    await imported(k, file);
    const both = { matchField: 'Ref__c', alsoMatch: 'Deal_Number__c' };
    const done = await imported(k, csv('Ref,Deal Number,City', `${ref(300)},001,Elton`, `${ref(300)},002,Jasper`), { mode: 'update', ...both });
    expect(done.counts).toMatchObject({ update: 1, failed: 1 });
    expect((await leads(k, ['City'])).get(ref(300))!['City']).toBe('Elton');
  });

  it('leaves a record alone whose Ref was changed between the search and the lock', async () => {
    await k.records.create(k.ctx(), 'Lead', { Company: 'Moving', LastName: 'Tester', Ref__c: ref(310) });
    const { id } = await previewed(k, csv('Ref,City', `${ref(310)},Elton`), byRef);
    const lock: typeof k.records.lock = async (ctx, object, ids) => {
      await k.records.update(ctx, 'Lead', ids[0]!, { Ref__c: ref(311) });
      await k.records.lock(ctx, object, ids);
    };
    const server = k.server({ platform: { ...k, records: { ...k.records, lock } } });
    await server.imports.run(k.ctx(), id);
    await server.idle();
    const done = await k.data.imports.get(k.ctx(), id);
    expect(done.problems.map((p) => p.message)).toEqual(['The Ref of the record was changed a moment ago, so it no longer matches this row']);
    expect((await leads(k, ['City'])).get(ref(311))!['City']).toBeNull();
  });

  it('says to an automation whether it runs for a preview, an import or an undo', async () => {
    const file = csv('Ref,Website', `${ref(15)},https://example.com/noted`, `${ref(16)},https://example.com/noted`, `${ref(17)},https://example.com`);
    expect((await previewed(k, file, byRef)).counts).toMatchObject({ update: 3 });
    expect(seenWithin.splice(0)).toEqual(Array(2).fill(['automation', 'import', true]));
    expect((await imported(k, file, byRef)).counts).toMatchObject({ update: 3 });
    expect(seenWithin.splice(0, 4).slice(2)).toEqual(Array(2).fill(['automation', 'import', false]));

    const cleared = await imported(k, csv('Ref,Website', `${ref(15)},https://example.com`), byRef);
    await undone(k, cleared.id);
    expect(seenWithin.splice(0)).toEqual([['automation', 'undo', false]]);
  });

  it('gives a ZIP code its first zero by the address of the record when the file does not say where it is', async () => {
    const places: RecordValues[] = [{ State: 'New Jersey' }, { State: 'Zurich', Country: 'Switzerland' }, {}, { Country: 'United States' }];
    for (const [i, place] of places.entries()) await k.records.create(k.ctx(), 'Lead', { Company: 'Somewhere', LastName: 'Tester', Ref__c: ref(330 + i), ...place });
    await imported(k, csv('Ref,Zip/Postal Code', ...places.map((_, i) => `${ref(330 + i)},8001`)), byRef);
    const after = await leads(k, ['PostalCode']);
    expect(places.map((_, i) => after.get(ref(330 + i))!['PostalCode'])).toEqual(['08001', '8001', '8001', '08001']);
  });

  it('reads back before it says that a value was put back', async () => {
    await k.records.create(k.ctx(), 'Lead', { Company: 'Not yet', LastName: 'Tester', Ref__c: ref(320) });
    const done = await imported(k, csv('Ref,Company,City', `${ref(320)},Stubborn,Elton`), byRef);
    // The company stays, so the automation fills the website again when the undo empties it.
    await k.db.query("UPDATE crm_import_rows SET before = before - 'Company' WHERE import_id = $1", [done.id]);
    expect((await undone(k, done.id)).undo).toEqual({ restored: 1, removed: 0, leftAlone: 0 });
    expect((await resultLines(k, done.id))[1]).toMatch(/,Put back: All except Website$/);
    expect((await leads(k, ['City', 'Website'])).get(ref(320))).toMatchObject({ City: null, Website: 'https://example.com/kept' });
  });

  it('"Fill only empty fields" ticks a box nobody ticked, takes no tick off, and leaves numbers alone, also a 0', async () => {
    const id = String((await leads(k, [])).get(ref(12))!['Id']);
    await k.records.update(k.ctx(), 'Lead', id, { HasOptedOutOfEmail: true });
    const mapping = plan({ Ref: 'Ref__c', STOP: 'HasOptedOutOfEmail', Fee: 'Fee__c', 'Deal Size': 'Deal_Size__c', Attempts: 'Attempts__c' }).mapping;
    const file = csv('Ref,STOP,Fee,Deal Size,Attempts', `${ref(11)},x,$ 12.50,5,5`, `${ref(12)},No,,,`);
    const done = await imported(k, file, { ...byRef, mapping, fillOnly: true }, ['HasOptedOutOfEmail', 'Attempts__c']);
    expect(done.counts).toMatchObject({ update: 1, unchanged: 1, failed: 0 });
    const now = await leads(k, ['HasOptedOutOfEmail', 'Fee__c', 'Deal_Size__c', 'Attempts__c']);
    expect(now.get(ref(11))).toMatchObject({ HasOptedOutOfEmail: true, Fee__c: 12.5, Deal_Size__c: 1_250_000, Attempts__c: 0 });
    expect(now.get(ref(12))!['HasOptedOutOfEmail']).toBe(true);
  });

  it('refuses a row whose number has more decimal places than the field holds', async () => {
    const mapping = plan({ Ref: 'Ref__c', Fee: 'Fee__c' }).mapping;
    const done = await imported(k, csv('Ref,Fee', `${ref(11)},7.125`, `${ref(12)},7.10`), { ...byRef, mapping });
    expect(done.counts).toMatchObject({ update: 1, failed: 1 });
    expect((await resultLines(k, done.id)).join('\n')).toContain("Fee: This field holds 2 decimal places, so 7.125 can't be saved");
    expect((await leads(k, ['Fee__c'])).get(ref(12))).toMatchObject({ Fee__c: 7.1 });
  });

  it('refuses a row whose amount has a comma for decimals or a percent sign, already in the preview', async () => {
    const mapping = plan({ Ref: 'Ref__c', Fee: 'Fee__c' }).mapping;
    const amounts = ['1,5', '1234,50', '€1.200', '0,99', '5%', '€1,234.50'];
    const file = csv('Ref,Fee', ...amounts.map((amount, n) => `${ref(n + 13)},"${amount}"`));
    const before = await leads(k, ['Fee__c']);
    const seen = await previewed(k, file, { ...byRef, mapping });
    const done = await imported(k, file, { ...byRef, mapping });
    for (const view of [seen, done]) {
      expect(view.counts).toMatchObject({ update: 1, failed: 5 });
      expect(view.problems!.map((p) => p.message)).toEqual([
        'Fee: Use a point for decimals, for example 1.5', 'Fee: Use a point for decimals, for example 1234.50', 'Fee: This can mean 1200 or 1.2. Write only the number you mean',
        'Fee: Use a point for decimals, for example 0.99', 'Fee: Write the number without a percent sign',
      ]);
    }
    const now = await leads(k, ['Fee__c']);
    for (const n of [13, 14, 15, 16, 17]) expect(now.get(ref(n))).toEqual(before.get(ref(n)));
    expect(now.get(ref(18))!['Fee__c']).toBe(1234.5);
  });

  it('keeps what all lookup columns of a batch found, also when there is no room left', async () => {
    for (const name of ['North', 'South']) await k.records.create(k.ctx(), 'Zone__c', { Name: name });
    await k.records.saveMany(k.ctx('migration'), 'Zone__c', [{ values: { Id: 'a01000000000001AAA', Name: 'By its id' } }], { allowAuditFields: true });
    const columns = ['Zone', 'Assigned To'].map((name, index) => ({ name, index, samples: [] }));
    const checked = checkPlan(k.ctx(), await k.records.describe('Lead'), columns, plan({ Zone: 'Zone__c', 'Assigned To': 'Assigned_To__c' }));
    const planner = new RowPlanner(k.records, checked, { keptLookups: 1 });
    await planner.prepare(k.ctx());
    const cells = [['North', 'carl@example.com'], ['South', 'olive@example.com'], ['a01000000000001', '']];
    const rows = await planner.read(k.ctx(), cells.map((c, i) => ({ number: i + 2, cells: c })));
    expect(rows.map((r) => r.problem)).toEqual([null, null, null]);
    expect(rows[2]!.values['Zone__c']).toBe('a01000000000001AAA');
  });

  it('sets off no automations when asked, in the preview, the import and the undo, and runs every other hook', async () => {
    const ran: string[] = [];
    const seen = (name: string, more: Partial<SaveHook> = {}): SaveHook => ({
      name, ...more, async beforeSave(ctx, { object, record }) { if (object === 'Lead') { ran.push(`${name} ${ctx.dryRun ? 'preview' : ctx.within}`); if (more.mayFail) record.values['City'] = 'Set by an automation'; } },
      async afterDelete() { ran.push(`${name} deleted`); },
    });
    const other = await kit({}, { hooks: [seen('people', { mayFail: true }), seen('locked')] });
    const file = csv('Company,Last Name,Ref,City', `Sample,Tester,${ref(900)},Northfield`);
    const off = await imported(other, file, { runAutomations: false });
    expect(off.plan).toMatchObject({ runAutomations: false });
    expect((await leads(other, ['City'])).get(ref(900))).toMatchObject({ City: 'Northfield' });
    expect((await undone(other, off.id)).undo).toMatchObject({ removed: 1 });
    expect(ran).toEqual(['locked preview', 'locked import', 'locked deleted']);

    ran.length = 0;
    await imported(other, file);
    expect((await leads(other, ['City'])).get(ref(900))).toMatchObject({ City: 'Set by an automation' });
    expect(ran).toEqual(['people preview', 'locked preview', 'people import', 'locked import']);
    await other.db.close();
  });

  it('puts back what an automation changed on the same record after the save', async () => {
    const fields = ['City', 'Street', 'Attempts__c'];
    const old = (await leads(k, fields)).get(ref(10));
    const done = await imported(k, csv('Ref,City', `${ref(10)},Echo City`), byRef);
    expect((await leads(k, fields)).get(ref(10))).toMatchObject({ City: 'Echo City', Street: 'Filled by an automation', Attempts__c: 7 });
    expect((await undone(k, done.id)).undo).toEqual({ restored: 1, removed: 0, leftAlone: 0 });
    expect((await leads(k, fields)).get(ref(10))).toEqual(old);
  });

  it('lets the server clean a cell by what the record holds, but fill no other field', async () => {
    const cleanUpdate: CleanUpdate = (_object, given, stored) => ({ ...given, City: stored['State'] === 'Illinois' ? 'Northfield' : 'Elsewhere', Website: 'https://example.com/no' });
    const data = k.server({ cleanUpdate });
    expect((await previewed(k, csv('Ref,City', `${ref(14)},NORTHFIELD`), byRef, data)).counts).toMatchObject({ update: 0, unchanged: 1 });
  });

  it('says in plain words why a row fails, and never what the database said', async () => {
    const mapping = plan({ Company: 'Company', Name: 'LastName', Ref: 'Ref__c', Email: 'Email', Size: 'Deal_Size__c', Retry: 'Retry_After__c', City: 'City' }).mapping;
    const seen = await previewed(k, csv('Company,Name,Ref,Email,Size,Retry,City', `A,Tester,${ref(601)},nobody,many,someday,`, `,Tester,${ref(602)},,,,`, `B,Tester,${ref(0)},,,,`, `C,${'x'.repeat(81)},${ref(603)},,,,`, `D,Tester,${ref(604)},,,,Broken City`), { mapping });
    expect(seen.problems.map((p) => p.message)).toEqual([
      'Email: this is not an e-mail address; Deal Size: this is not a number; Retry After: this is not a date',
      'Company is required, and this row has nothing for it',
      'Ref: another record already has this value, and it must be unique',
      'Last Name: the text is too long (at most 80 characters)',
      'This row could not be saved because of a problem on the server',
    ]);
  });

  it("shows other people that an import happened, not what is in it, and leaves its steps to its maker and the owner", async () => {
    const caller = k.ctx('page', person(MEMBER, 'member'));
    const file = csv('Company,Last Name', 'Not for others,', 'Good,Tester');
    const { id, counts, problems } = await previewed(k, file);
    expect(problems).toHaveLength(1);
    const seen = await k.data.imports.get(caller, id);
    expect(seen).toMatchObject({ status: 'previewed', counts, preview: [], problems: [], canUndo: false, createdBy: OWNER, runBy: null });
    expect(seen.columns.flatMap((c) => c.samples)).toEqual([]);
    expect(JSON.stringify(await k.data.imports.list(caller))).not.toContain('Not for others');
    const { imports } = k.data;
    const steps = [() => imports.plan(caller, id, plan({ Company: 'Company' })), () => imports.preview(caller, id), () => imports.run(caller, id), () => imports.undo(caller, id), () => imports.cancel(caller, id), () => imports.results(caller, id)];
    for (const step of steps) await expect(step()).rejects.toMatchObject({ code: 'NOT_ALLOWED' });

    const own = await imports.upload(caller, { fileName: 'x.csv', content: file, object: 'Lead' });
    expect(own.columns[0]!.samples).toEqual(['Not for others', 'Good']);
    expect((await imports.get(k.ctx(), own.id)).columns[0]!.samples).toHaveLength(2);
  });

  it('asks before it writes statuses, stages and notes', async () => {
    const guarded = async (object: string): Promise<string[]> => (await k.data.imports.fields(k.ctx(), object)).fields.filter((f) => f.guarded).map((f) => f.name);
    expect(await guarded('Opportunity')).toEqual(['StageName']);
    expect(await guarded('Task')).toContain('Status');
  });

  it('shows in the preview that two new rows share a unique value', async () => {
    const file = csv('Company,Last Name,Ref', `One,Tester,${ref(400)}`, `Two,Tester,${ref(400)}`);
    const one = k.server({ batchSize: 1 });
    const seen = await previewed(k, file, {}, one);
    expect(seen.counts).toMatchObject({ create: 1, failed: 1 });
    expect(seen.problems[0]!.message).toContain('Ref');
    const filled = await previewed(k, csv('Company,Last Name', 'Same business,One', 'Same business,Two'), {}, one);
    expect(filled.counts).toMatchObject({ create: 1, failed: 1 });
    expect(filled.problems[0]!.message).toContain('Ref');
  });

  it('suggests columns by label and API name, but never a guarded field, and keeps mappings', async () => {
    const file = csv('company,Ref__c,E-mail Opt Out,Deal size,Something,Email', 'a,b,c,d,e,f');
    const view = await k.data.imports.upload(k.ctx(), { fileName: 'C:\\files\\x.csv', content: file, object: 'Lead' });
    expect(view.fileName).toBe('x.csv');
    expect(view.columns.map((c) => c.suggested)).toEqual(['Company', 'Ref__c', null, 'Deal_Size__c', null, 'Email']);
    await k.data.imports.saveMap(k.ctx(), { object: 'Lead', name: 'Made-up file', mapping: [{ column: 'Something', field: 'City' }] });
    const again = await k.data.imports.saveMap(k.ctx(), { object: 'Lead', name: 'made-up FILE', mapping: [{ column: 'Something', field: 'Street' }] });
    expect(await k.data.imports.maps(k.ctx(), 'Lead')).toEqual([again]);
    await k.data.imports.removeMap(k.ctx(), again.id);
    expect(await k.data.imports.maps(k.ctx())).toEqual([]);
    const [olive, carl] = [k.ctx(), k.ctx('page', person(MEMBER, 'member'))];
    const map = (field: string) => ({ object: 'Lead', name: 'Event list', mapping: [{ column: 'Something', field }] });
    const hers = await k.data.imports.saveMap(olive, map('City'));
    await expect(k.data.imports.saveMap(carl, map('Street'))).rejects.toThrow('Another person saved the mapping "Event list". Give yours another name.');
    await expect(k.data.imports.removeMap(carl, hers.id)).rejects.toThrow('only that person can delete it');
    expect(await k.data.imports.maps(carl)).toEqual([{ ...hers, locked: true }]);
    const his = await k.data.imports.saveMap(carl, { ...map('Street'), name: 'His list' });
    // Who may see all imports changes it too, and it stays his.
    await k.data.imports.saveMap(olive, { ...map('City'), name: 'His list' });
    expect((await k.data.imports.maps(carl)).find((m) => m.id === his.id)).toEqual({ ...his, mapping: map('City').mapping });
    await k.data.imports.saveMap(carl, { ...map('Street'), name: 'His list' });
    await k.data.imports.removeMap(carl, his.id);
    expect(await k.data.imports.maps(olive)).toEqual([hers]);
    const fields = await k.data.imports.fields(k.ctx(), 'Lead');
    expect(fields.matchFields.slice(0, 2).map((f) => f.name)).toEqual(['Ref__c', 'Id']);
    expect(fields).toMatchObject({ hasCampaigns: true, hasLeadSource: true });
    expect(fields.fields.find((f) => f.name === 'Company')).toMatchObject({ required: true, guarded: false });
  });

  it('refuses a plan that makes no sense, and a start without a preview', async () => {
    const { id } = await k.data.imports.upload(k.ctx(), { fileName: 'x.csv', content: csv('A,B', '1,2') });
    const refused = (more: Parameters<typeof plan>[1], mapping: Record<string, string | null> = { A: 'City' }) => k.data.imports.plan(k.ctx(), id, plan(mapping, more)).then(() => '', messages);
    expect(await refused({}, { A: 'City', B: 'City' })).toContain('Two columns are mapped to City');
    expect(await refused({}, { A: 'Allowed_Area__c' })).toContain("can't be filled");
    expect(await refused({ mode: 'update' })).toContain('Choose the field to match');
    expect(await refused({ blankClears: true, fillOnly: true })).toContain('Choose one');
    const view = await k.data.imports.plan(k.ctx(), id, plan({ A: 'City' }));
    expect(view.warnings).toEqual(['Company is required and no column is mapped to it, so new Leads will fail.', 'Last Name is required and no column is mapped to it, so new Leads will fail.']);
    await expect(k.data.imports.run(k.ctx(), id)).rejects.toThrow('preview');
  });

  it("does not let a person fill a field that is hidden from them", async () => {
    const caller = k.ctx('page', person(MEMBER, 'member'));
    const { id, columns } = await k.data.imports.upload(caller, { fileName: 'x.csv', content: csv('Secret note', 'x'), object: 'Lead' });
    expect(columns[0]!.suggested).toBeNull();
    await expect(k.data.imports.plan(caller, id, plan({ 'Secret note': 'Secret_Note__c' }))).rejects.toThrow("can't be filled");
  });

  it('imports an Excel sheet', async () => {
    const text = (at: string, value: string): string => `<c r="${at}" t="inlineStr"><is><t>${value}</t></is></c>`;
    const sheet = `<row r="1">${['Company', 'Last Name', 'Ref', 'Phone', 'Deal Size', 'Retry After'].map((t, i) => text(`${'ABCDEF'[i]}1`, t)).join('')}</row>
      <row r="2">${text('A2', 'Excel Example')}${text('B2', 'Tester')}<c r="C2"><v>129990001.0</v></c><c r="D2"><v>5.555550123E9</v></c><c r="E2"><v>0.0</v></c><c r="F2" s="1"><v>46374</v></c></row>`;
    const mapping = plan({ Company: 'Company', 'Last Name': 'LastName', Ref: 'Ref__c', Phone: 'Phone', 'Deal Size': 'Deal_Size__c', 'Retry After': 'Retry_After__c' }).mapping;
    await imported(k, workbook(sheet), { mapping }, ['Retry_After__c']);
    expect((await leads(k, ['Phone', 'Deal_Size__c', 'Retry_After__c'])).get('129990001')).toMatchObject({ Phone: '(555) 555-0123', Deal_Size__c: 0, Retry_After__c: '2026-12-18' });
  });

  it('wrote nothing personal into the log', () => {
    expect(k.log).toEqual([]);
  });
});
