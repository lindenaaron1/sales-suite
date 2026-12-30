import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chooseCurrency } from '../../src/money.js';
import type { JsonObject } from '../../src/contracts.js';
import { DesignError, type DesignErrorCode } from '../../src/design-store/index.js';
import { NOW, lead, picklist, testPlatform, type TestPlatform } from '../support/platform.js';

let p: TestPlatform;
let id: string;
beforeAll(async () => {
  p = await testPlatform();
  id = (await p.records.create(p.ctx(), 'Lead', lead('Schema Co', { City: 'Ashton' }))).id;
});
afterAll(() => p.db.close());

async function refused(code: DesignErrorCode, work: Promise<unknown>): Promise<DesignError> {
  const error = await work.then(() => null, (e: unknown) => e);
  if (!(error instanceof DesignError)) throw error ?? new Error('It was not refused.');
  expect([error.code, error.message]).toEqual([code, error.message]);
  return error;
}
const add = (name: string, body: JsonObject, label = name.replace(/__c$/, '').replaceAll('_', ' '), addToLayouts?: string[]) =>
  p.schema.createField(p.ctx('builder'), { object: 'Lead', name, label, body, addToLayouts });
const edit = async (name: string, body: JsonObject, confirmDataLoss = false) => {
  const design = (await p.designs.get(p.ctx(), { kind: 'field', name: `Lead.${name}` }))!;
  return p.schema.updateField(p.ctx('builder'), { object: 'Lead', name, label: design.label, body: { ...design.body, ...body }, baseVersion: design.version, confirmDataLoss });
};
const values = async () => (await p.records.get(p.ctx(), 'Lead', id))!.values;
const set = (v: Record<string, never> | JsonObject) => p.records.update(p.ctx(), 'Lead', id, v as never);

describe('a new field', () => {
  it('for money or percent holds two decimal places when nothing else is said', async () => {
    await add('Usual_Money__c', { type: 'Currency' });
    await add('Usual_Percent__c', { type: 'Percent' });
    await add('Usual_Number__c', { type: 'Number' });
    const { fields } = await p.records.describe('Lead');
    expect(['Usual_Money__c', 'Usual_Percent__c', 'Usual_Number__c'].map((name) => fields.find((f) => f.name === name)?.scale ?? 0)).toEqual([2, 2, 0]);
    expect((await p.designs.get(p.ctx(), { kind: 'field', name: 'Lead.Usual_Money__c' }))!.body).toMatchObject({ scale: 2 });
    await set({ Usual_Money__c: 12500.5, Usual_Percent__c: '12.25%' });
    expect(await values()).toMatchObject({ Usual_Money__c: 12500.5, Usual_Percent__c: 12.25 });
  });

  it.each<[string, JsonObject, unknown, unknown]>([
    ['Text_1__c', { type: 'Text', length: 20 }, 'abc', 'abc'],
    ['Area_1__c', { type: 'TextArea' }, 'a\nb', 'a\nb'],
    ['Long_1__c', { type: 'LongTextArea', length: 1000, visibleLines: 3 }, 'a\nb', 'a\nb'],
    ['Rich_1__c', { type: 'Html', length: 1000 }, '<b>x</b>', '<b>x</b>'],
    ['Number_1__c', { type: 'Number', precision: 6, scale: 2 }, '1,234.5', 1234.5],
    ['Money_1__c', { type: 'Currency', precision: 18, scale: 2 }, 5, 5],
    ['Percent_1__c', { type: 'Percent', precision: 5, scale: 1 }, 12.5, 12.5],
    ['Check_1__c', { type: 'Checkbox', defaultValue: 'false' }, true, true],
    ['Date_1__c', { type: 'Date' }, '2026-12-24', '2026-12-24'],
    ['At_1__c', { type: 'DateTime' }, '2026-12-24T15:00:00Z', '2026-12-24T15:00:00.000Z'],
    ['Time_1__c', { type: 'Time' }, '2:30 PM', '14:30:00.000'],
    ['Email_1__c', { type: 'Email' }, 'a@example.com', 'a@example.com'],
    ['Phone_1__c', { type: 'Phone' }, '5555550100', '(555) 555-0100'],
    ['Url_1__c', { type: 'Url' }, 'www.example.com', 'www.example.com'],
    ['Pick_1__c', { type: 'Picklist', valueSet: picklist(['A', 'B']) }, 'B', 'B'],
    ['Multi_1__c', { type: 'MultiselectPicklist', valueSet: picklist(['A', 'B']), visibleLines: 4 }, 'B;A', 'A;B'],
    ['Sealed_1__c', { type: 'EncryptedText', length: 20, maskType: 'all', maskChar: '*' }, 'secret', '******'],
  ])('%s is ready to use at once', async (name, body, given, expected) => {
    await add(name, body);
    await set({ [name]: given } as JsonObject);
    expect((await values())[name]).toEqual(expected);
  });

  it('of the kinds that work themselves out: formula, auto number, lookup and roll-up', async () => {
    await add('City_Upper__c', { type: 'Text', formula: 'UPPER(City)' });
    await add('Code__c', { type: 'AutoNumber', displayFormat: 'L-{0000}', startingNumber: 7 });
    await add('Referred_By__c', { type: 'Lookup', referenceTo: 'Lead', relationshipName: 'Referrals' });
    await add('Referral_Count__c', { type: 'Summary', summaryForeignKey: 'Lead.Referred_By__c', summaryOperation: 'count' });
    await p.records.create(p.ctx(), 'Lead', lead('Referred Co', { Referred_By__c: id }));
    const all = await p.records.query(p.ctx(), { object: 'Lead', fields: ['City_Upper__c', 'Code__c', 'Referral_Count__c', 'Referred_By__r.City_Upper__c'], sort: [{ field: 'Code__c', direction: 'asc' }] });
    expect(all.records.map((r) => r.values)).toEqual([
      { City_Upper__c: 'ASHTON', Code__c: 'L-0007', Referral_Count__c: 1, 'Referred_By__r.City_Upper__c': null },
      { City_Upper__c: null, Code__c: 'L-0008', Referral_Count__c: 0, 'Referred_By__r.City_Upper__c': 'ASHTON' },
    ]);
  });

  it('goes on the chosen layouts, and gives new records its default', async () => {
    await add('With_Default__c', { type: 'Date', defaultValue: 'TODAY() + 1' }, 'With Default', ['Lead.Lead Layout']);
    expect((await p.records.create(p.ctx(), 'Lead', lead('Default Co'))).values['With_Default__c']).toBe('2026-12-22');
    expect(JSON.stringify((await p.designs.get(p.ctx(), { kind: 'layout', name: 'Lead.Lead Layout' }))!.body)).toContain('With_Default__c');
  });

  it('that is a checkbox starting checked is checked on new records only', async () => {
    await add('Starts_Checked__c', { type: 'Checkbox', defaultValue: 'true' });
    expect((await values())['Starts_Checked__c']).toBe(false);
    expect((await p.records.create(p.ctx(), 'Lead', lead('Checked Co'))).values['Starts_Checked__c']).toBe(true);
    const [made] = await p.records.saveMany(p.ctx('import'), 'Lead', [{ values: lead('Checked Co 2') }]);
    expect(made).toMatchObject({ ok: true, values: { Starts_Checked__c: true } });
  });

  it('is refused when something about it is wrong, and nothing is left behind', async () => {
    const message = async (name: string, body: JsonObject) => (await refused('INVALID', add(name, body))).message;
    expect(await message('No_Suffix', { type: 'Text', length: 5 })).toContain('ends with __c');
    expect(await message('Bad__Name__c', { type: 'Text', length: 5 })).toContain('two consecutive underscores');
    expect(await message('Bad_1__c', { type: 'Text', length: 300 })).toContain('between 1 and 255');
    expect(await message('Bad_1__c', { type: 'Number', precision: 19, scale: 0 })).toContain('18 digits');
    expect(await message('Bad_1__c', { type: 'Picklist', valueSet: picklist([]) })).toContain('at least one');
    expect(await message('Bad_1__c', { type: 'Lookup', referenceTo: 'Nope__c' })).toContain('no object named');
    expect(await message('Bad_1__c', { type: 'Number', precision: 18, scale: 0, formula: 'City' })).toContain('result');
    expect(await message('Bad_1__c', { type: 'Text', formula: 'Bad_1__c' })).toContain('itself');
    expect(await message('Bad_1__c', { type: 'Text', formula: 'Nope__c' })).toContain('Nope__c');
    const count = (...summaryFilterItems: JsonObject[]): JsonObject => ({ type: 'Summary', summaryForeignKey: 'Lead.Referred_By__c', summaryOperation: 'count', summaryFilterItems });
    expect(await message('Bad_1__c', count({ field: 'Lead.Money_1__c', operation: 'greaterThan', value: 'abc' }))).toContain('"abc" is not a number');
    expect(await message('Bad_1__c', count({ field: 'Lead.Date_1__c', operation: 'equals', value: 'someday' }))).toContain('someday');
    expect(await message('Bad_1__c', count({ field: 'Lead.Check_1__c', operation: 'greaterThan', value: 'true' }))).toContain("can't be filtered with this operator");
    expect(await message('Bad_1__c', count({ field: 'Lead.Gone__c', operation: 'equals', value: 'x' }))).toContain('Choose a field of Lead');
    await add('Rich_Referrals__c', count({ field: 'Lead.Money_1__c', operation: 'greaterThan', value: '$1,000' }));
    await refused('DUPLICATE', add('ref__c', { type: 'Text', length: 5 }));
    expect((await p.records.describe('Lead')).fields.map((f) => f.name)).not.toContain('Bad_1__c');
  });
});

describe('an edited field', () => {
  it('warns before values are cut, and cuts them only when that is accepted', async () => {
    await add('Cut__c', { type: 'Text', length: 20 });
    await set({ Cut__c: 'abcdefghij' });
    const body = { type: 'Text', length: 5, label: 'Cut' };
    expect(await p.schema.previewFieldChange(p.ctx(), { object: 'Lead', name: 'Cut__c', body })).toMatchObject({ lost: 1, warning: expect.stringContaining('1 record has a value') });
    await refused('NEEDS_CONFIRMATION', edit('Cut__c', { length: 5 }));
    await edit('Cut__c', { length: 5 }, true);
    expect((await values())['Cut__c']).toBe('abcde');
    await edit('Cut__c', { length: 50 });
  });

  it('leaves out a text with a comma for decimals when it becomes a number, instead of ten times as much', async () => {
    await add('Written__c', { type: 'Text', length: 20 });
    const ids = [];
    for (const Written__c of ['1,5', '1234,50', '1,234.50', '-$5']) ids.push((await p.records.create(p.ctx(), 'Lead', lead('Written Co', { Written__c }))).id);
    const type = { type: 'Number', precision: 8, scale: 2, length: null };
    expect((await refused('NEEDS_CONFIRMATION', edit('Written__c', type))).message).toContain('2 records');
    await edit('Written__c', type, true);
    expect(await Promise.all(ids.map(async (one) => (await p.records.get(p.ctx(), 'Lead', one))!.values['Written__c']))).toEqual([null, null, 1234.5, -5]);
  });

  it('reads the sign of the chosen currency when a text becomes a number, and leaves out an amount that can mean two sums', async () => {
    await add('Sum__c', { type: 'Text', length: 20 });
    const ids = [];
    for (const Sum__c of ['€1,234.50', '-€5', '€ 7', '€1.200', '1.200', '£5', '$6']) ids.push((await p.records.create(p.ctx(), 'Lead', lead('Sum Co', { Sum__c }))).id);
    const type = { type: 'Number', precision: 8, scale: 2, length: null };
    try {
      chooseCurrency('EUR');
      expect((await refused('NEEDS_CONFIRMATION', edit('Sum__c', type))).message).toContain('2 records');
      await edit('Sum__c', type, true);
    } finally {
      chooseCurrency(null);
    }
    expect(await Promise.all(ids.map(async (one) => (await p.records.get(p.ctx(), 'Lead', one))!.values['Sum__c']))).toEqual([1234.5, -5, 7, null, 1.2, null, 6]);

    await add('Other_Sum__c', { type: 'Text', length: 20 });
    const others = [];
    for (const Other_Sum__c of ['CA$1,250.00', 'CA$1.200']) others.push((await p.records.create(p.ctx(), 'Lead', lead('Sum Co', { Other_Sum__c }))).id);
    try {
      chooseCurrency('CAD');
      await edit('Other_Sum__c', type, true);
    } finally {
      chooseCurrency(null);
    }
    expect(await Promise.all(others.map(async (one) => (await p.records.get(p.ctx(), 'Lead', one))!.values['Other_Sum__c']))).toEqual([1250, 1.2]);
  });

  it('changes type with its values, as far as they fit', async () => {
    await add('Turn__c', { type: 'Text', length: 20 });
    await set({ Turn__c: '1,250' });
    await p.records.create(p.ctx(), 'Lead', lead('Turn Co', { Turn__c: 'many' }));
    expect((await refused('NEEDS_CONFIRMATION', edit('Turn__c', { type: 'Number', precision: 8, scale: 0, length: null }))).message).toContain('1 record');
    await edit('Turn__c', { type: 'Number', precision: 8, scale: 0, length: null }, true);
    expect((await values())['Turn__c']).toBe(1250);
    expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], filters: [{ field: 'Turn__c', operator: 'greaterThan', value: 1000 }] })).toBe(1);
  });

  it('keeps its type while something uses it, and a formula keeps working for those that use it', async () => {
    expect((await refused('INVALID', edit('Reasons__c', { type: 'Text', length: 255 }))).message).toContain('"Reason Count"');
    expect((await refused('INVALID', edit('Reason_Count__c', { type: 'Text', formula: '"x"' }))).message).toContain('Priority');
    await edit('Reason_Count__c', { formula: '2' });
    expect((await values())['Priority__c']).toBe(2000);
  });

  it('becomes unique only when it can be', async () => {
    await p.records.create(p.ctx(), 'Lead', lead('Same city', { City: 'ASHTON' }));
    await add('Same__c', { type: 'Text', length: 20 });
    await p.records.saveMany(p.ctx('import'), 'Lead', ['x', 'X'].map((v) => ({ values: lead('Same Co', { Same__c: v }) })));
    expect((await refused('INVALID', edit('Same__c', { unique: true }))).message).toContain("can't be unique");
    expect((await refused('INVALID', edit('Same__c', { unique: true }))).message).toMatch(/2 records have the value "x"/i);
    await edit('Same__c', { unique: true, caseSensitive: true });
    await refused('INVALID', edit('Same__c', { caseSensitive: false }));
  });

  it('that is unique comes back from the bin only while its values still are', async () => {
    await add('Badge__c', { type: 'Text', length: 20, unique: true });
    const first = await p.records.create(p.ctx(), 'Lead', lead('Badge 1', { Badge__c: 'B-7' }));
    await p.records.remove(p.ctx(), 'Lead', first.id);
    await p.records.create(p.ctx(), 'Lead', lead('Badge 2', { Badge__c: 'b-7' }));
    const deleted = await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Badge__c');
    await p.records.undelete(p.ctx(), 'Lead', first.id);
    expect((await refused('INVALID', p.schema.undeleteField(p.ctx('builder'), deleted.id))).message).toContain("Badge can't be unique: 2 records");
    await p.schema.eraseField(p.ctx('builder'), deleted.id);
  });

  it('gets another API name with its values', async () => {
    await add('Old_Name__c', { type: 'Text', length: 20 });
    await set({ Old_Name__c: 'kept' });
    await p.designs.rename(p.ctx('builder'), { kind: 'field', name: 'Lead.Old_Name__c' }, { name: 'Lead.New_Name__c', label: 'New Name' });
    expect(await values()).toMatchObject({ New_Name__c: 'kept' });
  });
});

describe('a deleted field', () => {
  it('is refused while used, with the list', async () => {
    const error = await refused('IN_USE', p.schema.deleteField(p.ctx('builder'), 'Lead', 'Fee__c'));
    expect(error.details.references!.map((r) => r.name)).toEqual(['Lead.Priority__c']);
    expect((await refused('INVALID', p.schema.deleteField(p.ctx('builder'), 'Lead', 'Website'))).message).toContain('standard field');
  });

  it('comes back with its data, and is erased after 15 days', async () => {
    await add('Gone__c', { type: 'Text', length: 20, unique: true }, 'Gone', ['Lead.Lead Layout']);
    await set({ Gone__c: 'still here' });
    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Gone__c');
    expect(await values()).not.toHaveProperty('Gone__c');
    expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], search: 'still here' })).toBe(0);
    expect(JSON.stringify((await p.designs.get(p.ctx(), { kind: 'layout', name: 'Lead.Lead Layout' }))!.body)).not.toContain('Gone__c');

    const [deleted] = await p.schema.deletedFields(p.ctx(), 'Lead');
    await p.schema.undeleteField(p.ctx('builder'), deleted!.id);
    expect((await values())['Gone__c']).toBe('still here');
    expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], search: 'still here' })).toBe(1);

    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Gone__c');
    await add('Gone__c', { type: 'Number', precision: 5, scale: 0 }, 'Gone');
    await refused('DUPLICATE', p.schema.undeleteField(p.ctx('builder'), deleted!.id));
    p.clock.now = new Date(NOW.getTime() + 16 * 86_400_000);
    expect(await p.designs.purge(p.ctx('job'))).toHaveLength(1);
    p.clock.now = NOW;
    const { rows } = await p.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'o_lead' AND column_name LIKE 'deleted_%'");
    expect(rows).toEqual([]);
  });
});

describe('a new object', () => {
  it('comes with its table, layout, list, page and tab', async () => {
    const made = await p.schema.createObject(p.ctx('builder'), { name: 'Meeting__c', label: 'Meeting', pluralLabel: 'Meetings', nameField: { label: 'Meeting No.', type: 'AutoNumber', displayFormat: 'M-{000}' }, allowActivities: true });
    expect(made.body['keyPrefix']).toBe('a00');
    await p.schema.createField(p.ctx('builder'), { object: 'Meeting__c', name: 'Lead__c', label: 'Lead', body: { type: 'Lookup', referenceTo: 'Lead' }, addToLayouts: ['Meeting__c.Meeting Layout'] });
    const record = await p.records.create(p.ctx(), 'Meeting__c', { Lead__c: id });
    expect(record.id.startsWith('a00')).toBe(true);
    expect(record.values['Name']).toBe('M-001');
    expect(await p.designs.list(p.ctx(), { kind: 'layout', object: 'Meeting__c' })).toHaveLength(1);
    const lists = await p.designs.list(p.ctx(), { kind: 'listView', object: 'Meeting__c' });
    expect(lists.map((l) => l.name).sort()).toEqual(['Meeting__c.All', 'Meeting__c.RecentlyViewed']);
    expect(lists.find((l) => l.name === 'Meeting__c.All')?.body).toMatchObject({ sortField: 'Name', sortOrder: 'Asc' });
    expect(await p.designs.getActive(p.ctx(), { kind: 'page', name: 'Meeting_Record_Page' })).not.toBeNull();
    expect(await p.designs.get(p.ctx(), { kind: 'tab', name: 'Meeting__c' })).not.toBeNull();
    expect((await p.designs.getActive(p.ctx(), { kind: 'reportType', name: 'Meeting__c' }))?.body).toMatchObject({ baseObject: 'Meeting__c', label: 'Meetings' });
  });

  it('is listed on the records its lookup points to, on the page layouts that were ticked', async () => {
    const make = (name: string, label: string) => p.schema.createObject(p.ctx('builder'), { name, label, pluralLabel: `${label}s`, nameField: { label: `${label} Name`, type: 'Text' } });
    await make('Garden__c', 'Garden');
    await make('Plant__c', 'Plant');
    const lookup = (name: string, addRelatedListTo: string[]) => p.schema.createField(p.ctx('builder'), { object: 'Plant__c', name, label: 'Garden', body: { type: 'Lookup', referenceTo: 'Garden__c' }, addRelatedListTo });
    await lookup('Garden__c', ['Garden__c.Garden Layout']);
    const lists = async () => (await p.designs.getActive(p.ctx(), { kind: 'layout', name: 'Garden__c.Garden Layout' }))!.body['relatedLists'];
    expect(await lists()).toEqual([{ relatedList: 'Plant__c.Garden__c', fields: ['Name'] }]);
    await refused('INVALID', lookup('Other__c', ['Plant__c.Plant Layout']));
    expect((await p.records.describe('Plant__c')).fields.map((f) => f.name)).not.toContain('Other__c');
    await lookup('Second__c', []);
    expect(await lists()).toHaveLength(1);
  });

  it('needs an API name that ends with __c', async () => {
    const make = (name: string) => p.schema.createObject(p.ctx('builder'), { name, label: 'Visit', pluralLabel: 'Visits', nameField: { label: 'Visit Name', type: 'Text' } });
    expect((await refused('INVALID', make('Visit'))).message).toContain('ends with __c');
    expect((await refused('INVALID', make('My__Visit__c'))).message).toContain('two consecutive underscores');
    expect((await p.records.objects()).map((o) => o.name)).not.toContain('Visit');
  });
});

describe('a validation rule', () => {
  it('is checked when it is saved, and Check Syntax says where the mistake is', async () => {
    const rule = (errorConditionFormula: string) => p.designs.save(p.ctx('builder'), { kind: 'validationRule', name: 'Lead.New_Rule', label: 'New_Rule', body: { active: true, errorConditionFormula, errorMessage: 'Give a city.' }, baseVersion: null });
    await refused('INVALID', rule('ISBLANK(Cty)'));
    await rule('ISBLANK(City)');
    await expect(p.records.create(p.ctx(), 'Lead', lead('No City Co'))).rejects.toThrow('Give a city.');
    expect(await p.schema.checkFormula(p.ctx(), { object: 'Lead', kind: 'formulaField', resultType: 'string', formula: 'City & "x"' })).toEqual([]);
    expect((await p.schema.checkFormula(p.ctx(), { object: 'Lead', kind: 'formulaField', resultType: 'string', formula: 'City & (' }))[0]).toMatchObject({ message: expect.stringContaining('Error') });
  });
});

describe('a circle through a roll-up', () => {
  const formula = (object: string, name: string, source: string) =>
    p.schema.createField(p.ctx('builder'), { object, name, label: name.replace('__c', ''), body: { type: 'Number', precision: 18, scale: 0, formula: source } });
  const total = (name: string) => p.schema.createField(p.ctx('builder'), {
    object: 'Account', name, label: name.replace('__c', ''), body: { type: 'Summary', summaryForeignKey: 'Opportunity.AccountId', summaryOperation: 'sum', summarizedField: 'Opportunity.Next__c' },
  });

  it('is refused when a formula closes it, and when the roll-up does', async () => {
    await formula('Account', 'Start__c', '1');
    await formula('Opportunity', 'Next__c', 'Account.Start__c + 1');
    await total('Total__c');
    const design = (await p.designs.get(p.ctx(), { kind: 'field', name: 'Account.Start__c' }))!;
    const close = () => p.schema.updateField(p.ctx('builder'), { object: 'Account', name: 'Start__c', label: 'Start', body: { ...design.body, formula: 'Total__c + 1' }, baseVersion: design.version, confirmDataLoss: true });
    expect((await refused('INVALID', close())).message).toContain('directly or indirectly refers to itself');

    const account = await p.records.create(p.ctx(), 'Account', { Name: 'Circle Co' });
    await p.records.create(p.ctx(), 'Opportunity', { Name: 'Circle deal', AccountId: account.id });
    expect((await p.records.get(p.ctx(), 'Account', account.id))!.values).toMatchObject({ Start__c: 1, Total__c: 2 });

    const change = async (name: string, body: JsonObject) => {
      const now = (await p.designs.get(p.ctx(), { kind: 'field', name: `Account.${name}` }))!;
      return p.schema.updateField(p.ctx('builder'), { object: 'Account', name, label: now.label, body: { ...now.body, ...body }, baseVersion: now.version, confirmDataLoss: true });
    };
    await change('Total__c', { summarizedField: 'Opportunity.Amount' });
    await change('Start__c', { formula: 'Total__c + 1' });
    expect((await refused('INVALID', change('Total__c', { summarizedField: 'Opportunity.Next__c' }))).message).toContain('directly or indirectly refers to itself');
  });
});

describe('a geolocation field', () => {
  it('keeps its two numbers, which formulas can use', async () => {
    await add('Office__c', { type: 'Location', scale: 4, displayLocationInDecimal: true });
    await set({ Office__Latitude__s: 41.76, Office__Longitude__s: -88.32 });
    expect(await values()).toMatchObject({ Office__Latitude__s: 41.76, Office__Longitude__s: -88.32 });
    await expect(set({ Office__Longitude__s: null })).rejects.toMatchObject({ errors: [{ field: 'Office__Longitude__s', message: 'Enter both a latitude and a longitude.' }] });
    await add('Miles__c', { type: 'Number', precision: 18, scale: 0, formula: 'DISTANCE(Office__c, GEOLOCATION(41.88, -87.63), "mi")' });
    expect((await values())['Miles__c']).toBeCloseTo(37, -1);
    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Miles__c');
    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Office__c');
    expect(await values()).not.toHaveProperty('Office__Latitude__s');
  });
});
