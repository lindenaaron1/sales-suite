import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FlowRunView } from '../../src/automation/index.js';
import type { FlowScreenField } from '../../src/automation/metadata.js';
import { MEMBER, field, lead, OWNER, person } from '../support/platform.js';
import { automation, flow, lit, ref, to, type TestAutomation } from './support.js';

/** An automation reads for the system. A field that is hidden from a role must still never reach that person's browser. */
let p: TestAutomation;
const SECRET = 'Made-up secret';
const component = (name: string, extensionName: string, settings: Readonly<Record<string, NonNullable<FlowScreenField['inputParameters']>[number]['value']>>): FlowScreenField =>
  ({ name, fieldType: 'ComponentInstance', extensionName, inputParameters: Object.entries(settings).map(([key, value]) => ({ name: key, value })) });

beforeAll(async () => {
  p = await automation();
  await p.designs.seed(p.ctx('migration'), [field('Lead.Secret_Note__c', 'Secret Note', { type: 'Text', length: 40, access: { member: 'hidden' } })], { existing: 'keep' });
  await p.records.create(p.ctx(), 'Lead', lead('Alder Tool Co', { Secret_Note__c: SECRET, City: 'Jasper' }));
  const get = { object: 'Lead', storeOutputAutomatically: true };
  await p.use(flow('Show', {
    processType: 'Flow', start: { connector: to('Get_All') }, formulas: [{ name: 'fLength', dataType: 'Number', scale: 0, expression: 'LEN({!Typed})' }],
    recordLookups: [{ ...get, name: 'Get_All', getFirstRecordOnly: false, connector: to('Get_One') }, { ...get, name: 'Get_One', connector: to('Ask') }],
    dynamicChoiceSets: [{ name: 'By_Note', dataType: 'String', object: 'Lead', displayField: 'Secret_Note__c', valueField: 'Id' }, { name: 'By_Company', dataType: 'String', object: 'Lead', displayField: 'Company', valueField: 'Id' }],
    screens: [
      {
        name: 'Ask', connector: to('Done'), fields: [
          component('Rows', 'flowruntime:datatable', { tableData: ref('Get_All'), selectionMode: lit('SINGLE_SELECT'), columns: lit(JSON.stringify([{ apiName: 'Company' }, { apiName: 'Secret_Note__c', customHeaderLabel: 'Between us', hasCustomHeaderLabel: true }])) }),
          component('Own', 'c:card', { record: ref('Get_One'), all: ref('Get_All') }), component('Own_Note', 'c:card', { note: ref('Get_One.Secret_Note__c') }), component('Mail', 'flowruntime:email', { value: lit('{!Get_One.Secret_Note__c}') }),
          { name: '', fieldType: 'ObjectProvided', objectFieldReference: 'Get_One.Secret_Note__c', isRequired: true }, { name: '', fieldType: 'ObjectProvided', objectFieldReference: 'Get_One.City' },
          { name: 'Typed', fieldType: 'InputField', dataType: 'String', defaultValue: ref('Get_One.Secret_Note__c') },
          { name: 'Pick_Note', fieldType: 'DropdownBox', dataType: 'String', choiceReferences: ['By_Note'] }, { name: 'Pick_Company', fieldType: 'DropdownBox', dataType: 'String', choiceReferences: ['By_Company'] },
        ],
      },
      { name: 'Done', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: '{!fLength} {!Rows.firstSelectedRow.Company}' }] },
    ],
  }));
});
afterAll(() => p.db.close());

const caller = () => p.ctx('page', person(MEMBER, 'member'));
const drawn = (v: FlowRunView) => (v.screen!['fields'] as { name: string }[]).map((f) => f.name);

it('sends a hidden field in no component, and the rest as it is', async () => {
  const v = await p.engine.screens.start(caller(), 'Show', { recordId: null });
  const sent = JSON.stringify(v);
  expect(sent).not.toContain(SECRET);
  expect(sent).not.toContain('Between us');
  expect(drawn(v)).toEqual(['Rows', 'Own', 'Get_One.City', 'Pick_Company']);
  expect(v.values['Rows']).toMatchObject({ columns: [{ name: 'Company' }], rows: [{ values: { Company: 'Alder Tool Co' } }] });
  expect(v.values['Own']).toMatchObject({ record: { values: { Company: 'Alder Tool Co' } }, all: [{ values: { Company: 'Alder Tool Co' } }] });
  expect(v.choices['Pick_Company']).toHaveLength(1);
});

it('keeps what a hidden component holds: an answer for it counts for nothing, and nothing asks for it', async () => {
  const v = await p.engine.screens.start(caller(), 'Show', { recordId: null });
  const [row] = (v.values['Rows'] as { rows: { id: string }[] }).rows;
  const done = await p.engine.screens.next(caller(), v.runId, { step: v.step, values: { Typed: 'x', 'Get_One.Secret_Note__c': 'x', Rows: { selectedRows: [row!.id] } } });
  expect(done.errors).toEqual([]);
  expect((done.screen!['fields'] as { fieldText: string }[])[0]!.fieldText).toBe(`${SECRET.length} Alder Tool Co`);
});

it('shows it to a person who may see it', async () => {
  const v = await p.engine.screens.start(p.ctx('page', person(OWNER)), 'Show', { recordId: null });
  expect(drawn(v)).toHaveLength(9);
  expect(v.values).toMatchObject({ Typed: SECRET, 'Get_One.Secret_Note__c': SECRET, Rows: { rows: [{ values: { Secret_Note__c: SECRET } }] }, Own: { record: { values: { Secret_Note__c: SECRET } } } });
  expect(v.choices['Pick_Note']).toMatchObject([{ label: SECRET }]);
});
