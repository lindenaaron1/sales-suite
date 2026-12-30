import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ELEMENT_KINDS, RESOURCE_KINDS } from '../../../../packages/platform/src/automation/metadata.js';
import { serverWorld, type ServerWorld } from './world.js';

/** Every form an automation can have is kept and can be switched on: each element, each resource, and each way to give it a value. */
let world: ServerWorld;
const D = '/builder/designs';
beforeAll(async () => { world = await serverWorld({ leads: 2 }); }, 180_000);
afterAll(() => world.close());

type Body = Readonly<Record<string, unknown>>;
const to = (targetReference: string) => ({ targetReference });
const lit = (stringValue: string) => ({ stringValue });
const ref = (elementReference: string) => ({ elementReference });
const when = (leftValueReference: string, operator: string, rightValue?: object) => ({ leftValueReference, operator, ...(rightValue && { rightValue }) });
const by = (field: string, value: string) => ({ filterLogic: 'and', filters: [{ field, operator: 'EqualTo', value: lit(value) }] });
const input = (name: string, dataType: string, more: object = {}) => ({ name, dataType, isCollection: false, isInput: false, isOutput: false, ...more });
const made = (first: string, more: object, by_: object = {}): Body => ({ processType: 'AutoLaunchedFlow', status: 'Active', start: { connector: to(first), ...by_ }, ...more });
const onLead = { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update' };
const allLeads = { name: 'Leads', label: 'Leads', object: 'Lead', ...by('Status', 'New'), getFirstRecordOnly: false, storeOutputAutomatically: true };
const account = { name: 'One', label: 'One', object: 'Account' };
const field = (fieldType: string, name: string, more: object = {}) => ({ name, fieldType, fieldText: name, isRequired: false, ...more });
const part = (name: string, extensionName: string, settings: Readonly<Record<string, object>>, more: object = {}) =>
  ({ name, fieldType: 'ComponentInstance', extensionName, isRequired: true, storeOutputAutomatically: true, inputParameters: Object.entries(settings).map(([key, value]) => ({ name: key, value })), ...more });

const FORMS: Readonly<Record<string, Body>> = {
  Called: made('Say', {
    variables: [input('which', 'String', { isInput: true }), input('many', 'Number', { isInput: true, scale: 0 }), input('list', 'String', { isInput: true, isCollection: true }), input('answer', 'String', { isOutput: true })],
    assignments: [{ name: 'Say', label: 'Say', assignmentItems: [{ assignToReference: 'answer', operator: 'Assign', value: ref('which') }] }],
  }),
  Calls_with_inputs: made('Leads', {
    variables: [input('got', 'String')], recordLookups: [{ ...allLeads, connector: to('Call') }],
    subflows: [{
      name: 'Call', label: 'Call', flowName: 'Called', connector: to('Again'),
      inputAssignments: [{ name: 'which', value: lit('Alder') }, { name: 'many', value: { numberValue: 3 } }, { name: 'list' }], outputAssignments: [{ assignToReference: 'got', name: 'answer' }],
    }, { name: 'Again', label: 'Again', flowName: 'Called', storeOutputAutomatically: true, inputAssignments: [{ name: 'which', value: ref('got') }] }],
  }),
  Values_and_ways: made('Leads', {
    variables: [
      input('text', 'String', { value: lit('a') }), input('lines', 'String', { isCollection: true }), input('count', 'Number', { scale: 2 }), input('sure', 'Boolean', { value: { booleanValue: true } }),
      input('day', 'Date'), input('moment', 'DateTime'), input('money', 'Currency', { scale: 2 }), input('one', 'SObject', { objectType: 'Lead' }), input('all', 'SObject', { objectType: 'Lead', isCollection: true }),
    ],
    constants: [{ name: 'Limit', dataType: 'Number', value: { numberValue: 5 } }], formulas: [{ name: 'Tomorrow', dataType: 'Date', expression: 'TODAY() + 1' }],
    textTemplates: [{ name: 'Words', text: '<p>{!text}</p>', isViewedAsPlainText: true }], stages: [{ name: 'First', label: 'First', isActive: true, stageOrder: 1 }],
    recordLookups: [{ ...allLeads, connector: to('Set') }],
    assignments: [{
      name: 'Set', label: 'Set', connector: to('Which'), assignmentItems: [
        { assignToReference: 'text', operator: 'Assign', value: ref('Words') }, { assignToReference: 'text', operator: 'Add', value: lit('b') }, { assignToReference: 'lines', operator: 'AddItem', value: lit('c') },
        { assignToReference: 'lines', operator: 'AddAtStart', value: lit('d') }, { assignToReference: 'lines', operator: 'RemoveFirst', value: lit('c') }, { assignToReference: 'lines', operator: 'RemoveAll', value: lit('c') },
        { assignToReference: 'lines', operator: 'RemoveBeforeFirst', value: lit('c') }, { assignToReference: 'lines', operator: 'RemoveAfterFirst', value: lit('c') }, { assignToReference: 'lines', operator: 'RemovePosition', value: { numberValue: 1 } },
        { assignToReference: 'lines', operator: 'RemoveUncommon', value: ref('lines') }, { assignToReference: 'count', operator: 'AssignCount', value: ref('Leads') }, { assignToReference: 'count', operator: 'Subtract', value: ref('Limit') },
        { assignToReference: 'day', operator: 'Assign', value: ref('Tomorrow') }, { assignToReference: 'day', operator: 'Assign', value: { dateValue: '2027-01-31' } }, { assignToReference: 'moment', operator: 'Assign', value: { dateTimeValue: '2027-01-31T09:00:00.000Z' } },
        { assignToReference: 'sure', operator: 'Assign', value: { booleanValue: false } }, { assignToReference: 'money', operator: 'Assign', value: { formulaExpression: '{!count} * 2' } },
        { assignToReference: 'one.Company', operator: 'Assign', value: lit('Alder') }, { assignToReference: 'all', operator: 'Add', value: ref('Leads') }, { assignToReference: 'text', operator: 'Assign' },
      ],
    }],
    decisions: [{
      name: 'Which', label: 'Which', defaultConnectorLabel: 'Else', defaultConnector: to('Each'),
      rules: [
        { name: 'Yes', label: 'Yes', conditionLogic: 'or', conditions: [when('text', 'EqualTo', lit('a')), when('Leads', 'IsEmpty', { booleanValue: true }), when('count', 'GreaterThan', { numberValue: 1 })], connector: { ...to('Each'), isGoTo: true } },
        { name: 'Other', label: 'Other', conditionLogic: '1 AND (2 OR 3)', conditions: [when('text', 'IsBlank', { booleanValue: false }), when('text', 'StartsWith', lit('a')), when('text', 'Contains', lit('b'))] },
      ],
    }],
    loops: [{ name: 'Each', label: 'Each', collectionReference: 'Leads', iterationOrder: 'Asc', nextValueConnector: to('Note'), noMoreValuesConnector: to('Loop_all') }, { name: 'Loop_all', label: 'All', collectionReference: 'all', assignNextValueToReference: 'one', iterationOrder: 'Desc' }],
  }),
  Collections: made('Leads', {
    recordLookups: [{ ...allLeads, connector: to('Sorted') }],
    collectionProcessors: [
      { name: 'Sorted', label: 'Sorted', collectionProcessorType: 'SortCollectionProcessor', elementSubtype: 'SortCollectionProcessor', collectionReference: 'Leads', limit: { numberValue: 2 }, sortOptions: [{ sortField: 'Company', sortOrder: 'Desc', doesPutEmptyStringAndNullFirst: false }], connector: to('Kept') },
      { name: 'Kept', label: 'Kept', collectionProcessorType: 'FilterCollectionProcessor', elementSubtype: 'FilterCollectionProcessor', collectionReference: 'Leads', conditionLogic: 'and', conditions: [when('currentItem_Kept.Company', 'NotEqualTo', lit('x'))], connector: to('By_formula') },
      { name: 'By_formula', label: 'By formula', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Leads', formula: '{!currentItem_By_formula.Company} = "a"', connector: to('Mapped') },
    ],
    transforms: [
      { name: 'Mapped', label: 'Mapped', dataType: 'SObject', objectType: 'Contact', isCollection: true, connector: to('Mapped_one'), transformValues: [{ transformValueReference: 'Leads', transformValueActions: [{ transformType: 'Map', outputFieldApiName: 'LastName', value: lit('Alder') }] }] },
      { name: 'Mapped_one', label: 'Mapped one', dataType: 'SObject', objectType: 'Contact', isCollection: false, connector: to('Counted'), transformValues: [{ transformValueActions: [{ transformType: 'Map', outputFieldApiName: 'LastName', value: ref('$User.LastName') }, { transformType: 'Map', outputFieldApiName: 'FirstName' }] }] },
      { name: 'Counted', label: 'Counted', dataType: 'Number', isCollection: false, connector: to('Summed'), transformValues: [{ transformValueReference: 'Leads', transformValueActions: [{ transformType: 'Count' }] }] },
      { name: 'Summed', label: 'Summed', dataType: 'Number', isCollection: false, transformValues: [{ transformValueReference: 'Leads', transformValueActions: [{ transformType: 'Sum', inputParameters: [{ name: 'fieldApiName', value: lit('AnnualRevenue') }] }] }] },
    ],
  }),
  Records: made('Get_into', {
    variables: [input('id', 'String'), input('name', 'String'), input('held', 'SObject', { objectType: 'Account' })],
    recordLookups: [
      { name: 'Get_into', label: 'Get into', object: 'Account', ...by('Name', 'Alder'), getFirstRecordOnly: true, sortField: 'Name', sortOrder: 'Asc', queriedFields: ['Id', 'Name'], outputReference: 'held', connector: to('Get_fields') },
      { name: 'Get_fields', label: 'Get fields', object: 'Account', ...by('Name', 'Alder'), getFirstRecordOnly: true, assignNullValuesIfNoRecordsFound: true, outputAssignments: [{ assignToReference: 'name', field: 'Name' }], connector: to('One') },
    ],
    recordCreates: [
      { ...account, inputAssignments: [{ field: 'Name', value: lit('Alder') }, { field: 'Phone' }], assignRecordIdToReference: 'id', connector: to('Two'), faultConnector: to('Undo') },
      { name: 'Two', label: 'Two', inputReference: 'held', connector: to('Matching') },
      { ...account, name: 'Matching', operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultMatchingRecords: 'SkipAllRecords', ...by('Name', 'Alder'), inputAssignments: [{ field: 'Name', value: lit('Alder') }], connector: to('Change') },
    ],
    recordUpdates: [
      { name: 'Change', label: 'Change', object: 'Account', ...by('Name', 'Alder'), inputAssignments: [{ field: 'Phone', value: lit('555-0100') }], connector: to('Change_one') },
      { name: 'Change_one', label: 'Change one', inputReference: 'held', connector: to('Undo') },
    ],
    recordDeletes: [{ name: 'Undo', label: 'Undo', object: 'Account', ...by('Name', 'Nobody'), connector: to('Undo_one') }, { name: 'Undo_one', label: 'Undo one', inputReference: 'held' }],
  }),
  Actions: made('Post', {
    variables: [input('to', 'String', { isCollection: true }), input('id', 'String')],
    actionCalls: [
      { name: 'Post', label: 'Post', actionName: 'customNotificationAction', actionType: 'customNotificationAction', storeOutputAutomatically: true, connector: to('Mail'), faultConnector: to('Mail'), inputParameters: [{ name: 'recipientIds', value: ref('to') }, { name: 'title', value: lit('Hello') }, { name: 'body', value: lit('Hello') }] },
      { name: 'Mail', label: 'Mail', actionName: 'emailSimple', actionType: 'emailSimple', storeOutputAutomatically: true, inputParameters: [{ name: 'emailAddresses', value: lit('someone@example.com') }, { name: 'emailSubject', value: lit('Hello') }, { name: 'emailBody', value: lit('Hello') }] },
    ],
  }),
  Before_the_save: made('Fill', {
    assignments: [{ name: 'Fill', label: 'Fill', assignmentItems: [{ assignToReference: '$Record.Company', operator: 'Assign', value: lit('Alder') }] }],
  }, { object: 'Lead', triggerType: 'RecordBeforeSave', recordTriggerType: 'CreateAndUpdate', filterFormula: 'ISCHANGED({!$Record.Company})' }),
  After_the_save: made('Itself', {
    recordUpdates: [{ name: 'Itself', label: 'Itself', inputReference: '$Record', filterLogic: 'and', filters: [{ field: 'Status', operator: 'EqualTo', value: lit('New') }], inputAssignments: [{ field: 'Company', value: ref('$Record__Prior.Company') }] }],
    waits: [
      { name: 'Days', label: 'Days', elementSubtype: 'WaitDuration', waitEvents: [{ name: 'Resumed', label: 'Resumed', conditionLogic: 'and', offset: 1, offsetUnit: 'Days', connector: to('Until') }] },
      { name: 'Until', label: 'Until', elementSubtype: 'WaitDate', defaultConnector: to('Older'), defaultConnectorLabel: 'Else', waitEvents: [
        { name: 'Then', label: 'Then', conditionLogic: 'and', conditions: [when('$Record.Company', 'IsNull', { booleanValue: false })], resumeDate: '2027-01-31', resumeTime: '09:00:00.000Z', connector: to('Older') },
        { name: 'Or_then', label: 'Or then', resumeDateReference: '$Record.CreatedDate', offset: -1, offsetUnit: 'Hours', conditions: [when('$Record.Company', 'IsNull', { booleanValue: true })] },
      ] },
      { name: 'Older', label: 'Older', waitEvents: [{ name: 'Alarm', label: 'Alarm', eventType: 'AlarmEvent', conditionLogic: 'and', inputParameters: [{ name: 'AlarmTime', value: ref('$Flow.CurrentDateTime') }, { name: 'TimeOffset', value: { numberValue: 1 } }, { name: 'TimeOffsetUnit', value: lit('Hours') }] }] },
    ],
  }, {
    ...onLead, ...by('Status', 'New'), doesRequireRecordChangedToMeetCriteria: true, scheduledPaths: [
      { name: 'Later', label: 'Later', offsetNumber: 1, offsetUnit: 'Days', timeSource: 'RecordTriggerEvent', connector: to('Days') }, { name: 'Around', label: 'Around', offsetNumber: -1, offsetUnit: 'Hours', timeSource: 'RecordField', recordField: 'CreatedDate', connector: to('Days') },
      { pathType: 'AsyncAfterCommit', connector: to('Days') },
    ],
  }),
  Before_the_delete: made('Stop', { customErrors: [{ name: 'Stop', label: 'Stop', customErrorMessages: [{ errorMessage: 'It stays.', isFieldError: false }] }] }, { object: 'Lead', triggerType: 'RecordBeforeDelete', recordTriggerType: 'Delete' }),
  Stops_a_save: made('Stop', { customErrors: [{ name: 'Stop', label: 'Stop', customErrorMessages: [{ errorMessage: 'Not this one.', isFieldError: true, fieldSelection: 'Company' }] }] }, { ...onLead, ...by('Company', 'Never Works') }),
  Every_night: made('Leads', { recordLookups: [allLeads] }, { triggerType: 'Scheduled', schedule: { frequency: 'Daily', startDate: '2027-01-04', startTime: '08:00:00.000Z' } }),
  Every_week_each: made('Task', { recordCreates: [{ name: 'Task', label: 'Task', object: 'Task', inputAssignments: [{ field: 'Subject', value: lit('Call') }, { field: 'WhoId', value: ref('$Record.Id') }] }] }, { triggerType: 'Scheduled', object: 'Lead', ...by('Status', 'New'), schedule: { frequency: 'Weekly', startDate: '2027-01-04', startTime: '08:00:00.000Z' } }),
  Screens: {
    processType: 'Flow', status: 'Active', start: { connector: to('Leads') }, variables: [input('typed', 'String'), input('address', 'String')], recordLookups: [{ ...allLeads, connector: to('Ask') }],
    choices: [{ name: 'Red', choiceText: 'Red', dataType: 'String', value: lit('red') }, { name: 'Blue', choiceText: 'Blue', dataType: 'String' }],
    dynamicChoiceSets: [
      { name: 'By_records', dataType: 'String', object: 'Account', displayField: 'Name', valueField: 'Id', ...by('Name', 'Alder'), sortField: 'Name', sortOrder: 'Asc', limit: { numberValue: 5 }, outputAssignments: [{ assignToReference: 'typed', field: 'Name' }] },
      { name: 'By_picklist', dataType: 'Picklist', picklistObject: 'Lead', picklistField: 'Status' }, { name: 'By_list', dataType: 'String', collectionReference: 'Leads', displayField: 'Name', valueField: 'Id' },
    ],
    screens: [{
      name: 'Ask', label: 'Ask', allowBack: true, allowFinish: true, allowPause: false, showHeader: true, showFooter: true, helpText: 'Help', connector: to('Undo'), fields: [
        field('InputField', 'Text', { dataType: 'String', defaultValue: lit('a'), helpText: 'Help', validationRule: { errorMessage: 'Shorter.', formulaExpression: 'LEN({!Text}) < 9' }, inputsOnNextNavToAssocScrn: 'UseStoredValues' }),
        field('InputField', 'Number', { dataType: 'Number', scale: 0 }), field('InputField', 'Money', { dataType: 'Currency', scale: 2 }), field('InputField', 'Check', { dataType: 'Boolean', isRequired: true }), field('InputField', 'Day', { dataType: 'Date' }),
        field('InputField', 'Moment', { dataType: 'DateTime', isReadOnly: { booleanValue: true }, isDisabled: { booleanValue: false } }), field('PasswordField', 'Secret'), field('LargeTextArea', 'Long'), field('DisplayText', 'Read', { fieldText: '<p>{!Text}</p>' }),
        field('DropdownBox', 'Pick', { dataType: 'String', choiceReferences: ['Red', 'By_records'], defaultSelectedChoiceReference: 'Red' }), field('RadioButtons', 'Radio', { dataType: 'String', choiceReferences: ['By_picklist'] }),
        field('MultiSelectPicklist', 'Several', { dataType: 'String', choiceReferences: ['By_list'] }), field('MultiSelectCheckboxes', 'Boxes', { dataType: 'String', choiceReferences: ['Red', 'Blue'] }),
        field('RegionContainer', 'Section', { regionContainerType: 'SectionWithHeader', visibilityRule: { conditionLogic: 'and', conditions: [when('Check', 'EqualTo', { booleanValue: true })] }, fields: [
          { name: 'Column', fieldType: 'Region', isRequired: false, inputParameters: [{ name: 'width', value: lit('12') }], fields: [field('InputField', 'Inside', { dataType: 'String' })] },
        ] }),
        part('Mail', 'flowruntime:email', { label: lit('E-mail'), required: { booleanValue: false } }, { outputParameters: [{ assignToReference: 'address', name: 'value' }] }), part('Phone', 'flowruntime:phone', { label: lit('Phone') }), part('Place', 'flowruntime:address', { addressLabel: lit('Address') }),
      ],
    }],
    recordRollbacks: [{ name: 'Undo', label: 'Undo' }],
  },
};
// What a loop runs for each item goes back to the loop.
const withLoops: Body = { ...FORMS['Values_and_ways']!, assignments: [...(FORMS['Values_and_ways']!['assignments'] as object[]), { name: 'Note', label: 'Note', connector: to('Each'), assignmentItems: [{ assignToReference: 'text', operator: 'Assign', value: ref('Each.Company') }] }] };

const saidBy = ({ body }: { body: { error?: string; message?: string } }): string | null => body.error ?? body.message ?? null;
const keptAndSwitchedOn = async (name: string, body: unknown): Promise<void> => {
  const saved = await world.call('POST', D, { kind: 'flow', name, label: name.replaceAll('_', ' '), body });
  expect([saved.status, saidBy(saved), (saved.body.problems ?? []).filter((p: { severity: string }) => p.severity === 'error')], `${name} is kept`).toEqual([200, null, []]);
  const on = await world.call('POST', `${D}/flow/${name}/activate`, { version: 1 });
  expect([on.status, saidBy(on)], `${name} is switched on`).toEqual([200, null]);
};

it.each(Object.keys(FORMS))('%s', async (name) => { await keptAndSwitchedOn(name, name === 'Values_and_ways' ? withLoops : FORMS[name]); });

it('leaves no kind of element and no kind of resource out', () => {
  const used = new Set(Object.values(FORMS).flatMap(Object.keys));
  expect([...Object.keys(ELEMENT_KINDS), ...Object.keys(RESOURCE_KINDS)].filter((kind) => !used.has(kind))).toEqual([]);
});

it('the ready automations of the program and the big ones of the browser tests', async () => {
  const from = (folder: string) => readdirSync(new URL(folder, import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(new URL(`${folder}/${f}`, import.meta.url), 'utf8')) as { name: string; body: { subflows?: { flowName: string }[] } });
  const all = [...from('../../seed/flow'), ...from('../../../../web/e2e/samples')];
  expect(all.length).toBeGreaterThan(3);
  const open = [...all];
  while (open.length > 0) {
    const next = open.find((f) => !(f.body.subflows ?? []).some((s) => open.some((o) => o.name === s.flowName)))!;
    open.splice(open.indexOf(next), 1);
    await keptAndSwitchedOn(`${next.name}_again`, JSON.parse(JSON.stringify(next.body).replace(/"flowName":"(\w+)"/g, '"flowName":"$1_again"')));
  }
});

describe('what is not filled in, or missing', () => {
  const problemsOf = async (body: object): Promise<string[]> => {
    const { status, body: said } = await world.call('POST', '/builder/flows/validate', { name: 'Draft', label: 'Draft', body });
    expect(status).toBe(200);
    const all = said.map((p: { message: string }) => p.message);
    expect(all.join(' ')).not.toMatch(/undefined|null|\[object| {2}/);
    return all;
  };
  const step = (kind: string, more: object, from: object = {}): Body => made('Step', { [kind]: [{ name: 'Step', label: 'Step', ...more }] }, from);
  const asks = (fields: object[]): Body => ({ ...step('screens', { fields }), processType: 'Flow' });
  /** Drafts that the App Builder can make: each is kept, and a sentence says what to do next. */
  it.each<[string, Body, string]>([
    ['an action not chosen yet', step('actionCalls', { actionName: '', actionType: '' }), 'Choose an action.'],
    ['an automation not chosen yet', step('subflows', { flowName: '' }), 'Choose an automation.'],
    ['a field not chosen yet', step('recordCreates', { object: 'Task', inputAssignments: [{ field: '' }] }), 'Choose a field in each line.'],
    ['a condition not chosen yet', step('recordDeletes', { object: 'Task', filterLogic: 'and', filters: [{ field: '', operator: 'EqualTo' }] }), 'Choose a field in each line.'],
    ['a start condition not chosen yet', step('assignments', { assignmentItems: [] }, { ...onLead, filters: [{ field: '', operator: 'EqualTo' }] }), 'Choose a field in each line.'],
    ['an object not chosen yet', { ...step('assignments', { assignmentItems: [] }), variables: [input('one', 'SObject', { objectType: '' })] }, 'Choose an object.'],
    ['a picklist without its object', { ...step('assignments', { assignmentItems: [] }), dynamicChoiceSets: [{ name: 'Set', dataType: 'Picklist', picklistField: 'Status' }] }, 'Choose an object.'],
    ['an operator that is none', step('recordLookups', { object: 'Task', filters: [{ field: 'Subject', operator: '__proto__', value: lit('a') }] }), 'Records can\'t be found with "__proto__".'],
  ])('%s', async (what, body, says) => {
    expect(await problemsOf(body)).toContain(says);
    expect((await world.call('POST', D, { kind: 'flow', name: what.replace(/ /g, '_'), label: 'Draft', body })).status).toBe(200);
  });

  /** These are no automation: nothing is kept, and trying them is no fault of the program. */
  it.each<[string, Body, string]>([
    ['a way without its target', step('assignments', { assignmentItems: [], connector: {} }), '"targetReference" is missing in "connector".'],
    ['a way after a mistake without its target', step('recordLookups', { object: 'Task', faultConnector: { targetReference: null } }), '"targetReference" is missing in "faultConnector".'],
    ['an input of an action without a name', step('actionCalls', { actionName: 'NewTask', actionType: 'quickAction', inputParameters: [{ value: lit('a') }] }), '"name" is missing in "inputParameters".'],
    ['an input of a called automation without a name', step('subflows', { flowName: 'Called', inputAssignments: [{ field: 'which', value: lit('a') }] }), '"name" is missing in "inputAssignments".'],
    ['an output of a called automation without a name', step('subflows', { flowName: 'Called', outputAssignments: [{ assignToReference: 'a' }] }), '"name" is missing in "outputAssignments".'],
    ['a value of a record without a field', step('recordUpdates', { inputReference: '$Record', inputAssignments: [{ name: 'Company', value: lit('a') }] }, onLead), '"field" is missing in "inputAssignments".'],
    ['a value found without a field', step('recordLookups', { object: 'Task', outputAssignments: [{ name: 'Subject', assignToReference: 'a' }] }), '"field" is missing in "outputAssignments".'],
    ['a part of a screen without a name', asks([{ fieldType: 'DisplayText', fieldText: 'a' }]), '"name" is missing in "fields".'],
    ['a part inside a section without a name', asks([field('RegionContainer', 'Section', { fields: [field('Region', 'Column', { fields: [{ name: null, fieldType: 'InputField', dataType: 'String' }] })] })]), '"name" is missing in "fields".'],
    ['a transform without a kind of value', step('transforms', { transformValues: [] }), '"dataType" is missing in "transforms".'],
    ['a mapping without its kind', step('transforms', { dataType: 'Number', transformValues: [{ transformValueActions: [{ outputFieldApiName: 'Name' }] }] }), '"transformType" is missing in "transformValueActions".'],
  ])('%s', async (_what, body, says) => {
    expect(await problemsOf(body)).toEqual([says]);
    for (const [path, more] of [[D, { kind: 'flow' }], ['/builder/flows/debug', { rollback: true }]] as const) {
      const answer = await world.call('POST', path, { ...more, name: 'Never', label: 'Never', body });
      expect([answer.status, saidBy(answer)]).toEqual([400, says]);
    }
  });

  it('the steps of a trial say blank in words', async () => {
    const body = made('Find', { variables: [input('nothing', 'String')], recordLookups: [{
      name: 'Find', label: 'Find', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: ref('nothing') }, { field: 'City', operator: 'IsNull', value: { booleanValue: false } }, { field: 'State', operator: 'IsNull' }],
    }] });
    const { status, body: said } = await world.call('POST', '/builder/flows/debug', { name: 'Never', label: 'Never', body, rollback: true });
    expect(status).toBe(200);
    for (const words of ['1. Company equals (blank)', '2. City is not blank', '3. State is blank']) expect(JSON.stringify(said)).toContain(words);
  });
});

it('a name that is taken is said in good English', async () => {
  const taken = async (kind: string, name: string, body: object) => {
    const design = { kind, name, label: name, body };
    await world.call('POST', D, design);
    return (await world.call('POST', D, design)).body.message;
  };
  expect(await taken('flow', 'Called', FORMS['Called']!)).toBe('There is already an automation named "Called".');
  expect(await taken('button', 'Lead.Map', { masterLabel: 'Map', displayType: 'button', linkType: 'url', openType: 'newWindow', url: 'https://example.com/' })).toBe('There is already a button named "Lead.Map".');
});
