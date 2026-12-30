import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FlowRunView } from '../../src/automation/index.js';
import type { FlowScreenField } from '../../src/automation/metadata.js';
import type { FieldValue } from '../../src/contracts.js';
import { flowReferences } from '../../src/design-store/references-flow.js';
import { lead } from '../support/platform.js';
import { automation, flow, lit, ref, set, to, when, type TestAutomation } from './support.js';

let p: TestAutomation;
const ids: string[] = [];
beforeAll(async () => {
  p = await automation();
  for (const [name, city] of [['Alder Tool Co', 'Jasper'], ['Birch Tool Co', 'Ashton'], ['Cedar Tool Co', 'Elton']] as const) {
    ids.push((await p.records.create(p.ctx(), 'Lead', lead(name, { City: city, Phone: '(212) 555-0101' }))).id);
  }
});
afterAll(() => p.db.close());

type Setting = FieldValue | { elementReference: string };
const part = (name: string, extensionName: string, settings: Readonly<Record<string, Setting>>, more: Partial<FlowScreenField> = {}): FlowScreenField => ({
  name, fieldType: 'ComponentInstance', extensionName, isRequired: true, inputsOnNextNavToAssocScrn: 'UseStoredValues',
  inputParameters: Object.entries(settings).map(([key, value]) => ({ name: key, value: typeof value === 'object' && value !== null ? value : lit(value) })), ...more,
});
/** One screen with these components, then a screen that says `said`. */
const asking = (name: string, fields: readonly FlowScreenField[], said: string, more: Parameters<typeof flow>[1] = {}) => flow(name, {
  processType: 'Flow', start: { connector: to('Ask') },
  screens: [{ name: 'Ask', connector: to('Done'), fields }, { name: 'Done', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: said }] }], ...more,
});
const start = (name: string, recordId: string | null = null) => p.engine.screens.start(p.ctx(), name, { recordId });
const next = (v: FlowRunView, values: object) => p.engine.screens.next(p.ctx(), v.runId, { step: v.step, values: values as never });
const said = (v: FlowRunView) => (v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText;
const problems = async (f: ReturnType<typeof flow>) => (await p.engine.validate(p.ctx(), f)).filter((x) => x.severity === 'error').map((x) => x.message);
const errors = (v: FlowRunView) => v.errors.map((e) => [e.field, e.message]);

it('a number with more decimal places than the screen asks for is refused, not rounded', async () => {
  const number = (name: string, dataType: string, scale?: number) => ({ name, fieldType: 'InputField', dataType, fieldText: name, ...(scale !== undefined && { scale }) }) as FlowScreenField;
  await p.use(asking('Numbers', [number('Price', 'Currency', 2), number('Pieces', 'Number', 0)], '{!Price} / {!Pieces}'));
  const v = await start('Numbers');
  const wrong = await next(v, { Price: '1.234', Pieces: 1.5 });
  expect(errors(wrong)).toEqual([['Price', 'This field holds 2 decimal places.'], ['Pieces', 'This field holds whole numbers only.']]);
  expect(said(await next(wrong, { Price: '1.23', Pieces: 2 }))).toContain('1.23');
});

it('a date that no calendar has is refused beside its field, however it is written', async () => {
  const day = (name: string, dataType: string) => ({ name, fieldType: 'InputField', dataType, fieldText: name }) as FlowScreenField;
  await p.use(asking('Days', [day('Day', 'Date'), day('Moment', 'DateTime')], '{!Day} / {!Moment}'));
  const v = await start('Days');
  let now = v;
  for (const [a, b] of [['2026-02-30', '2026-02-30T09:00'], ['02/30/2026', '2/30/2026 9:00 AM'], ['soon', 'later']]) {
    now = await next(now, { Day: a, Moment: b });
    expect(errors(now), a).toEqual([['Day', 'Enter a valid value.'], ['Moment', 'Enter a valid value.']]);
  }
  expect(said(await next(now, { Day: '2026-02-28', Moment: '2026-02-28T09:00' }))).toContain('2/28/2026');
});

describe('Email, Phone and Address', () => {
  const ASK = asking('Contact', [
    part('Mail', 'flowruntime:email', { label: 'E-mail', value: 'first@example.com', required: true }),
    part('Tel', 'flowruntime:phone', { label: 'Phone', pattern: '\\(\\d{3}\\) \\d{3}-\\d{4}' }, { validationRule: { formulaExpression: 'OR(ISBLANK({!Tel.value}), NOT(CONTAINS({!Tel.value}, "0199")))', errorMessage: 'Not this number.' } }),
    part('Fixed', 'flowruntime:email', { label: 'Office', value: 'office@example.com', readonly: true }),
    part('Place', 'flowruntime:address', { addressLabel: 'Address', required: true, country: 'United States' }, { visibilityRule: { conditions: [when('Mail.value', 'NotEqualTo', 'hide@example.com')] } }),
  ], '{!Mail.value} / {!Tel.value} / {!Fixed.value} / {!Place.city}, {!Place.province}');
  const PLACE = { street: '1 Example Street', city: 'Jasper', province: 'Ohio', postalCode: '00000', country: 'United States' };
  beforeAll(() => p.use(ASK));

  it('starts with the defaults and gives back what was typed', async () => {
    expect(await problems(ASK)).toEqual([]);
    const v = await start('Contact');
    expect(v.values).toMatchObject({ Mail: { value: 'first@example.com', label: 'E-mail' }, Tel: { value: null }, Place: { city: null, country: 'United States' } });
    const done = await next(v, { Mail: { value: ' second@example.com ' }, Tel: { value: '(212) 555-0102' }, Fixed: { value: 'changed@example.com' }, Place: PLACE });
    expect(said(done)).toBe('second@example.com / (212) 555-0102 / office@example.com / Jasper, Ohio');
    expect((await p.engine.screens.previous(p.ctx(), v.runId, { step: done.step })).values).toMatchObject({ Mail: { value: 'second@example.com' }, Place: PLACE });
  });

  it('checks the form of an e-mail address, the pattern of a phone, what is required and the formula', async () => {
    const v = await start('Contact');
    const wrong = await next(v, { Mail: { value: 'nobody' }, Tel: { value: '555-0102' }, Place: { ...PLACE, city: '' } });
    expect(errors(wrong)).toEqual([['Mail', 'You have entered an invalid format.'], ['Tel', 'You have entered an invalid format.'], ['Place', 'Complete this field.']]);
    expect(wrong.values['Mail']).toMatchObject({ value: 'nobody' });
    const again = await next(wrong, { Mail: { value: '' }, Tel: { value: '(212) 555-0199' }, Place: PLACE });
    expect(errors(again)).toEqual([['Mail', 'Complete this field.'], ['Tel', 'Not this number.']]);
    expect(errors(await next(again, { Mail: { value: `${'a'.repeat(80)}@example.com` }, Tel: { value: '' }, Place: PLACE }))).toEqual([['Mail', 'Enter no more than 80 characters.']]);
  });

  it('has no value while it is hidden, and is not asked for then', async () => {
    const v = await start('Contact');
    expect(said(await next(v, { Mail: { value: 'hide@example.com' }, Place: { city: 'Jasper' } }))).toBe('hide@example.com /  / office@example.com / , ');
  });

  it('refuses a pattern that is no regular expression', async () => {
    expect(await problems(asking('Wrong', [part('Tel', 'flowruntime:phone', { label: 'Phone', pattern: '(' })], ''))).toEqual(['Tel: the pattern isn\'t a valid regular expression.']);
  });

  it('gives up a pattern that would take forever, and does not hold up the server', async () => {
    await p.use(asking('Slow', [part('Tel', 'flowruntime:phone', { label: 'Phone', pattern: '(\\d+)+x' })], '{!Tel.value}'));
    const v = await start('Slow');
    const from = performance.now();
    const wrong = await next(v, { Tel: { value: '3'.repeat(40) } });
    expect(errors(wrong)).toEqual([['Tel', 'You have entered an invalid format.']]);
    expect(performance.now() - from).toBeLessThan(5000);
    expect(said(await next(wrong, { Tel: { value: '5555550101x' } }))).toBe('5555550101x');
  });
});

describe('a Data Table', () => {
  const columns = (...names: string[]) => JSON.stringify(names.map((apiName, order) => ({ apiName, guid: `column-${order}`, order, hasCustomHeaderLabel: apiName === 'City', customHeaderLabel: 'Town', wrapText: order === 0 })));
  const get = (connector: string) => ({ recordLookups: [{ name: 'Get_Leads', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, sortField: 'Company', sortOrder: 'Asc' as const, filters: [{ field: 'Company', operator: 'EndsWith' as const, value: lit('Tool Co') }], connector: to(connector) }] });
  const table = (settings: Readonly<Record<string, Setting>>, more: Partial<FlowScreenField> = {}) => part('Rows', 'flowruntime:datatable', { label: 'Leads', tableData: ref('Get_Leads'), columns: columns('Company', 'City'), ...settings }, more);
  const MANY = asking('Many', [table({ selectionMode: 'MULTI_SELECT', minRowSelection: 1, maxRowSelection: 2 })], '{!varNames}{!Rows.firstSelectedRow.City}', {
    ...get('Ask'), start: { connector: to('Get_Leads') }, variables: [{ name: 'varNames', dataType: 'String' }],
    loops: [{ name: 'Each', collectionReference: 'Rows.selectedRows', nextValueConnector: to('Add'), noMoreValuesConnector: to('Done') }],
    assignments: [{ name: 'Add', assignmentItems: [set('varNames', '{!Each.Company}, ', 'Add')], connector: to('Each') }],
    screens: [{ name: 'Ask', connector: to('Each'), fields: [table({ selectionMode: 'MULTI_SELECT', minRowSelection: 1, maxRowSelection: 2 })] }, { name: 'Done', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: '{!varNames}{!Rows.firstSelectedRow.City}' }] }],
  });
  const ONE = asking('One', [table({ selectionMode: 'SINGLE_SELECT', required: true, preSelectedRows: ref('Get_Leads') })], '{!Rows.firstSelectedRow.Company}', { ...get('Ask'), start: { connector: to('Get_Leads') } });
  const VIEW = asking('View', [table({ selectionMode: 'NO_SELECTION' })], '({!Rows.firstSelectedRow.Company})', { ...get('Ask'), start: { connector: to('Get_Leads') } });
  beforeAll(() => p.use(MANY, ONE, VIEW));

  it('sends its columns and nothing else of the records', async () => {
    expect(await problems(MANY)).toEqual([]);
    const v = await start('Many');
    expect(v.values['Rows']).toMatchObject({
      label: 'Leads', selectionMode: 'MULTI_SELECT', total: 3, selectedRows: [],
      columns: [{ name: 'Company', label: 'Company', wrapText: true }, { name: 'City', label: 'Town', wrapText: false }],
      rows: [{ id: ids[0], values: { Company: 'Alder Tool Co', City: 'Jasper' } }, { id: ids[1] }, { id: ids[2] }],
    });
    expect(JSON.stringify([v.screen, v.values])).not.toContain('555-0101');
  });

  it('gives the chosen rows to a loop, and the first of them to a text', async () => {
    const v = await start('Many');
    const done = await next(v, { Rows: { selectedRows: [ids[2], ids[0]] } });
    expect(said(done)).toBe('Alder Tool Co, Cedar Tool Co, Jasper');
    expect((await p.engine.screens.previous(p.ctx(), v.runId, { step: done.step })).values['Rows']).toMatchObject({ selectedRows: [ids[0], ids[2]] });
  });

  it('holds to the least and the most rows', async () => {
    const v = await start('Many');
    const none = await next(v, { Rows: { selectedRows: [] } });
    expect(errors(none)).toEqual([['Rows', 'Select at least 1 row.']]);
    const all = await next(none, { Rows: { selectedRows: ids } });
    expect(errors(all)).toEqual([['Rows', 'Select no more than 2 rows.']]);
    expect(all.values['Rows']).toMatchObject({ selectedRows: ids });
  });

  it('refuses a row that is not in the collection', async () => {
    const other = await p.records.create(p.ctx(), 'Lead', lead('Dogwood Office'));
    expect(errors(await next(await start('Many'), { Rows: { selectedRows: [other.id] } }))).toEqual([['Rows', 'A selected row is no longer in the table. Select again.']]);
  });

  it('takes one row where one is asked for, and none where the table is only to look at', async () => {
    expect(await problems(ONE)).toEqual([]);
    const v = await start('One');
    expect(v.values['Rows']).toMatchObject({ selectedRows: [ids[0]] });
    const two = await next(v, { Rows: { selectedRows: [ids[0], ids[1]] } });
    expect(errors(two)).toEqual([['Rows', 'Select only one row.']]);
    const none = await next(two, { Rows: { selectedRows: [] } });
    expect(errors(none)).toEqual([['Rows', 'Complete this field.']]);
    expect(said(await next(none, { Rows: { selectedRows: [ids[1]] } }))).toBe('Birch Tool Co');
    expect(errors(await next(await start('View'), { Rows: { selectedRows: [ids[1]] } }))).toEqual([]);
  });

  it('is checked before the automation is activated', async () => {
    const wrong = (settings: Readonly<Record<string, Setting>>) => problems(asking('Wrong', [part('Rows', 'flowruntime:datatable', settings)], '', { ...get('Ask'), start: { connector: to('Get_Leads') } }));
    expect(await wrong({})).toEqual(['Rows: choose a Source Collection.']);
    expect(await wrong({ tableData: ref('Get_Leads') })).toEqual(['Rows: add a column.']);
    expect(await wrong({ tableData: ref('Get_Leads'), columns: columns('Company', 'Nothing__c') })).toEqual(['Rows: the field Nothing__c doesn\'t exist on Lead.']);
    expect(await problems({ ...MANY, body: { ...MANY.body, loops: [{ ...MANY.body.loops![0]!, collectionReference: 'Rows.nothing' }] } })).toContain('{!Rows.nothing} doesn\'t exist.');
  });

  it('counts as a use of its columns and of what is read of a chosen row', () => {
    const uses = flowReferences(MANY.body as never).filter((r) => r.kind === 'field').map((r) => `${r.object}.${r.path}`);
    expect(uses).toEqual(expect.arrayContaining(['Lead.Company', 'Lead.City']));
    expect(flowReferences(MANY.body as never)).toContainEqual({ kind: 'field', object: 'Lead', path: 'City', place: 'screens > Ask > Rows' });
  });
});

describe('a File Upload', () => {
  it('needs a label and a place to keep files', async () => {
    expect(await problems(asking('Files', [part('Up', 'forceContent:fileUpload', {})], ''))).toEqual(['Up: enter a File Upload Label.', 'Up: there is no place to keep files.']);
  });
});
