import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject } from '../../src/contracts.js';
import { CRM, field, object, testPlatform, type TestPlatform } from '../support/platform.js';

const ROOM = 'Room__c';
let p: TestPlatform;
beforeAll(async () => {
  p = await testPlatform([...CRM, object(ROOM, 'Room', { keyPrefix: 'a07', nameField: { label: 'Room Name', type: 'Text' } }), field(`${ROOM}.Size__c`, 'Size', { type: 'Text', length: 20 }), field(`${ROOM}.Lead__c`, 'Lead', { type: 'Lookup', referenceTo: 'Lead' })]);
});
afterAll(() => p.db.close());

const ctx = () => p.ctx('builder');
let count = 0;
/** What is left of a body when the target is taken out of it, or why it stays. */
async function out(kind: DesignKind, body: JsonObject, target: { readonly kind: DesignKind; readonly name: string }, name = `Made_${++count}`): Promise<JsonObject | string> {
  await p.designs.save(ctx(), { kind, name, label: name, body, baseVersion: null, activate: true });
  const way = await p.designs.withoutUse(ctx(), target, { kind, name });
  return way.why ?? way.body!;
}
const CITY = { kind: 'field', name: 'Lead.City' } as const;

describe('a field is taken out', () => {
  it('of a layout, a compact layout, a search layout and a list view', async () => {
    const item = (f: string): JsonObject => ({ field: f, behavior: 'Edit' });
    expect(await out('layout', { layoutSections: [{ label: 'A', layoutColumns: [{ layoutItems: [item('City'), item('State')] }] }], relatedLists: [] }, CITY, 'Lead.One')).toMatchObject({ layoutSections: [{ layoutColumns: [{ layoutItems: [item('State')] }] }] });
    expect(await out('compactLayout', { label: 'C', fields: ['Name', 'City'] }, CITY, 'Lead.Two')).toMatchObject({ fields: ['Name'] });
    expect(await out('searchLayout', { object: 'Lead', searchFields: ['Name'], searchResults: { fields: ['Name', 'City'] } }, CITY, 'Lead.Search')).toMatchObject({ searchResults: { fields: ['Name'] } });
    expect(await out('listView', { columns: ['Name', 'City'], filters: [], sortField: 'City', sortOrder: 'Asc' }, CITY, 'Lead.Cities')).toEqual({ columns: ['Name'], filters: [] });
  });

  it('but not of a filter, a formula or the last column', async () => {
    expect(await out('listView', { columns: ['Name', 'City'], filters: [{ field: 'City', operation: 'equals', value: 'Akron' }] }, CITY, 'Lead.Filtered')).toContain('filters');
    expect(await out('listView', { columns: ['City'], filters: [] }, CITY, 'Lead.Alone')).toContain('only one');
    expect(await out('validationRule', { active: true, errorConditionFormula: 'ISBLANK(City)', errorMessage: 'No.' }, CITY, 'Lead.Rule')).toContain('rule');
  });

  it('of a report, unless it groups by it', async () => {
    const report = (more: JsonObject): JsonObject => ({ reportType: 'Lead', columns: [{ field: 'Lead.Company' }, { field: 'Lead.City' }], ...more });
    expect(await out('report', report({}), CITY)).toMatchObject({ columns: [{ field: 'Lead.Company' }] });
    expect(await out('report', report({ groupingsDown: [{ field: 'Lead.City', sortOrder: 'Asc' }] }), CITY)).toContain('groups');
  });

  it('of a page where it is shown, but not of a visibility rule', async () => {
    const shown = (name: string, visibilityRule: JsonObject | null): JsonObject => ({ componentInstance: null, fieldInstance: { fieldItem: `Record.${name}`, identifier: `${name}Field`, fieldInstanceProperties: [], visibilityRule } });
    const page = (...items: JsonObject[]): JsonObject => ({ type: 'RecordPage', sobjectType: 'Lead', masterLabel: 'P', template: { name: 'flexipage:recordHomeTemplateDesktop' }, flexiPageRegions: [{ name: 'main', type: 'Region', itemInstances: items }] });
    const left = await out('page', page(shown('City', null), shown('State', null)), CITY) as { flexiPageRegions: { itemInstances: unknown[] }[] };
    expect(left.flexiPageRegions[0]!.itemInstances).toEqual([shown('State', null)]);
    const rule = { booleanFilter: null, criteria: [{ leftValue: '{!Record.City}', operator: 'EQUAL', rightValue: 'Akron' }] };
    expect(await out('page', page(shown('State', rule)), CITY)).toContain('decides');
  });
});

describe('an automation', () => {
  const to = (name: string): JsonObject => ({ targetReference: name });
  const flow = (more: JsonObject): JsonObject => ({ processType: 'AutoLaunchedFlow', start: { object: 'Lead', triggerType: 'RecordAfterSave', connector: to('First') }, ...more });
  const update = (name: string, sets: readonly string[], more: JsonObject = {}): JsonObject => ({ name, label: name, object: 'Lead', inputAssignments: sets.map((f) => ({ field: f, value: { stringValue: 'x' } })), filters: [], ...more });

  it('stops setting the field, unless that is all the step does', async () => {
    expect(await out('flow', flow({ recordUpdates: [update('First', ['City', 'State'])] }), CITY)).toMatchObject({ recordUpdates: [{ inputAssignments: [{ field: 'State' }] }] });
    expect(await out('flow', flow({ recordUpdates: [update('First', ['City'])] }), CITY)).toContain('only one');
    expect(await out('flow', flow({ recordUpdates: [update('First', ['State'], { filters: [{ field: 'City', operator: 'EqualTo', value: { stringValue: 'x' } }] })] }), CITY)).toContain('work differently');
    expect(await out('flow', flow({ recordUpdates: [{ ...update('First', []), inputAssignments: [{ field: 'State', value: { elementReference: '$Record.City' } }] }] }), CITY)).toContain('work differently');
  });

  it('runs on without a step nobody reads, and what led to the step leads on', async () => {
    const make = (more: JsonObject = {}): JsonObject => ({ name: 'First', label: 'First', object: ROOM, inputAssignments: [], connector: to('Second'), ...more });
    const second = update('Second', ['State']);
    const room = { kind: 'object', name: ROOM } as const;
    expect(await out('flow', flow({ recordCreates: [make()], recordUpdates: [second] }), room)).toMatchObject({ start: { connector: to('Second') }, recordCreates: [], recordUpdates: [second] });
    const reads = { ...second, inputAssignments: [{ field: 'State', value: { elementReference: 'First' } }] };
    for (const body of [
      flow({ recordCreates: [make()], recordUpdates: [reads] }), flow({ recordCreates: [make({ faultConnector: to('Second') })], recordUpdates: [second] }), flow({ recordCreates: [make({ assignRecordIdToReference: 'madeId' })], recordUpdates: [second] }),
    ]) expect(await out('flow', body, room)).toContain('work differently');
  });

  it('is left alone where it starts on the object', async () => {
    expect(await out('flow', { processType: 'AutoLaunchedFlow', start: { object: ROOM, triggerType: 'RecordAfterSave' } }, { kind: 'object', name: ROOM })).toContain('work differently');
  });
});

describe('an object, a tab and an automation', () => {
  it('leave layouts, apps and pages', async () => {
    const room = { kind: 'object', name: ROOM } as const;
    expect(await out('layout', { layoutSections: [], relatedLists: [{ relatedList: `${ROOM}.Lead__c`, fields: ['Name'] }, { relatedList: 'RelatedNoteList' }] }, room, 'Lead.Rooms')).toMatchObject({ relatedLists: [{ relatedList: 'RelatedNoteList' }] });
    await p.designs.save(ctx(), { kind: 'tab', name: 'Extra', label: 'Extra', body: { url: 'https://example.com' }, baseVersion: null });
    expect(await out('app', { tabs: ['Extra', 'Other'] }, { kind: 'tab', name: 'Extra' })).toEqual({ tabs: ['Other'] });
    expect(await out('app', { tabs: ['Extra'] }, { kind: 'tab', name: 'Extra' })).toContain('only one');

    const component = (componentName: string, properties: JsonObject[]): JsonObject => ({ componentInstance: { componentName, identifier: componentName.replace(':', '_'), componentInstanceProperties: properties, visibilityRule: null }, fieldInstance: null });
    const screen = component('flowruntime:interview', [{ name: 'flowName', value: 'Ask' }]);
    const words = component('flexipage:richText', [{ name: 'richTextValue', value: 'Hello' }]);
    const left = await out('page', { type: 'AppPage', masterLabel: 'P', template: { name: 'flexipage:defaultAppHomeTemplate' }, flexiPageRegions: [{ name: 'main', type: 'Region', itemInstances: [screen, words] }] }, { kind: 'flow', name: 'Ask' });
    expect(left).toMatchObject({ flexiPageRegions: [{ itemInstances: [words] }] });
  });
});

it('a design that is locked, or whose newest version is not the active one, keeps it', async () => {
  await p.designs.save(ctx(), { kind: 'page', name: 'Two_Versions', label: 'T', body: { type: 'AppPage' }, baseVersion: null, activate: true });
  await p.designs.save(ctx(), { kind: 'page', name: 'Two_Versions', label: 'T', body: { type: 'AppPage', description: 'x' }, baseVersion: 1, activate: false });
  expect((await p.designs.withoutUse(ctx(), CITY, { kind: 'page', name: 'Two_Versions' })).why).toContain('not the active one');
  await p.designs.seed(p.ctx('migration'), [{ kind: 'listView', name: 'Lead.Fixed', label: 'Fixed', body: { columns: ['Name', 'City'], filters: [] }, locked: true, lockReason: 'The build needs it.' }], { existing: 'keep' });
  expect((await p.designs.withoutUse(ctx(), CITY, { kind: 'listView', name: 'Lead.Fixed' })).why).toBe('The build needs it.');
});
