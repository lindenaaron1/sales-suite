import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { connectAi, type Ai } from './support/ai.ts';
import { startProgram, type Program } from './support/program.ts';

let program: Program;
let ai: Ai;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url);
  await ai.ok('create_object', { label: 'Job', plural_label: 'Jobs', icon: 'wrench' });
  await ai.ok('create_field', { object: 'Job__c', label: 'Price', type: 'Currency' });
  await ai.ok('create_field', { object: 'Job__c', label: 'Phone', type: 'Phone' });
  await ai.ok('create_field', { object: 'Job__c', label: 'Step', type: 'Picklist', values: ['New', 'Done'] });
});
afterAll(async () => { await ai?.close(); await program?.stop(); });

/** Everything that is built, by kind and name, with its version. */
const built = async (): Promise<readonly string[]> => (await program.call('GET', '/builder/history')).body.entries.map((e: { id: string }) => e.id);
let before: readonly string[];
beforeEach(async () => { before = await built(); });

/** It is refused with words that help, and nothing half-made stays. */
async function refused(tool: string, input: Record<string, unknown>, ...words: readonly string[]): Promise<void> {
  const said = await ai.call(tool, input);
  expect(said.error, said.text).toBe(true);
  for (const w of words) expect(said.text).toContain(w);
  expect(said.text).not.toMatch(/undefined|\[object|Error:.*Error:/);
  expect(await built()).toEqual(before);
}
const list = (more: Record<string, unknown>) => ({ kind: 'listView', name: 'Job__c.Mine', label: 'Mine', body: { label: 'Mine', filterScope: 'Everything', columns: ['Name'], ...more } });
const page = (componentName: string) => ({
  kind: 'page', name: 'Other_Page', label: 'Other Page',
  body: { type: 'RecordPage', masterLabel: 'Other Page', sobjectType: 'Job__c', template: { name: 'flexipage:recordHomeTemplateDesktop' }, flexiPageRegions: [{ name: 'main', type: 'Region', itemInstances: [{ componentInstance: { componentName, identifier: 'one', componentInstanceProperties: [] } }] }] },
});

test('a field that is missing', async () => {
  await refused('save_design', list({ columns: ['Name', 'Phone'] }), 'There is no field "Phone" on Job__c.', 'Did you mean Phone__c?');
  await refused('save_design', list({ filters: [{ field: 'Cost__c', operation: 'equals', value: '1' }] }), 'Cost__c');
  await refused('save_design', { kind: 'compactLayout', name: 'Job__c.Top', label: 'Top', body: { label: 'Top', fields: ['Name', 'Telephone__c'] } }, 'There is no field "Telephone__c" on Job__c.');
  await refused('save_design', { kind: 'layout', name: 'Job__c.Other', label: 'Other', body: { layoutSections: [{ label: 'All', style: 'OneColumn', layoutColumns: [{ layoutItems: [{ field: 'Nothing__c', behavior: 'Edit' }] }] }], relatedLists: [{ relatedList: 'Visit__c.Job__c' }] } }, 'Nothing__c', 'There is no object "Visit__c".');
  await refused('save_design', { kind: 'report', name: 'Jobs_Report', label: 'Jobs', body: { name: 'Jobs', format: 'Tabular', reportType: 'Job__c', columns: [{ field: 'Name' }, { field: 'Cost__c' }] } }, 'Cost__c');
  await refused('save_design', { kind: 'path', name: 'Job__c.Steps', label: 'Steps', body: { masterLabel: 'Steps', active: true, object: 'Job__c', picklistField: 'Step__c', recordTypeName: '__MASTER__', pathAssistantSteps: [{ picklistValueName: 'Finished', fieldNames: [] }] } }, 'has no value "Finished"', 'New, Done');
  const board = (groupBy: string) => ({ kind: 'setting', name: 'List_Settings_Job__c', label: 'List view settings: Job', body: { object: 'Job__c', display: 'kanban', kanban: { groupBy, summarizeBy: 'Price__c' } } });
  await refused('save_design', board('Status__c'), 'There is no field "Status__c" on Job__c.');
  await refused('create_field', { object: 'Nowhere__c', label: 'Price', type: 'Currency' }, 'not there');
  await refused('create_field', { object: 'Job__c', label: 'Yard', type: 'Lookup', looks_up_to: 'Yard__c' }, 'not there');
});

test('a formula that is wrong', async () => {
  await refused('create_field', { object: 'Job__c', label: 'Double', type: 'Formula', formula: 'Pris__c * 2', formula_result: 'Currency' }, 'Field Pris__c does not exist');
  await refused('create_field', { object: 'Job__c', label: 'Double', type: 'Formula', formula: 'IF(Price__c > 1, 2', formula_result: 'Currency' });
  await refused('save_design', { kind: 'validationRule', name: 'Job__c.Rule', label: 'Rule', body: { active: true, errorConditionFormula: 'Pris__c < 0', errorMessage: 'No.' } }, 'Pris__c');
  const formula = (words: string, formula_result: string) => ai.ok('check_design', { object: 'Job__c', formula: words, formula_result });
  expect((await formula('Price__c * 2', 'Currency')).text).toBe('The formula is right.');
  expect((await formula('Pris__c * 2', 'Currency')).text).toContain('Pris__c');
  expect((await formula('Price__c * 2', 'Checkbox')).text).toContain('wrong');
});

test('a component that is not known', async () => {
  await refused('save_design', page('force:nothing'), 'The component force:nothing does not exist');
  const checked = await ai.ok('check_design', page('force:nothing'));
  expect(checked.text).toBe('This has to be corrected:');
  expect(checked.data.problems[0].says).toContain('force:nothing');
  expect(await built()).toEqual(before);
});

test('a name that is used already', async () => {
  await refused('create_object', { label: 'Job', plural_label: 'Jobs', icon: 'wrench' }, 'There is already an object named "Job__c".');
  await refused('create_field', { object: 'Job__c', label: 'Price', type: 'Number' }, 'already');
  await refused('create_app', { label: 'Sales', icon: 'star', color: '#0B827C', tabs: ['Job__c'] }, 'already');
  await refused('save_design', { ...list({}), name: 'Job__c.All' }, 'already');
});

test('an app or a dashboard that leads nowhere', async () => {
  await refused('create_app', { label: 'Yard Work', icon: 'star', color: '#0B827C', tabs: ['Job__c', 'Yard__c'] }, 'There is no tab "Yard__c".');
  await refused('create_app', { label: 'Yard Work', icon: 'truck', color: 'green', tabs: ['Job__c'] }, '"icon" has to be one of:', '#0B827C');
  await refused('save_design', { kind: 'dashboard', name: 'Numbers', label: 'Numbers', body: { title: 'Numbers', dashboardType: 'LoggedInUser', gridColumns: 12, dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { title: 'Money', componentType: 'Metric', report: 'No_Such_Report', chartSummary: { aggregate: 'RowCount' } } }] } }, 'No_Such_Report');
});

test('inputs that a tool does not take', async () => {
  await refused('create_field', { object: 'Job__c', label: 'Size', type: 'Dropdown' }, '"type" has to be one of: Text');
  await refused('create_field', { object: 'Job__c', type: 'Text' }, '"label" is missing.');
  await refused('create_field', { object: 'Job__c', label: 'Size', type: 'Picklist' }, '"values" is missing');
  await refused('create_field', { object: 'Job__c', label: 'Size', type: 'Text', values: ['A'] }, '"values" is only for Picklist');
  await refused('create_field', { object: 'Job__c', label: 'Size', type: 'Text', color: 'red' }, 'create_field does not take "color".', 'It takes: object, label');
  await refused('save_design', { kind: 'object', name: 'Yard__c', label: 'Yard', body: {} }, 'create_object');
  await refused('save_design', { ...list({}), kind: 'window' }, '"kind" has to be one of: object');
  await refused('nothing_like_it', {}, 'There is no tool "nothing_like_it".');
});

test('a version that is not the newest any more', async () => {
  const { data } = await ai.ok('get_design', { kind: 'listView', name: 'Job__c.All' });
  await ai.ok('save_design', { kind: 'listView', name: 'Job__c.All', version: data.version, body: { ...data.body, columns: ['Name', 'Price__c'] } });
  before = await built();
  await refused('save_design', { kind: 'listView', name: 'Job__c.All', version: data.version, body: data.body }, 'was saved in the meantime');
});

test('a change that would lose values waits for the person\'s yes, and the tool offers no way around', async () => {
  await ai.ok('create_field', { object: 'Job__c', label: 'Size', type: 'Text' });
  const { body: job } = await program.call('POST', '/records/Job__c', { values: { Name: 'Front yard', Size__c: 'large' } });
  const { data } = await ai.ok('get_design', { kind: 'field', name: 'Job__c.Size__c' });
  before = await built();
  const number = { kind: 'field', name: 'Job__c.Size__c', version: data.version, body: { ...data.body, type: 'Number', precision: 18, scale: 0 } };
  await refused('save_design', number, 'Nothing was changed yet: your person has to say yes first.');
  await refused('save_design', { ...number, values_may_be_lost: true }, 'save_design does not take "values_may_be_lost".');
  expect((await program.call('GET', `/records/Job__c/${job.id}`)).body.values.Size__c).toBe('large');
});

test('an automation with a mistake is kept, but it can not be switched on', async () => {
  const body = { label: 'Bad', processType: 'AutoLaunchedFlow', status: 'Active', start: { object: 'Job__c', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Step_one' } }, recordCreates: [{ name: 'Step_one', label: 'One', object: 'Task', inputAssignments: [{ field: 'Nothing__c', value: { stringValue: 'x' } }] }] };
  const saved = await ai.ok('save_design', { kind: 'flow', name: 'Bad', label: 'Bad', body });
  expect(saved.text).toContain('can\'t be switched on before the problems are corrected');
  expect(saved.data.problems.join()).toContain('Nothing__c');
  before = await built();
  await refused('activate_design', { kind: 'flow', name: 'Bad' }, 'can\'t be activated', 'Nothing__c');
});

test('the list of an own object starts out as a board', async () => {
  await ai.ok('save_design', { kind: 'setting', name: 'List_Settings_Job__c', label: 'List view settings: Job', body: { object: 'Job__c', display: 'kanban', kanban: { groupBy: 'Step__c', summarizeBy: 'Price__c' } } });
  expect((await ai.ok('get_design', { kind: 'setting', name: 'List_Settings_Job__c' })).data.body).toMatchObject({ display: 'kanban', kanban: { groupBy: 'Step__c' } });
});

test('a list or an object that arrives as text is understood', async () => {
  const { body, ...rest } = list({ columns: ['Name', 'Price__c'] });
  await ai.ok('save_design', { ...rest, body: JSON.stringify(body) });
  expect((await ai.ok('get_design', { kind: 'listView', name: 'Job__c.Mine' })).data.body.columns).toEqual(['Name', 'Price__c']);
});
