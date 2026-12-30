import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RunContext } from '../../src/contracts.js';
import type { FlowRunView } from '../../src/automation/index.js';
import { MEMBER, field, lead, OWNER, person } from '../support/platform.js';
import { automation, flow, lit, ref, to, type TestAutomation } from './support.js';

/** A run that is done with a person's rights holds no value of a field that is hidden from their role, whatever it does with it. */
let p: TestAutomation;
const SECRET = 'Made-up secret';

beforeAll(async () => {
  p = await automation();
  await p.designs.seed(p.ctx('migration'), [field('Lead.Secret_Note__c', 'Secret Note', { type: 'Text', length: 40, access: { member: 'hidden' } })], { existing: 'keep' });
  await p.records.create(p.ctx(), 'Lead', lead('Alder Tool Co', { Secret_Note__c: SECRET, City: 'Jasper' }));
  const get = { object: 'Lead', storeOutputAutomatically: true, getFirstRecordOnly: true };
  const said = { name: 'Said', fieldType: 'DisplayText', fieldText: 'Company {!Get_One.Company}, note {!Get_One.Secret_Note__c}, kept {!kept}, length {!fLength}' };
  await p.use(
    flow('Tell', {
      processType: 'Flow', start: { connector: to('Get_One') }, variables: [{ name: 'kept', dataType: 'String' }], formulas: [{ name: 'fLength', dataType: 'Number', scale: 0, expression: 'LEN({!Get_One.Secret_Note__c})' }],
      recordLookups: [{ ...get, name: 'Get_One', connector: to('Keep') }],
      assignments: [{ name: 'Keep', assignmentItems: [{ assignToReference: 'kept', operator: 'Assign', value: ref('Get_One.Secret_Note__c') }], connector: to('Show') }],
      screens: [{ name: 'Show', fields: [said] }],
    }),
    flow('Find', {
      processType: 'Flow', start: { connector: to('Get_One') },
      recordLookups: [{ ...get, name: 'Get_One', filterLogic: 'and', filters: [{ field: 'Secret_Note__c', operator: 'EqualTo', value: lit(SECRET) }], connector: to('Show') }],
      screens: [{ name: 'Show', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'Found {!Get_One.Company}' }] }],
    }),
  );
});
afterAll(() => p.db.close());

const asPerson = (user = person(MEMBER, 'member')): RunContext => ({ ...p.ctx('page', user), forPerson: true });
const said = (v: FlowRunView): string => (v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText;

it('shows nothing of a hidden field: not the value, not a copy of it, not what a formula makes of it', async () => {
  const v = await p.engine.screens.start(asPerson(), 'Tell', { recordId: null });
  expect(JSON.stringify(v)).not.toContain(SECRET);
  expect(said(v)).toBe('Company Alder Tool Co, note , kept , length 0');
});

it('shows it to a person who may see it', async () => {
  const v = await p.engine.screens.start(asPerson(person(OWNER)), 'Tell', { recordId: null });
  expect(said(v)).toBe(`Company Alder Tool Co, note ${SECRET}, kept ${SECRET}, length ${SECRET.length}`);
});

it('finds no record by a hidden field: the run ends with the words for a field that is not there', async () => {
  const tried = await p.engine.screens.start(asPerson(), 'Find', { recordId: null });
  expect(JSON.stringify(tried)).not.toContain('Alder Tool Co');
  expect(tried).toMatchObject({ screen: null, failure: 'This error occurred when the automation tried to look up records: There is no field "Secret_Note__c" on Lead.' });
  expect(said(await p.engine.screens.start(asPerson(person(OWNER)), 'Find', { recordId: null }))).toBe('Found Alder Tool Co');
});

/** A run of a person can only put back the blank that it holds for a hidden field. So what it works out is not saved into one. */
const noteOf = async (company: string): Promise<unknown> => (await p.records.query(p.ctx(), { object: 'Lead', fields: ['Secret_Note__c', 'City'], filters: [{ field: 'Company', operator: 'equals', value: company }] })).records[0]!.values;

it('leaves a hidden field of a record as it is when a step saves into it what the run worked out', async () => {
  const company = 'Birch Gear Co';
  await p.records.create(p.ctx(), 'Lead', lead(company, { Secret_Note__c: SECRET, City: 'Jasper' }));
  const found = { object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo' as const, value: lit(company) }] };
  const typed = { name: 'Typed', fieldType: 'InputField', dataType: 'String', defaultValue: ref('Get_One.Secret_Note__c') };
  await p.use(
    // A screen starts with the value, and the next step saves what the screen holds.
    flow('Keep_By_Field', {
      processType: 'Flow', start: { connector: to('Get_One') },
      recordLookups: [{ ...found, name: 'Get_One', storeOutputAutomatically: true, getFirstRecordOnly: true, connector: to('Ask') }],
      screens: [{ name: 'Ask', fields: [typed, { name: 'Town', fieldType: 'InputField', dataType: 'String', defaultValue: lit('Morrow') }], connector: to('Save') }],
      recordUpdates: [{ name: 'Save', ...found, inputAssignments: [{ field: 'Secret_Note__c', value: ref('Typed') }, { field: 'City', value: ref('Town') }] }],
    }),
    // The same through the record that the run holds.
    flow('Keep_By_Record', {
      processType: 'Flow', start: { connector: to('Get_One') },
      recordLookups: [{ ...found, name: 'Get_One', storeOutputAutomatically: true, getFirstRecordOnly: true, connector: to('Ask') }],
      screens: [{ name: 'Ask', fields: [typed], connector: to('Put') }],
      assignments: [{ name: 'Put', assignmentItems: [{ assignToReference: 'Get_One.Secret_Note__c', operator: 'Assign', value: ref('Typed') }, { assignToReference: 'Get_One.City', operator: 'Assign', value: lit('Sutter') }], connector: to('Save') }],
      recordUpdates: [{ name: 'Save', inputReference: 'Get_One' }],
    }),
    // A value that the automation itself names is saved: nothing of the field was read for it.
    flow('Mark', {
      processType: 'Flow', start: { connector: to('Ask') },
      screens: [{ name: 'Ask', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'Mark it?' }], connector: to('Save') }],
      recordUpdates: [{ name: 'Save', ...found, inputAssignments: [{ field: 'Secret_Note__c', value: lit('Marked') }] }],
    }),
  );
  const through = async (name: string, ctx: RunContext): Promise<FlowRunView> => {
    const v = await p.engine.screens.start(ctx, name, { recordId: null });
    return p.engine.screens.next(ctx, v.runId, { step: v.step, values: {} });
  };
  expect((await through('Keep_By_Field', asPerson())).failure ?? null).toBeNull();
  expect(await noteOf(company)).toEqual({ Secret_Note__c: SECRET, City: 'Morrow' });
  expect((await through('Keep_By_Record', asPerson())).failure ?? null).toBeNull();
  expect(await noteOf(company)).toEqual({ Secret_Note__c: SECRET, City: 'Sutter' });
  expect((await through('Mark', asPerson())).failure ?? null).toBeNull();
  expect(await noteOf(company)).toMatchObject({ Secret_Note__c: 'Marked' });
  // Somebody who sees the field saves into it what the screen holds.
  const owner = asPerson(person(OWNER));
  const v = await p.engine.screens.start(owner, 'Keep_By_Field', { recordId: null });
  await p.engine.screens.next(owner, v.runId, { step: v.step, values: { Typed: 'Typed by the owner' } });
  expect(await noteOf(company)).toMatchObject({ Secret_Note__c: 'Typed by the owner' });
});
