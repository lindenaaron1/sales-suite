import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject, RecordValues } from '@sales-suite/platform';
import { serverWorld, type ServerWorld } from './world.js';

/** Lookup filters and dependent picklists on a lead hold a person to them, and never stand in the way of the rest. */

let world: ServerWorld;
let ids: Record<'planner' | 'baker', string>;
beforeAll(async () => {
  world = await serverWorld({ leads: 3 });
  await newField('Planner__c', { ...LOOKUP, relationshipName: 'Advised', lookupFilter: { active: true, isOptional: false, errorMessage: 'Choose a planner.', filterItems: [{ field: 'Contact.Title', operation: 'equals', value: 'Planner' }] } });
  await newField('Next_Step_Kind__c', { type: 'Picklist', valueSet: { restricted: true, valueSetDefinition: { sorted: false, value: ['Write', 'Visit'].map((v) => ({ valueName: v, label: v, default: false })) }, controllingField: 'Status', valueSettings: [{ controllingFieldValue: ['New'], valueName: 'Write' }] } });
  const contact = async (LastName: string, Title: string): Promise<string> => (await good('POST', '/records/Contact', { values: { LastName, Title }, allowDuplicate: true })).id;
  ids = { planner: await contact('Planner', 'Planner'), baker: await contact('Baker', 'Baker') };
}, 180_000);
afterAll(() => world.close());

const LOOKUP: JsonObject = { type: 'Lookup', referenceTo: ['Contact'], deleteConstraint: 'SetNull' };
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body;
};
const newField = (name: string, body: JsonObject) => good('POST', '/builder/fields/Lead', { name, label: name, body: { label: name, ...body }, addToLayouts: [] });
const save = (id: string, values: RecordValues) => world.call('PATCH', `/records/Lead/${id}`, { values });
const lead = async (id: string): Promise<RecordValues> => (await good('GET', `/records/Lead/${id}`)).values;

describe('a lookup filter on a lead', () => {
  it('holds a person to it, also when the chosen record stopped fitting, and lets everything around the lead go on', async () => {
    const id = await world.lead();
    expect((await save(id, { Planner__c: ids.baker })).status).toBe(400);
    await good('PATCH', `/records/Lead/${id}`, { values: { Planner__c: ids.planner } });
    await good('PATCH', `/records/Contact/${ids.planner}`, { values: { Title: 'Retired' } });
    const refused = await save(id, { Website: 'example.com' });
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([400, expect.stringContaining('Choose a planner.')]);
    await good('POST', '/records/Task', { values: { Subject: 'Call', WhoId: id, Status: 'Completed' } });
    expect(await lead(id)).toMatchObject({ Planner__c: ids.planner, Website: null });
  });
});

describe('a picklist that depends on the status of a lead', () => {
  it('takes only what fits the status, and is emptied when the status no longer offers it', async () => {
    const id = await world.lead(1);
    expect((await save(id, { Next_Step_Kind__c: 'Visit' })).status, 'it fits no status').toBe(400);
    await good('PATCH', `/records/Lead/${id}`, { values: { Next_Step_Kind__c: 'Write' } });
    await good('PATCH', `/records/Lead/${id}`, { values: { Status: 'Contacted' } });
    expect(await lead(id)).toMatchObject({ Status: 'Contacted', Next_Step_Kind__c: null });
  });
});
