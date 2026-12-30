import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { faultText } from '../../src/automation/advance-data.js';
import { mergePaths, namesInFormulas, replaceMerges } from '../../src/automation/references.js';
import type { SaveHook } from '../../src/contracts.js';
import { lead } from '../support/platform.js';
import { quickly } from '../support/quickly.js';
import { automation, flow, lit, ref, set, to, type TestAutomation } from './support.js';

/** A lead with Do Not Call must be saved, whatever an automation does. */
const rules: SaveHook = { name: 'rules', mustSave: ({ object, record }) => object === 'Lead' && record.values['DoNotCall'] === true };

let p: TestAutomation;
beforeAll(async () => { p = await automation({}, [rules]); });
afterAll(() => p.db.close());

const used = new Set<string>();
const use: TestAutomation['use'] = async (...flows) => { for (const f of flows) used.add(f.name); await p.use(...flows); };
afterEach(async () => { await p.off(...used); used.clear(); });

const start = (element: string) => ({ connector: to(element), object: 'Lead', triggerType: 'RecordAfterSave' as const, recordTriggerType: 'CreateAndUpdate' as const });
const save = (name: string, more = {}) => p.records.create(p.ctx(), 'Lead', lead(name, more));
const companies = async () => (await p.rows('Lead', ['Company'])).map((r) => r['Company']);

describe('an automation without an end', () => {
  it('that creates records which start it again stops the save and leaves nothing behind', async () => {
    const make = (name: string) => ({ name, object: 'Lead', inputAssignments: [{ field: 'Company', value: lit(`Copy ${name}`) }, { field: 'LastName', value: lit('Made') }] });
    await use(flow('Copies', { start: start('One'), recordCreates: [{ ...make('One'), connector: to('Two') }, make('Two')] }));
    const why = await save('First Co').then(() => '', (error: Error) => error.message);
    expect(why).toMatch(/the automation “Copies” failed.*keep setting each other off/);
    expect(why.match(/the automation “/g)).toHaveLength(1);
    expect(await companies()).toEqual([]);
  });

  it('says why at the end of a chain once, not again for every automation in between', () => {
    const chain = (depth: number): string => (depth === 0 ? 'FIELD_CUSTOM_VALIDATION_EXCEPTION: Fill in the city'
      : `CANNOT_EXECUTE_FLOW_TRIGGER: We can't save this record because the automation “Flow ${depth}” failed. ${faultText('create', chain(depth - 1))}`);
    const why = faultText('create', chain(9));
    expect(why.match(/the automation “/g)).toHaveLength(1);
    expect(why).toContain('Fill in the city');
  });

  it('that goes round between two searches stops after 100 of them, and takes no fault path', async () => {
    const get = (name: string, next: string) => ({ name, object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, filters: [{ field: 'City', operator: 'EqualTo' as const, value: lit('Ashton') }], connector: to(next), faultConnector: to(next) });
    await use(flow('Round', { start: start('A'), recordLookups: [get('A', 'B'), get('B', 'A')] }));
    await expect(save('Round Co')).rejects.toThrow('Too many searches at once: automations can have 100 at most.');
    await expect(p.engine.run(p.ctx(), 'Round')).rejects.toThrow('Too many searches');
    expect(await companies()).toEqual([]);
  });

  it('that only goes round by itself stops too', async () => {
    await use(flow('Spins', { start: start('Add'), variables: [{ name: 'n', dataType: 'Number', scale: 0 }], assignments: [{ name: 'Add', assignmentItems: [set('n', 1, 'Add')], connector: to('Add') }] }));
    await expect(save('Spin Co')).rejects.toThrow(/takes too long|over the limit/);
  }, 60_000);

  it('that doubles a text or a list stops before the memory is full, and may take its fault path', async () => {
    await use(
      flow('Text', { start: { connector: to('Twice') }, variables: [{ name: 't', dataType: 'String', value: lit('abc') }, { name: 'why', dataType: 'String', isOutput: true }],
        assignments: [{ name: 'Twice', assignmentItems: [set('t', ref('t'), 'Add')], connector: to('Twice') }] }),
      flow('List', { start: { connector: to('First') }, variables: [{ name: 'l', dataType: 'String', isCollection: true }],
        assignments: [{ name: 'First', assignmentItems: [set('l', 'a', 'Add')], connector: to('Twice') }, { name: 'Twice', assignmentItems: [set('l', ref('l'), 'Add')], connector: to('Twice') }] }),
    );
    await expect(p.engine.run(p.ctx(), 'Text')).rejects.toThrow('t is too long: a text can have 1,000,000 characters at most.');
    await expect(p.engine.run(p.ctx(), 'List')).rejects.toThrow('l has too many items: a collection can have 50,000 at most.');
  });

  it('does not stop a record that must be saved', async () => {
    const get = (name: string, next: string) => ({ name, object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, connector: to(next), filters: [{ field: 'City', operator: 'EqualTo' as const, value: lit('Ashton') }] });
    await use(flow('Round', { start: start('A'), recordLookups: [get('A', 'B'), get('B', 'A')] }));
    await save('Listed Co', { DoNotCall: true });
    expect(await companies()).toEqual(['Listed Co']);
  });
});

it('one refused record of a batch does not use up the limits of the others', async () => {
  await use(
    flow('Notes', { start: start('Note'), recordCreates: [{ name: 'Note', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('{!$Record.City}') }, { field: 'WhoId', value: ref('$Record.Id') }] }] }),
    flow('Reads', {
      start: { ...start('Find'), object: 'Task' }, recordLookups: [{ name: 'Find', object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, connector: to('Bad'), filters: [{ field: 'Id', operator: 'EqualTo', value: ref('$Record.WhoId') }] }],
      decisions: [{ name: 'Bad', rules: [{ name: 'Is_Bad', conditions: [{ leftValueReference: '$Record.Subject', operator: 'EqualTo', rightValue: lit('Nowhere') }], connector: to('No') }] }],
      customErrors: [{ name: 'No', customErrorMessages: [{ errorMessage: 'Not from Nowhere.', isFieldError: false }] }],
    }),
  );
  const saved = await p.records.saveMany(p.ctx(), 'Lead', Array.from({ length: 180 }, (_, i) => ({ values: lead(`Batch ${i}`, { City: i === 90 ? 'Nowhere' : 'Ashton' }) })));
  expect(saved.flatMap((s, i) => (s.ok ? [] : [i]))).toEqual([90]);
}, 60_000);

describe('a Wait element', () => {
  const wait = { name: 'Pause', waitEvents: [{ name: 'E', offset: 1, offsetUnit: 'Hours' as const }] };

  it('is refused right after a save and allowed on a scheduled path', async () => {
    const wrong = async (body: Parameters<typeof flow>[1]) => (await p.engine.validate(p.ctx('builder'), flow('Later', body))).filter((x) => x.severity === 'error').map((x) => `${x.at}: ${x.message}`);
    expect(await wrong({ start: start('Pause'), waits: [wait] })).toEqual(["Pause: A Wait element can't be used in the part that runs right after the save. Put it on a scheduled path."]);
    expect(await wrong({ start: { ...start('Pause'), connector: null, scheduledPaths: [{ name: 'Async', pathType: 'AsyncAfterCommit', connector: to('Pause') }] }, waits: [wait] })).toEqual([]);
  });

  it('that comes from an automation it runs stops the save, and is not forgotten in silence', async () => {
    await use(flow('Waits', { start: { connector: to('Pause') }, waits: [wait] }), flow('Calls', { start: start('Sub'), subflows: [{ name: 'Sub', flowName: 'Waits' }] }));
    await expect(save('Waiting Co')).rejects.toThrow("A Wait element can't be used in the part that runs right after the save.");
  });
});

describe('a resource that uses itself', () => {
  const says = (text: string) => ({ start: { connector: to('Say') }, variables: [{ name: 'out', dataType: 'String', isOutput: true }], assignments: [{ name: 'Say', assignmentItems: [set('out', text)] }] });
  const wrong = async (body: Parameters<typeof flow>[1]) => (await p.engine.validate(p.ctx('builder'), flow('Around', { ...says('{!A}'), ...body }))).filter((x) => x.severity === 'error').map((x) => `${x.at}: ${x.message}`);
  const itself = (name: string) => `${name}: ${name} uses itself, directly or through another resource. Take {!${name}} out of it.`;

  it('is refused when the automation is saved', async () => {
    expect(await wrong({ textTemplates: [{ name: 'A', text: 'Hello {!A}' }] })).toEqual([itself('A')]);
    expect(await wrong({ textTemplates: [{ name: 'A', text: '{!B}' }, { name: 'C', text: '{!A} and {!B}' }], formulas: [{ name: 'B', dataType: 'String', expression: '{!C} & "x"' }] })).toEqual([itself('A'), itself('C')]);
    expect(await wrong({ choices: [{ name: 'A', choiceText: 'Not {!A}', dataType: 'String' }] })).toEqual([itself('A')]);
    expect(await wrong({ textTemplates: [{ name: 'A', text: '{!B}{!B} {!out}' }, { name: 'B', text: 'x' }] })).toEqual([]);
  });

  it('stops an automation that runs all the same, with the reason', async () => {
    await use(
      flow('Text', { ...says('{!A}'), textTemplates: [{ name: 'A', text: 'Hello {!A}{!A}' }] }),
      flow('Formula', { ...says('{!A}'), formulas: [{ name: 'A', dataType: 'String', expression: '{!A} & "x"' }] }),
      flow('Page', { processType: 'Flow', start: { connector: to('Ask') }, textTemplates: [{ name: 'A', text: '<b>{!A}</b>' }], screens: [{ name: 'Ask', fields: [{ name: 'Words', fieldType: 'DisplayText', fieldText: '{!A}' }] }] }),
    );
    await expect(p.engine.run(p.ctx(), 'Text')).rejects.toThrow('A uses itself, or too many others inside each other.');
    await expect(p.engine.run(p.ctx(), 'Formula')).rejects.toThrow('refers to itself');
    const page = await p.engine.screens.start(p.ctx(), 'Page', {}).then((v) => JSON.stringify(v), (error: Error) => error.message);
    expect(page).toContain('A uses itself, or too many others inside each other.');
  });

  it('is not needed to make one that takes for ever', async () => {
    const doubled = Array.from({ length: 22 }, (_, i) => ({ name: `T${i}`, text: i === 0 ? '' : `{!T${i - 1}}{!T${i - 1}}` }));
    await use(flow('Doubled', { ...says('{!T21}'), textTemplates: doubled }), flow('Chain', { ...says('{!T21}'), textTemplates: doubled.map((t, i) => ({ ...t, text: i === 0 ? 'end' : `{!T${i - 1}}.` })) }));
    await expect(p.engine.run(p.ctx(), 'Doubled')).rejects.toThrow('uses too many others.');
    expect(await p.engine.run(p.ctx(), 'Chain')).toEqual({ out: `end${'.'.repeat(21)}` });
  }, 60_000);
});

it('the names in a formula are found at once, also beside a long word', () => {
  const names = (expression: string): string[] => namesInFormulas({ expression });
  expect(names('$Record.City & a$b.c + Get_Boat.Lead__r.Company - 1.5 & x .y')).toEqual(['$Record.City', '$b.c', 'Get_Boat.Lead__r.Company', '1.5']);
  quickly((n) => expect(names(`${'A'.repeat(n)} & $User.City`)).toEqual(['$User.City']));
});

it('a reference that is never closed is read at once', async () => {
  for (const length of [2_000, 100_000]) {
    const open = `{!${' '.repeat(length)}`;
    const began = performance.now();
    expect(mergePaths(open)).toEqual([]);
    expect(replaceMerges(open, () => 'x')).toBe(open);
    expect(performance.now() - began).toBeLessThan(1_000);
  }
  expect(mergePaths('{! Get_Lead.City } {!A}')).toEqual(['Get_Lead.City', 'A']);
  expect(replaceMerges('{! A }-{!B}', (path) => path.toLowerCase())).toBe('a-b');
}, 60_000);
