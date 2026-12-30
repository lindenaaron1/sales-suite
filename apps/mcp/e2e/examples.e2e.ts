// Every example that get_examples gives is saved on an empty program, so that an AI never learns from one that is refused.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { KINDS } from '../src/formats/index.ts';
import { connectAi, type Ai } from './support/ai.ts';
import { startProgram, type Program } from './support/program.ts';

let program: Program;
let ai: Ai;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url);
});
afterAll(async () => { await ai?.close(); await program?.stop(); });

/** The objects and fields of the examples come first, then what stands on them. */
const ORDER = [...KINDS.filter((k) => k === 'object' || k === 'globalValueSet' || k === 'report'), ...KINDS.filter((k) => !['object', 'globalValueSet', 'report'].includes(k))];

let keys = 0;
describe('the examples', () => {
  test.each(ORDER)('of the kind %s can be saved as they are', async (kind) => {
    const { data } = await ai.ok('get_examples', { kind });
    expect(data.examples).toHaveLength(2);
    for (const example of data.examples as readonly { name: string; label: string; body: Record<string, unknown> }[]) {
      const there = await ai.call('get_design', { kind, name: example.name });
      // What came with the program is saved over itself, and once more under a name of its own.
      const targets = there.error ? [{ name: example.name }] : [{ name: example.name, version: there.data.version as number }, ...(kind === 'pageAssignment' || kind === 'text' || kind === 'setting' ? [] : [{ name: `${example.name}_Copy` }])];
      for (const target of targets) {
        // The key that starts each record's id belongs to one object only. create_object finds a free one, and here the test does.
        const body = kind === 'object' ? { ...example.body, keyPrefix: `z0${keys++}` } : example.body;
        const checked = await ai.ok('check_design', { kind, name: target.name, label: example.label, body });
        expect(checked.text, JSON.stringify(checked.data)).toBe('Nothing is wrong. It can be saved.');
        if (!('version' in target) && (kind === 'object' || kind === 'field')) {
          const { status, body: answer } = await program.call('POST', '/builder/designs', { kind, name: target.name, label: example.label, body });
          expect(status, JSON.stringify(answer)).toBe(200);
          continue;
        }
        const saved = await ai.ok('save_design', { kind, label: example.label, body, ...target });
        expect(saved.data.problems).toBeUndefined();
        if (kind === 'flow' || kind === 'page') expect((await ai.ok('activate_design', { kind, name: target.name })).data.state).toBe('in use');
      }
    }
  });
});

test('the reminder of the examples makes its task three days later, and only for a lead that is still new', async () => {
  const at = (status: string) => ai.ok('test_automation', { name: 'New_Lead_Reminder', path: 'After_three_days', record: { LastName: 'Example', Company: 'Example Yard Care', Phone: '555-0100', Status: status } });
  expect(JSON.stringify((await at('New')).data)).toContain('Call Example');
  expect(JSON.stringify((await at('Contacted')).data)).not.toContain('Call Example');
  const now = await ai.ok('test_automation', { name: 'New_Lead_Reminder', record: { LastName: 'Example', Company: 'Example Yard Care', Phone: '555-0100' } });
  expect(now.text).toContain('Try what happens later with path: After_three_days.');
});

test('every type of field can be made, and shows up on the page', async () => {
  await ai.ok('create_object', { label: 'Visit Sheet', plural_label: 'Visit Sheets', icon: 'house', number_format: 'V-{0000}' });
  await ai.ok('create_object', { label: 'Yard', plural_label: 'Yards', icon: 'leaf' });
  const make = (object: string, input: Record<string, unknown>) => ai.ok('create_field', { object, ...input });
  await make('Visit_Sheet__c', { label: 'Yard', type: 'Lookup', looks_up_to: 'Yard__c', when_deleted: 'delete_too' });
  await make('Visit_Sheet__c', { label: 'Cost', type: 'Currency', required: true, default_value: '100' });
  const plain: readonly Record<string, unknown>[] = [
    { type: 'Text', length: 40, default_value: 'He said "hi" & left', unique: true }, { type: 'TextArea', default_value: 'None' }, { type: 'LongTextArea' }, { type: 'Html' }, { type: 'Number', decimals: 1 }, { type: 'Percent' }, { type: 'Checkbox', default_value: 'true' },
    { type: 'Date', default_value: 'TODAY() + 14' }, { type: 'DateTime' }, { type: 'Time' }, { type: 'Email' }, { type: 'Phone' }, { type: 'Url' }, { type: 'Picklist', values: ['Small', 'Large'], default_value: 'Small' },
    { type: 'MultiselectPicklist', values: ['Mowing', 'Snow'] }, { type: 'AutoNumber', number_format: 'Y-{000}' }, { type: 'EncryptedText' }, { type: 'Location' }, { type: 'Formula', formula: 'Number_Field__c * 2', formula_result: 'Number' },
    { type: 'Summary', summary: { through: 'Visit_Sheet__c.Yard__c', how: 'sum', field: 'Cost__c' } }, { label: 'Big Visits', type: 'Summary', summary: { through: 'Visit_Sheet__c.Yard__c', how: 'count', only_when: [{ field: 'Cost__c', operation: 'greaterThan', value: '150' }] } },
  ];
  for (const f of plain) {
    const label = (f['label'] as string | undefined) ?? `${String(f['type'])} Field`;
    const { data } = await make('Yard__c', { label, ...f });
    expect(data.field).toMatchObject({ label, type: f['type'] });
  }
  const layout = JSON.stringify((await ai.ok('get_design', { kind: 'layout', name: 'Yard__c.Yard Layout' })).data.body);
  for (const f of plain) expect(layout).toContain(`${((f['label'] as string | undefined) ?? `${String(f['type'])} Field`).replaceAll(' ', '_')}__c`);
  expect(layout).toContain('Visit_Sheet__c.Yard__c');

  const yard = await program.call('POST', '/records/Yard__c', { values: { Name: 'Front yard' } });
  expect(yard.status, JSON.stringify(yard.body)).toBe(200);
  // The start values of a form come from the program, so they are asked for the way the form does.
  const start = await program.call('GET', '/records/Yard__c/new-defaults');
  expect(start.body).toMatchObject({ Text_Field__c: 'He said "hi" & left', TextArea_Field__c: 'None', Checkbox_Field__c: true, Picklist_Field__c: 'Small' });
  await program.call('POST', '/records/Visit_Sheet__c', { values: { Yard__c: yard.body.id, Cost__c: 200 } });
  const seen = await program.call('GET', `/records/Yard__c/${yard.body.id}`);
  expect(seen.body.values).toMatchObject({ Summary_Field__c: 200, Big_Visits__c: 1 });
});

test('nothing is said to be wrong in what came with the program', async () => {
  const wrong: string[] = [];
  for (const kind of KINDS.filter((k) => !['field', 'object', 'text'].includes(k))) {
    for (const { name, state } of (await ai.ok('list_designs', { kind })).data.designs as readonly { name: string; state: string }[]) {
      if (state !== 'in use') continue;
      const { data } = await ai.ok('get_design', { kind, name });
      const said = await ai.ok('check_design', { kind, name, label: data.label, body: data.body });
      if (said.text !== 'Nothing is wrong. It can be saved.') wrong.push(`${kind} ${name}: ${JSON.stringify(said.data)}`);
    }
  }
  expect(wrong).toEqual([]);
});
