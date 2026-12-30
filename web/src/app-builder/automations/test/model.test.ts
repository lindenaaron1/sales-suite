import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../engine';
import { FIRST_CHOICES, inputsOf, missingChoice, pathsOf, requestOf, waysOf } from '../debug/request';
import { findElement, nameOf, objects, START } from '../model/body';
import { newFlow, NEW_FLOWS } from '../model/create';
import { insertElement, placeAfter } from '../model/edit';
import { newElement, TOOLS, toolsFor } from '../model/kinds';
import { renameEverywhere } from '../model/rename';
import { actionsFor, FlowScope, objectsUsed, type ActionInfo, type OfferTo } from '../model/scope';
import { fieldAt, findSpot, inputText, insertField, moveField, newComponent, removeField, SCREEN_TOOLS, setInput } from '../model/screens';
import { flowType } from '../model/body';
import { shapeProblems } from '../../../../../packages/platform/src/automation/shape';
import { RESOURCE_TOOLS } from '../model/resources';
import { conditionOperators, customLogic, fixedValue, logicKind, readValue } from '../model/values';
import { ACTIONS } from './actions';
import { FLOWS, flowNamed, seedCatalog } from './seeds';

const labels = (body: JsonObject, actions = false): readonly string[] => toolsFor(body, actions).map((t) => t.label);
const onLead = (start: JsonObject): JsonObject => ({ processType: 'AutoLaunchedFlow', start: { object: 'Lead', ...start } });

describe('what the App Builder makes can be kept from the first moment, before anything is filled in', () => {
  const kept = (body: JsonObject): void => expect(shapeProblems(body)).toEqual([]);
  const withElement = (kind: string, node: JsonObject): JsonObject => ({ ...newFlow('screen').body, [kind]: [node] });
  it.each(NEW_FLOWS.map((f) => f.type))('a new automation: %s', (type) => kept(newFlow(type).body));
  it.each(TOOLS.map((t) => [t.id, t] as const))('a new element: %s', (_id, tool) => { const { kind, node } = newElement({}, tool); kept(withElement(kind, node)); });
  it.each(RESOURCE_TOOLS.map((t) => [t.id, t] as const))('a new resource: %s', (_id, { kind, start }) => kept(withElement(kind, { ...start, name: 'New' })));
  it.each(SCREEN_TOOLS.map((t) => [t.id, t] as const))('a new part of a screen: %s', (_id, tool) => kept(withElement('screens', { name: 'Ask', label: 'Ask', fields: [newComponent(new Set(), tool)] })));
  /** What "Add" writes in the panels. */
  it.each<[string, string, JsonObject]>([
    ['an input of a called automation', 'subflows', { flowName: '', inputAssignments: [{ name: 'which', value: { stringValue: '' } }] }],
    ['an output of a called automation', 'subflows', { flowName: '', outputAssignments: [{ assignToReference: '', name: '' }] }],
    ['an input and an output of an action', 'actionCalls', { actionName: '', actionType: '', inputParameters: [{ name: 'title', value: { elementReference: '' } }], outputParameters: [{ assignToReference: '', name: '' }] }],
    ['a value of a record', 'recordCreates', { object: 'Lead', inputAssignments: [{ field: '' }] }],
    ['a condition on a field', 'recordUpdates', { object: 'Lead', filters: [{ field: '', operator: 'EqualTo' }], inputAssignments: [{ field: '' }] }],
    ['a value that is stored by hand', 'recordLookups', { object: 'Lead', outputAssignments: [{ assignToReference: '', field: '' }] }],
    ['a mapping', 'transforms', { dataType: 'SObject', transformValues: [{ transformValueActions: [{ transformType: 'Map', outputFieldApiName: '' }] }] }],
    ['a condition', 'decisions', { rules: [{ name: 'New_Outcome', label: '', conditions: [{ leftValueReference: '', operator: 'EqualTo' }] }] }],
    ['a path of a wait', 'waits', { waitEvents: [{ name: 'Resumed', label: '', resumeDateReference: '' }] }],
  ])('a line that is added: %s', (_what, kind, more) => kept(withElement(kind, { name: 'New', label: 'New', ...more })));
});

describe('a new automation', () => {
  for (const { type } of NEW_FLOWS) it(`${type}: is the kind that was chosen`, () => expect(flowType(newFlow(type).body)).toBe(type));

  it('offers only the elements the engine runs in it', () => {
    expect(labels(newFlow('screen').body)).toEqual(expect.arrayContaining(['Screen', 'Subflow', 'Decision', 'Loop', 'Get Records', 'Roll Back Records']));
    expect(labels(newFlow('screen').body)).not.toContain('Custom Error');
    expect(labels(newFlow('screen').body)).not.toContain('Action');
    expect(labels(newFlow('autolaunched').body, true)).toContain('Action');
    expect(labels(newFlow('record').body)).toEqual(expect.arrayContaining(['Custom Error', 'Wait for Amount of Time', 'Create Records']));
    expect(labels(newFlow('record').body)).not.toContain('Screen');
    const before = onLead({ triggerType: 'RecordBeforeSave', recordTriggerType: 'Update' });
    expect(labels(before)).toEqual(['Custom Error', 'Assignment', 'Decision', 'Loop', 'Transform', 'Collection Sort', 'Collection Filter', 'Get Records']);
  });

  it('offers an action that suits only some objects to automations about them, and every other action to all', () => {
    const only = (name: string, ...of: readonly string[]): ActionInfo => ({ ...ACTIONS[0]!, type: 'own', name, label: name, objects: of });
    const all = [...ACTIONS, only('PrintOffer', 'Opportunity'), only('PlanVisit', 'Lead', 'Contact')];
    const offered = (body: JsonObject): readonly string[] => actionsFor(body, all).filter((a) => a.objects).map((a) => a.name);
    expect(offered({ start: { object: 'Garden__c' } })).toEqual([]);
    expect(offered({ start: { object: 'Opportunity' } })).toEqual(['PrintOffer']);
    expect(offered({ start: { object: 'Task' }, recordLookups: [{ name: 'Get_Lead', object: 'Lead' }] })).toEqual(['PlanVisit']);
    expect(offered({ start: {} })).toEqual(['PrintOffer', 'PlanVisit']);
    expect(actionsFor({ start: { object: 'Garden__c' } }, all)).toHaveLength(ACTIONS.length);
  });

  it('puts an element that was not dropped anywhere after the chosen one, or at the end', () => {
    let { body } = newFlow('autolaunched');
    const add = (after: string | null): string => {
      const element = newElement(body, TOOLS.find((t) => t.id === 'Assignment')!);
      body = insertElement(body, placeAfter(body, after), element);
      return nameOf(element.node);
    };
    const [one, two] = [add(null), add(null)];
    const between = add(one);
    const next = (name: string): unknown => (findElement(body, name)!.node['connector'] as JsonObject | undefined)?.['targetReference'];
    expect([next(one), next(between), next(two)]).toEqual([between, two, undefined]);
    expect(placeAfter(body, START)).toEqual([{ owner: START, slot: 'connector' }]);
  });
});

describe('values', () => {
  const value = (typed: string, type: Parameters<typeof fixedValue>[1]) => fixedValue(typed, type, 'America/Chicago');
  it('reads and writes them as they are saved', () => {
    expect(readValue({ elementReference: 'Get_Lead.Name' })).toEqual({ kind: 'resource', path: 'Get_Lead.Name' });
    expect(readValue(undefined)).toEqual({ kind: 'blank' });
    expect(value('$1,200', 'currency')).toEqual({ numberValue: 1200 });
    expect(value('12/31/2026', 'date')).toEqual({ dateValue: '2026-12-31' });
    expect(value('true', 'boolean')).toEqual({ booleanValue: true });
    expect(value('Hello {!varName}', 'string')).toEqual({ stringValue: 'Hello {!varName}' });
    expect(value('', 'string')).toBeUndefined();
    expect(value('many', 'double')).toMatch(/valid number/);
  });
  it('refuses a number with a comma for decimals, instead of ten times as much', () => {
    expect(value('1,234.50', 'currency')).toEqual({ numberValue: 1234.5 });
    expect(value('5%', 'percent')).toEqual({ numberValue: 5 });
    for (const [typed, number] of [['1,5', '1.5'], ['1234,50', '1234.50'], ['12,34', '12.34'], ['0,99', '0.99'], ['1.234,56', '1234.56']] as const) expect([typed, value(typed, 'double')]).toEqual([typed, `Use a point for decimals, for example ${number}.`]);
    expect(value('€1,200', 'currency')).toBe('Write only the number: 1200.');
  });
  it('refuses a day and a time that do not exist, and takes the clock of the chosen time zone', () => {
    const at = (typed: string, zone = 'America/Chicago'): unknown => { const made = fixedValue(typed, 'datetime', zone); return typeof made === 'object' ? made['dateTimeValue'] : made; };
    expect(at('12/31/2026 9:00 AM')).toBe('2026-12-31T15:00:00.000Z');
    expect(at('12/31/2026, 9:00 AM', 'Europe/Berlin')).toBe('2026-12-31T08:00:00.000Z');
    expect([at('12/31/2026'), at('7/4/2026 14:30'), at('2026-07-04T09:00:00')]).toEqual(['2026-12-31T06:00:00.000Z', '2026-07-04T19:30:00.000Z', '2026-07-04T14:00:00.000Z']);
    // What is saved opens again as it is.
    expect(at('2026-12-31T15:00:00.000Z', 'Europe/Berlin')).toBe('2026-12-31T15:00:00.000Z');
    for (const typed of ['02/30/2026 9:00 AM', '2/29/2027 9:00 AM', '13/1/2026 9:00 AM', '2026-02-30T09:00', '2026-02-30T09:00:00Z', '4/30/2026 25:00', '4/30/2026 9:75 AM', 'soon']) expect([typed, at(typed)]).toEqual([typed, 'Enter a date and time such as 12/31/2026 9:00 AM, or choose a resource.']);
  });
  it('knows the three kinds of condition logic', () => {
    expect([logicKind('and'), logicKind('OR'), logicKind('1 AND (2 OR 3)'), logicKind('')]).toEqual(['and', 'or', 'custom', 'and']);
    expect(customLogic('or', 3)).toBe('1 OR 2 OR 3');
  });
  it('offers Is Changed for the record that started the automation, and keeps an operator it does not know', () => {
    const type = { type: 'string', collection: false } as const;
    expect(conditionOperators(type, { recordField: true, choice: false, element: false }, 'EqualTo').map((o) => o.value)).toContain('IsChanged');
    expect(conditionOperators(type, { recordField: false, choice: false, element: false }, 'EqualTo').map((o) => o.value)).not.toContain('IsChanged');
    expect(conditionOperators(type, { recordField: false, choice: false, element: false }, 'Sounds_Like').map((o) => o.value)).toContain('Sounds_Like');
  });
});

describe('screens', () => {
  const make = (id: string, taken: readonly string[] = []): JsonObject => newComponent(new Set(taken), SCREEN_TOOLS.find((t) => t.id === id)!);
  const screen: JsonObject = { name: 'S', fields: [{ name: 'a', fieldType: 'InputField' }, { name: 'b', fieldType: 'InputField' }, { name: 'sec', fieldType: 'RegionContainer', fields: [{ name: 'col', fieldType: 'Region', fields: [{ name: 'c', fieldType: 'InputField' }] }] }] };
  const names = (s: JsonObject): readonly string[] => objects(s['fields']).map(nameOf);

  it('moves components within the screen and into a section', () => {
    expect(names(moveField(screen, 'a', [2]))).toEqual(['b', 'a', 'sec']);
    expect(names(moveField(screen, 'b', [0]))).toEqual(['b', 'a', 'sec']);
    const inside = moveField(screen, 'a', [2, 0, 1]);
    expect(names(inside)).toEqual(['b', 'sec']);
    expect(findSpot(inside, 'a')).toEqual([1, 0, 1]);
    expect(names(moveField(inside, 'a', [0]))).toEqual(['a', 'b', 'sec']);
    expect(moveField(screen, 'sec', [2, 0, 0])).toBe(screen);
  });
  it('adds and removes them', () => {
    const added = insertField(screen, [1], make('RegionContainer', ['a', 'b', 'c']));
    expect(names(added)).toHaveLength(4);
    expect(removeField(added, [1])).toEqual(screen);
    expect(fieldAt(screen, [2, 0, 0])).toEqual({ name: 'c', fieldType: 'InputField' });
  });
});

describe('what a Lookup and an action give back', () => {
  const lookup = setInput(setInput(newComponent(new Set(), SCREEN_TOOLS.find((t) => t.label === 'Lookup')!), 'objectApiName', { stringValue: 'Opportunity' }), 'fieldApiName', { stringValue: 'AccountId' });
  const scopeOf = (body: JsonObject): FlowScope => new FlowScope('F', body, seedCatalog(), ACTIONS, (o) => o);

  it('is a record id of the field\'s object, and its name', () => {
    const body: JsonObject = { processType: 'Flow', start: {}, screens: [{ name: 'Ask', label: 'Ask', fields: [lookup] }] };
    const scope = scopeOf(body);
    const name = nameOf(lookup);
    expect(objectsUsed(body)).toContain('Opportunity');
    expect(scope.picks.find((p) => p.path === name)).toMatchObject({ group: 'Screen Components', inside: 'outputs' });
    expect(scope.outputsOf(name)).toMatchObject([{ name: 'recordId', label: 'Record ID', type: { type: 'reference', object: 'Account' } }, { name: 'recordName', label: 'Record Name', type: { type: 'string' } }]);
    expect(scope.labelFor(`${name}.recordId`)).toBe(`${name} > Record ID`);
  });
  it('changes one setting and leaves the others', () => {
    expect(inputText(lookup, 'label')).toBe('Lookup');
    expect(setInput(lookup, 'fieldApiName', undefined)['inputParameters']).toEqual([{ name: 'label', value: { stringValue: 'Lookup' } }, { name: 'objectApiName', value: { stringValue: 'Opportunity' } }]);
  });
  it('gives the rows chosen in a Data Table their object, and the fields of the first one', () => {
    const table = setInput(newComponent(new Set(), SCREEN_TOOLS.find((t) => t.label === 'Data Table')!), 'tableData', { elementReference: 'Get_Leads' });
    const scope = scopeOf({ processType: 'Flow', start: {}, screens: [{ name: 'Ask', label: 'Ask', fields: [table] }], recordLookups: [{ name: 'Get_Leads', label: 'Get Leads', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true }] });
    expect(scope.outputsOf('Data_Table')).toEqual([{ name: 'firstSelectedRow', label: 'First Selected Row', type: { type: 'record', collection: false, object: 'Lead' } }, { name: 'selectedRows', label: 'Selected Rows', type: { type: 'record', collection: true, object: 'Lead' } }]);
    expect(scope.labelFor('Data_Table.firstSelectedRow.Company')).toBe('Data_Table > First Selected Row > Company');
    expect(scope.typeOf('Data_Table.firstSelectedRow.Company').type).toBe('string');
  });
  it('offers what each action gives back, and for one that leaves the program whether it was skipped', () => {
    for (const { name: actionName, type: actionType, outputs, leavesDatabase } of ACTIONS) {
      const scope = scopeOf({ processType: 'AutoLaunchedFlow', start: {}, actionCalls: [{ name: 'Tell', label: 'Tell', actionName, actionType, storeOutputAutomatically: true }] });
      expect(scope.outputsOf('Tell')).toEqual(outputs.map(({ name, label, type }) => ({ name, label, type: { type, collection: false } })));
      if (leavesDatabase) expect(scope.labelFor('Tell.skipped')).toBe('Outputs from Tell > Skipped');
    }
  });

  const offers = (scope: FlowScope, path: string, to: Partial<OfferTo> = {}) => scope.offer(scope.picks.find((p) => p.path === path)!, { accepts: () => true, ...to });
  it('opens an action in a value box; only a condition takes the action itself', () => {
    const tell: JsonObject = { name: 'Tell', label: 'Tell', actionName: 'emailSimple', actionType: 'emailSimple', storeOutputAutomatically: true };
    const scope = scopeOf({ processType: 'AutoLaunchedFlow', start: {}, actionCalls: [tell, { ...tell, name: 'By_Hand', storeOutputAutomatically: false }] });
    expect(offers(scope, 'Tell')).toEqual({ whole: false, opens: true });
    expect(offers(scope, 'Tell', { elements: true })).toEqual({ whole: true, opens: true });
    expect(offers(scope, 'Tell', { writable: true })).toBeNull();
    expect(offers(scope, 'By_Hand')).toBeNull();
    expect(offers(scope, 'By_Hand', { elements: true })).toEqual({ whole: true, opens: false });
  });
  it('opens a subflow in a value box, with the output variables of the other automation', () => {
    const inner: JsonObject = { variables: [{ name: 'recordId', dataType: 'String', isInput: true }, { name: 'nextId', dataType: 'String', isOutput: true }, { name: 'found', dataType: 'SObject', objectType: 'Lead', isCollection: true, isOutput: true }] };
    const body: JsonObject = { processType: 'AutoLaunchedFlow', start: {}, subflows: [{ name: 'Ask', label: 'Ask', flowName: 'Inner', storeOutputAutomatically: true }] };
    const scope = new FlowScope('F', body, seedCatalog(), [], (o) => o, [{ name: 'Inner', body: inner }]);
    expect(offers(scope, 'Ask')).toEqual({ whole: false, opens: true });
    expect(scope.outputsOf('Ask')).toEqual([{ name: 'nextId', label: 'nextId', type: { type: 'string', collection: false } }, { name: 'found', label: 'found', type: { type: 'record', collection: true, object: 'Lead' } }]);
    expect(offers(scopeOf(body), 'Ask')).toBeNull();
  });
});

describe('what a value box offers', () => {
  it('has every resource of a big automation, grouped as in the Manager', () => {
    const { body } = flowNamed('Review_Lead');
    const scope = new FlowScope('Review_Lead', body, seedCatalog(), [], (o) => o);
    const groups = new Set(scope.picks.map((p) => p.group));
    expect([...groups]).toEqual(expect.arrayContaining(['Formulas', 'Choices', 'Decision Outcomes', 'Record (Single) Variables', 'Screen Components', 'Variables']));
    expect(scope.picks.find((p) => p.path === 'Get_Lead')).toMatchObject({ label: 'Lead from Get Lead', inside: 'fields' });
    expect(scope.typeOf('Get_Lead.HasOptedOutOfEmail')).toEqual({ type: 'boolean', collection: false });
  });
  it('knows the type of everything the seeded automations refer to', () => {
    for (const { name, body } of FLOWS) expect(new FlowScope(name, body, seedCatalog(), [], (o) => o).picks.length, name).toBeGreaterThan(5);
  });
});

describe('scheduled paths', () => {
  it('get another API name everywhere at once', () => {
    const body = onLead({ triggerType: 'RecordAfterSave', recordTriggerType: 'Update', scheduledPaths: [{ name: 'Later', label: 'Later', offsetNumber: 1, offsetUnit: 'Days', timeSource: 'RecordTriggerEvent' }] });
    expect(objects((renameEverywhere(body, 'Later', 'Next_day')['start'] as JsonObject)['scheduledPaths'])[0]).toMatchObject({ name: 'Next_day', label: 'Later' });
  });
});

describe('Debug', () => {
  const body: JsonObject = {
    ...onLead({ triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', scheduledPaths: [{ pathType: 'AsyncAfterCommit' }, { name: 'Later', label: 'A day later' }] }),
    variables: [{ name: 'count', dataType: 'Number', isInput: true, value: { numberValue: 3 } }, { name: 'many', dataType: 'String', isCollection: true, isInput: true }, { name: 'own', dataType: 'String' }],
  };
  it('asks for the input variables, the record and the path', () => {
    expect(inputsOf(body)).toEqual([{ name: 'count', type: 'Number', usual: '3', can: true }, { name: 'many', type: 'String', usual: '', can: false }]);
    expect(waysOf(body)).toEqual(['updated', 'created']);
    expect(pathsOf(body)).toEqual([{ value: 'AsyncAfterCommit', label: 'Run Asynchronously' }, { value: 'Later', label: 'A day later' }]);
    expect(missingChoice(body, FIRST_CHOICES, 'updated')).toMatch(/record/);
    expect(missingChoice(body, FIRST_CHOICES, 'created')).toBeNull();
    expect(missingChoice(body, { ...FIRST_CHOICES, rollback: false }, 'created')).toMatch(/rollback mode/);
  });
  it('sends a saved version by its number, and the canvas as it is otherwise', () => {
    const choices = { ...FIRST_CHOICES, recordId: '00Q000000000001AAA', values: [{ field: 'Status', value: 'Contacted' }, { field: '', value: undefined }] };
    const saved = requestOf({ name: 'F', label: 'F', body, version: 4 }, choices, 'updated');
    expect(saved).toMatchObject({ name: 'F', version: 4, rollback: true, record: { id: '00Q000000000001AAA', values: { Status: 'Contacted' } } });
    expect(saved).not.toHaveProperty('body');
    const open = requestOf({ name: 'F', label: 'F', body, version: null }, choices, 'created');
    expect(open).toMatchObject({ body, record: { values: { Status: 'Contacted' } } });
    expect(open['record']).not.toHaveProperty('id');
  });
});
