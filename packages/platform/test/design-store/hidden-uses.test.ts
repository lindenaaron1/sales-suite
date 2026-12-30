import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject } from '../../src/contracts.js';
import { testPlatform, type TestPlatform } from '../support/platform.js';

/** Places that name a field without the object standing beside it. While one is there, the field can't be deleted. */
let p: TestPlatform;
beforeAll(async () => {
  p = await testPlatform();
  await p.schema.createObject(p.ctx('builder'), { name: 'Garden__c', label: 'Garden', pluralLabel: 'Gardens', nameField: { type: 'Text', label: 'Garden Name' } });
});
afterAll(() => p.db.close());

const to = (targetReference: string): JsonObject => ({ targetReference });
const start = (more: JsonObject = {}): JsonObject => ({ object: 'Garden__c', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: to('Step'), ...more });
const all: JsonObject = { name: 'Get_All', object: 'Garden__c', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: to('Step') };
const flow = (body: JsonObject): JsonObject => ({ processType: 'AutoLaunchedFlow', start: start(), ...body });
const action = (body: JsonObject): JsonObject => ({ type: 'Create', label: 'New Garden', targetObject: 'Garden__c', ...body });
const F = 'Serial__c';

describe('a field stays while it is named by', () => {
  it.each<[string, DesignKind, string, JsonObject]>([
    ['the window of an action on another object', 'quickAction', 'Lead.Window', action({ quickActionLayout: { quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: F, uiBehavior: 'Edit' }] }] } })],
    ['a value that such an action fills in', 'quickAction', 'Lead.Preset', action({ fieldOverrides: [{ field: F, literalValue: 'x' }] })],
    ['the lookup that such an action fills in', 'quickAction', 'Lead.Parent', action({ targetParentField: F })],
    ['an update of the record that started an automation', 'flow', 'Updates', flow({ recordUpdates: [{ name: 'Step', inputReference: '$Record', inputAssignments: [{ field: F, value: { stringValue: 'x' } }] }] })],
    ['an update of records found before', 'flow', 'UpdatesFound', flow({ recordLookups: [all], recordUpdates: [{ name: 'Step', inputReference: 'Get_All', inputAssignments: [{ field: F, value: { stringValue: 'x' } }] }] })],
    ['the order of a collection', 'flow', 'Sorts', flow({ recordLookups: [all], collectionProcessors: [{ name: 'Step', collectionProcessorType: 'SortCollectionProcessor', collectionReference: 'Get_All', sortOptions: [{ sortField: F, sortOrder: 'Desc' }] }] })],
    ['a condition of a collection filter', 'flow', 'Filters', flow({ recordLookups: [all], collectionProcessors: [{ name: 'Step', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Get_All', conditions: [{ leftValueReference: `currentItem_Step.${F}`, operator: 'EqualTo', rightValue: { stringValue: 'a' } }] }] })],
    ['the formula of a collection filter', 'flow', 'FiltersByFormula', flow({ recordLookups: [all], collectionProcessors: [{ name: 'Step', collectionProcessorType: 'FilterCollectionProcessor', collectionReference: 'Get_All', formula: `currentItem_Step.${F} = "a"` }] })],
    ['the place of an error message', 'flow', 'Errors', flow({ customErrors: [{ name: 'Step', customErrorMessages: [{ errorMessage: 'No.', isFieldError: true, fieldSelection: F }] }] })],
    ['the start formula, written without marks', 'flow', 'Formula', flow({ start: start({ filterFormula: `$Record.${F} = "a"` }) })],
    ['a transform', 'flow', 'Transforms', flow({ transforms: [{ name: 'Step', dataType: 'SObject', objectType: 'Garden__c', transformValues: [{ transformValueActions: [{ transformType: 'Map', outputFieldApiName: F, value: { stringValue: 'x' } }] }] }] })],
    ['the moment that an automation waits for', 'flow', 'Waits', flow({ waits: [{ name: 'Step', waitEvents: [{ name: 'Then', resumeDateReference: `$Record.${F}` }] }] })],
  ])('%s', async (_, kind, name, body) => {
    const ctx = p.ctx('builder');
    const design = await p.schema.createField(ctx, { object: 'Garden__c', name: F, label: 'Serial', body: { type: 'Text', length: 20 } });
    await p.designs.save(ctx, { kind, name, label: name, body, baseVersion: null });
    const refused = await p.schema.deleteField(ctx, 'Garden__c', F).then(() => null, (e: { code?: string }) => e.code);
    await p.designs.remove(ctx, { kind, name }, { evenIfUsed: true });
    if (refused !== null) await p.schema.deleteField(ctx, 'Garden__c', F);
    await p.schema.eraseField(ctx, design.id);
    expect(refused).toBe('IN_USE');
  });

  it('but an action does not hold a field of the same name on the object it stands on', async () => {
    const ctx = p.ctx('builder');
    for (const object of ['Garden__c', 'Lead']) await p.schema.createField(ctx, { object, name: F, label: 'Serial', body: { type: 'Text', length: 20 } });
    await p.designs.save(ctx, { kind: 'quickAction', name: 'Lead.Other', label: 'Other', body: action({ fieldOverrides: [{ field: F, formula: 'Lead.Company' }] }), baseVersion: null });
    await p.schema.deleteField(ctx, 'Lead', F);
    await expect(p.schema.deleteField(ctx, 'Garden__c', F)).rejects.toMatchObject({ code: 'IN_USE' });
    expect(await p.designs.whereUsed(ctx, { kind: 'field', name: 'Lead.Company' })).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'quickAction', name: 'Lead.Other' })]));
  });
});
