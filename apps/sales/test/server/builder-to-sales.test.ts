import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Design, JsonObject, RecordValues } from '@sales-suite/platform';
import type { ImportView } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

// From the routes of the App Builder to what the pages of Sales get.
let world: ServerWorld;
let lead: string;
beforeAll(async () => {
  world = await serverWorld({ leads: 2 });
  lead = await world.lead();
}, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body;
};
const change = (values: RecordValues) => world.call('PATCH', `/records/Lead/${lead}`, { values });
const shown = async (fields: readonly string[]): Promise<RecordValues> => (await good('GET', `/records/Lead/${lead}?fields=${fields.join(',')}`)).values;
const newField = (name: string, body: JsonObject): Promise<Design> => good('POST', '/builder/fields/Lead', { name: `${name}__c`, label: name.replaceAll('_', ' '), body: { label: name.replaceAll('_', ' '), ...body }, addToLayouts: ['Lead.Lead Layout'] });
const layoutText = async (): Promise<string> => JSON.stringify((await good('GET', '/objects/Lead/layout')).layout.body);

const VALUES = { restricted: true, valueSetDefinition: { sorted: false, value: [{ fullName: 'Good', label: 'Good', default: false }, { fullName: 'Bad', label: 'Bad', default: false }] } };
/** What a person can type into a field of each type; the types without a value fill themselves in. */
const TYPES: readonly { readonly name: string; readonly body: JsonObject; readonly typed?: RecordValues }[] = [
  { name: 'Made_Auto_Number', body: { type: 'AutoNumber', displayFormat: 'A-{0000}', startingNumber: 1 } },
  { name: 'Made_Formula', body: { type: 'Text', formula: 'UPPER(Company)', formulaTreatBlanksAs: 'BlankAsBlank' } },
  { name: 'Made_Summary', body: { type: 'Summary', summaryForeignKey: 'Task.WhoId', summaryOperation: 'count' } },
  { name: 'Made_Lookup', body: { type: 'Lookup', referenceTo: ['Account'], relationshipName: 'Made_Leads', deleteConstraint: 'SetNull' } },
  { name: 'Made_Checkbox', body: { type: 'Checkbox', defaultValue: 'false' }, typed: { Made_Checkbox__c: true } },
  { name: 'Made_Currency', body: { type: 'Currency', precision: 18, scale: 2 }, typed: { Made_Currency__c: 1234.5 } },
  { name: 'Made_Date', body: { type: 'Date' }, typed: { Made_Date__c: '2026-12-24' } },
  { name: 'Made_Date_Time', body: { type: 'DateTime' }, typed: { Made_Date_Time__c: '2026-12-24T15:30:00.000Z' } },
  { name: 'Made_Email', body: { type: 'Email' }, typed: { Made_Email__c: 'sample@example.com' } },
  { name: 'Made_Location', body: { type: 'Location', scale: 4 }, typed: { Made_Location__Latitude__s: 40.5, Made_Location__Longitude__s: -88.25 } },
  { name: 'Made_Number', body: { type: 'Number', precision: 18, scale: 1 }, typed: { Made_Number__c: 7.5 } },
  { name: 'Made_Percent', body: { type: 'Percent', precision: 18, scale: 2 }, typed: { Made_Percent__c: 12.25 } },
  { name: 'Made_Phone', body: { type: 'Phone' }, typed: { Made_Phone__c: '(555) 555-0142' } },
  { name: 'Made_Picklist', body: { type: 'Picklist', valueSet: VALUES }, typed: { Made_Picklist__c: 'Good' } },
  { name: 'Made_Multi', body: { type: 'MultiselectPicklist', valueSet: VALUES, visibleLines: 4 }, typed: { Made_Multi__c: 'Good;Bad' } },
  { name: 'Made_Text', body: { type: 'Text', length: 80 }, typed: { Made_Text__c: 'A made-up text' } },
  { name: 'Made_Text_Area', body: { type: 'TextArea' }, typed: { Made_Text_Area__c: 'Two\nlines' } },
  { name: 'Made_Long_Text', body: { type: 'LongTextArea', length: 32768, visibleLines: 3 }, typed: { Made_Long_Text__c: 'A longer text' } },
  { name: 'Made_Rich_Text', body: { type: 'Html', length: 32768, visibleLines: 25 }, typed: { Made_Rich_Text__c: '<p>A <b>rich</b> text</p>' } },
  { name: 'Made_Encrypted', body: { type: 'EncryptedText', length: 80, maskType: 'lastFour', maskChar: '*' }, typed: { Made_Encrypted__c: 'abcd1234' } },
  { name: 'Made_Time', body: { type: 'Time' }, typed: { Made_Time__c: '09:30:00.000' } },
  { name: 'Made_Url', body: { type: 'Url' }, typed: { Made_Url__c: 'https://www.example.com' } },
];

describe('a new field of every type', () => {
  const typed: RecordValues = Object.assign({}, ...TYPES.map((t) => t.typed ?? {}));

  it('is on the layout and takes a value in Sales', async () => {
    for (const { name, body } of TYPES) await newField(name, body);
    const layout = await layoutText();
    for (const { name } of TYPES) expect(layout).toContain(`"${name}__c"`);

    const account = (await good('POST', '/records/Account', { values: { Name: 'Made Up Account' } })).id;
    const saved = await change({ ...typed, Made_Lookup__c: account });
    expect(saved.status, JSON.stringify(saved.body).slice(0, 500)).toBe(200);
    const values = await shown([...Object.keys(typed), 'Company', 'Made_Lookup__c', 'Made_Formula__c', 'Made_Summary__c']);
    const { Made_Encrypted__c: _, ...open } = typed;
    expect(values).toMatchObject({ ...open, Made_Lookup__c: account, Made_Formula__c: String(values['Company']).toUpperCase(), Made_Summary__c: 0 });
    expect(String(values['Made_Encrypted__c'])).toMatch(/1234$/);
  });

  it.each(TYPES.filter((t) => t.typed).map((t) => [t.name, Object.keys(t.typed!)] as const))('%s: deleted it is gone, undeleted it is back with its value', async (name, fields) => {
    const before = await shown(fields);
    for (const f of fields) expect(before[f], f).not.toBeNull();
    expect(await good('POST', `/builder/fields/Lead/${name}__c/delete-check`, {})).toMatchObject({ canDelete: true });
    await good('DELETE', `/builder/designs/field/Lead.${name}__c`);
    expect(await layoutText()).not.toContain(`"${name}__c"`);
    expect((await change({ [fields[0]!]: null })).status).toBe(400);

    const deleted = (await good('GET', '/builder/bin?kind=field&object=Lead')).find((d: { name: string }) => d.name === `Lead.${name}__c`);
    expect(deleted).toBeDefined();
    await good('POST', `/builder/bin/${deleted.id}/restore`);
    expect(await shown(fields)).toEqual(before);
  });
});

describe('a formula field made in the Builder', () => {
  const FORMULAS: readonly { readonly name: string; readonly body: JsonObject; readonly result: unknown }[] = [
    { name: 'Per_Person', body: { type: 'Currency', precision: 18, scale: 2, formula: 'IF(NumberOfEmployees > 0, AnnualRevenue / NumberOfEmployees, 0)' }, result: 20_000 },
    { name: 'Size_Word', body: { type: 'Text', formula: 'CASE(FLOOR(AnnualRevenue / 1000000), 0, "Small", 1, "Middle", "Large") & " in " & City' }, result: 'Middle in Ashton' },
    { name: 'Follow_Up', body: { type: 'Date', formula: 'DATE(2026, 12, 24) + 7' }, result: '2026-12-31' },
    { name: 'Has_Title', body: { type: 'Checkbox', formula: 'AND(NOT(ISBLANK(Title)), CONTAINS(Title, "Manager"))' }, result: true },
  ];
  it('is worked out in Sales, and again when a value changes', async () => {
    expect((await change({ AnnualRevenue: 1_000_000, NumberOfEmployees: 50, City: 'Ashton', Title: 'Office Manager' })).status).toBe(200);
    for (const { name, body } of FORMULAS) {
      expect(await good('POST', '/builder/formula/check', { object: 'Lead', source: body['formula'], resultType: { Currency: 'currency', Text: 'string', Date: 'date', Checkbox: 'boolean' }[String(body['type'])], blankAsZero: true })).toMatchObject({ ok: true });
      await newField(name, { ...body, formulaTreatBlanksAs: 'BlankAsZero' });
    }
    const names = FORMULAS.map((f) => `${f.name}__c`);
    expect(await shown(names)).toMatchObject(Object.fromEntries(FORMULAS.map((f) => [`${f.name}__c`, f.result])));
    const page = await good('GET', `/pages/record/Lead/${lead}`);
    expect(page.record.values).toMatchObject({ Per_Person__c: 20_000, Size_Word__c: 'Middle in Ashton' });
    expect(JSON.stringify(page.layout.body)).toContain('"Per_Person__c"');

    expect((await change({ NumberOfEmployees: 100 })).status).toBe(200);
    expect(await shown(names)).toMatchObject({ Per_Person__c: 10_000 });
  });
});

describe('a validation rule made in the Builder', () => {
  const MESSAGE = 'Nobody has this title.';
  it('refuses an edit, a row of an import and the update of an automation, each with its message', async () => {
    await good('POST', '/builder/designs', {
      kind: 'validationRule', name: 'Lead.No_Such_Title', label: 'No_Such_Title', baseVersion: null, summary: '',
      body: { active: true, errorConditionFormula: 'Title = "Refused title"', errorMessage: MESSAGE, errorDisplayField: 'Title' },
    });
    const { Email: email, Title: title } = await shown(['Email', 'Title']);

    const edited = await change({ Title: 'Refused title' });
    expect(edited).toMatchObject({ status: 400, body: { message: expect.stringContaining(MESSAGE) } });

    const file = Buffer.from(['Email,Title', `${String(email)},Refused title`].join('\r\n'));
    const uploaded = (await world.upload('/data/imports', 'made up.csv', file, { object: 'Lead' })).body as ImportView;
    const at = `/data/imports/${uploaded.id}`;
    await good('PUT', `${at}/plan`, { object: 'Lead', mode: 'update', matchField: 'Email', mapping: uploaded.columns.map((c) => ({ column: c.name, field: c.suggested })) });
    await good('POST', `${at}/preview`, {});
    await world.core.data.imports.finished(uploaded.id);
    await good('POST', `${at}/run`, { confirmed: [] });
    await world.core.data.imports.finished(uploaded.id);
    expect(await good('GET', at)).toMatchObject({ counts: { update: 0, failed: 1 } });
    expect((await world.call('GET', `${at}/results?which=failed`)).bytes.toString('utf8')).toContain(MESSAGE);

    const flow = await good('POST', '/builder/designs', {
      kind: 'flow', name: 'Refused_Title', label: 'Refused title', baseVersion: null, summary: '',
      body: {
        processType: 'AutoLaunchedFlow',
        start: { connector: { targetReference: 'Set_Title' }, object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', filterLogic: 'and', filters: [{ field: 'City', operator: 'EqualTo', value: { stringValue: 'Belmont' } }] },
        recordUpdates: [{ name: 'Set_Title', label: 'Set Title', inputReference: '$Record', inputAssignments: [{ field: 'Title', value: { stringValue: 'Refused title' } }] }],
      },
    });
    await good('POST', '/builder/designs/flow/Refused_Title/activate', { version: flow.design.version });
    const byAutomation = await change({ City: 'Belmont' });
    expect(byAutomation).toMatchObject({ status: 400, body: { message: expect.stringContaining(MESSAGE) } });
    await good('POST', '/builder/designs/flow/Refused_Title/activate', { version: null });

    expect(await shown(['Title', 'City'])).toMatchObject({ Title: title, City: 'Ashton' });
  });
});
