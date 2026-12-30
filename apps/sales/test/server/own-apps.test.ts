import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppDeleteCheck, LookupView, OwnAppView, SearchView, SessionView } from '@sales-suite/platform/api';
import type { JsonObject } from '@sales-suite/platform';
import { serverWorld, type ServerWorld } from './world.js';

/** An app made in the App Builder, beside the app Sales. */
let world: ServerWorld;
let boat: string;
let task: string;

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const object = (name: string, more: object = {}) => good('POST', '/builder/objects', { name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { type: 'Text', label: `${name} Name` }, ...more });
const field = (of: string, name: string, body: JsonObject) => good('POST', `/builder/fields/${of}`, { name, label: name.replace('__c', ''), body });
const newApp = (name: string, tabs: readonly string[], more: object = {}) => good('POST', '/builder/designs', { kind: 'app', name, label: name, body: { label: name, tabs, emptyHome: true, ...more } });
const check = (name: string): Promise<AppDeleteCheck> => good('POST', `/builder/apps/${name}/delete-check`, {});

beforeAll(async () => {
  world = await serverWorld({ leads: 4 });
  await object('Boat', { allowActivities: true });
  await field('Boat__c', 'Phone__c', { type: 'Phone' });
  await field('Boat__c', 'Client__c', { type: 'Lookup', referenceTo: ['Account'], relationshipName: 'Boats' });
  await field('Boat__c', 'Tender__c', { type: 'Lookup', referenceTo: ['Boat__c'], relationshipName: 'Tenders' });
  await newApp('Harbor', ['standard-home', 'Boat__c'], { description: 'Boats and berths', icon: 'utility:package', color: '#8A4B08' });
  boat = (await good('POST', '/records/Boat__c', { values: { Name: 'Seagull boat', Phone__c: '(555) 555-0134' } })).id;
  task = (await good('POST', '/records/Task', { values: { Subject: 'Paint the boat', WhatId: boat } })).id;
  await good('POST', '/records/Account', { values: { Name: 'Seagull account' }, allowDuplicate: true });
}, 180_000);
afterAll(() => world.close());

describe('an app made in the App Builder', () => {
  it('is in the strip with its icon and color, and the app of the program is not one of them', async () => {
    const own: readonly OwnAppView[] = await good('GET', '/apps/own');
    expect(own).toEqual([{ id: expect.any(String), name: 'Harbor', label: 'Harbor', icon: 'utility:package', color: '#8A4B08', description: 'Boats and berths' }]);
    const session: SessionView = await good('GET', '/session?app=Harbor');
    expect(session.app.name).toBe('Harbor');
    expect(session.tabs!.map((t) => t.name)).toEqual(expect.arrayContaining(['standard-home', 'Boat__c']));
  });

  it('reaches its records in every way', async () => {
    for (const path of [`/pages/record/Boat__c/${boat}?app=Harbor`, `/records/Boat__c/${boat}`, '/lists/Boat__c', '/objects/Boat__c/describe', `/records/Boat__c/${boat}/history`, `/activities/${boat}`]) await good('GET', path);
    expect((await good('POST', '/query', { object: 'Boat__c', fields: ['Name'] })).records).toHaveLength(1);
    for (const path of ['/search?q=Seagull%20boat', '/search/suggest?q=Seagull%20boat']) expect(JSON.stringify(await good('GET', path)), path).toContain(boat);
    expect((await good('GET', `/records/Task/${task}?fields=Subject,WhatId`)).display.WhatId).toBe('Seagull boat');
    const run = await good('POST', '/reports/run', { body: { name: 'Boats', reportType: 'Boat__c', format: 'Tabular', columns: [{ field: 'Name' }], showDetails: true } });
    expect(run.rowCount).toBe(1);
    expect((await good('GET', `/records/Boat__c/${boat}?fields=Name,Phone__c`)).display.Phone__c).toContain('555-0134');
  });

  it('is gone from the strip while it is switched off, and its records stay', async () => {
    const { version } = await good('GET', '/builder/designs/app/Harbor');
    await good('POST', '/builder/designs/app/Harbor/activate', { version: null });
    expect(await good('GET', '/apps/own')).toEqual([]);
    expect((await world.call('GET', '/session?app=Harbor')).status).toBe(404);
    expect((await good('GET', `/records/Boat__c/${boat}`)).id).toBe(boat);
    await good('POST', '/builder/designs/app/Harbor/activate', { version });
    expect(await good('GET', '/apps/own')).toHaveLength(1);
  });

  it('gives what was opened last of several objects in one order', async () => {
    const other = (await good('POST', '/records/Boat__c', { values: { Name: 'Second boat' } })).id;
    const visit = async (kind: string, id: string): Promise<void> => {
      world.clock.now = new Date(world.clock.now.getTime() + 1000);
      await good('GET', `/pages/record/${kind}/${id}?app=Harbor`);
    };
    const lead = await world.lead();
    await visit('Boat__c', boat);
    await visit('Lead', lead);
    await visit('Boat__c', other);
    const ids = async (objects: string): Promise<string[]> => (await good('GET', `/recent?object=${objects}&limit=3`)).map((r: { id: string }) => r.id);
    expect(await ids('Lead,Boat__c')).toEqual([other, lead, boat]);
    expect(await ids('Boat__c')).toEqual([other, boat]);
  });

  it('gets a record from an automation when somebody saves a lead', async () => {
    const flow = {
      label: 'Boat for a lead', processType: 'AutoLaunchedFlow', status: 'Active',
      start: { object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', connector: { targetReference: 'Make' }, filterLogic: 'and', filters: [{ field: 'Title', operator: 'EqualTo', value: { stringValue: 'Boat owner' } }] },
      recordCreates: [{ name: 'Make', label: 'Make', object: 'Boat__c', inputAssignments: [{ field: 'Name', value: { elementReference: '$Record.LastName' } }] }],
    };
    await good('POST', '/builder/designs', { kind: 'flow', name: 'Boat_For_Lead', label: 'Boat for a lead', body: flow });
    await good('POST', '/builder/designs/flow/Boat_For_Lead/activate', { version: 1 });
    const count = async (): Promise<number> => (await good('POST', '/query', { object: 'Boat__c', fields: ['Name'], withTotal: true })).total;
    const before = await count();
    await good('PATCH', `/records/Lead/${await world.lead()}`, { values: { Title: 'Boat owner' } });
    expect(await count()).toBe(before + 1);
  });

  it('starts with a blank home page where the app says so, and with the usual one in the others', async () => {
    const parts = async (name: string): Promise<number> => (await good('GET', `/pages/home?app=${name}`)).page.body.flexiPageRegions.flatMap((r: { itemInstances: unknown[] }) => r.itemInstances).length;
    expect(await parts('Harbor')).toBe(0);
    await newApp('Usual', ['standard-home', 'standard-Lead'], { emptyHome: false });
    expect(await parts('Usual')).toBeGreaterThan(0);
  });
});

describe('the lookup box and its window', () => {
  it('find and make records of own objects too', async () => {
    const box: LookupView = await good('POST', '/lookup/Task/WhatId', { q: 'seagull' });
    expect(box.results.map((r) => r.object).sort()).toEqual(['Account', 'Boat__c']);
    expect(box.creatable).toEqual(expect.arrayContaining(['Account', 'Boat__c']));
    const window: SearchView = await good('POST', '/lookup/Task/WhatId/all', { q: 'seagull' });
    expect(window.groups.map((g) => g.object).sort()).toEqual(['Account', 'Boat__c']);
    const own: LookupView = await good('POST', '/lookup/Boat__c/Tender__c', { q: 'seagull' });
    expect([own.results.map((r) => r.id), own.creatable]).toEqual([[boat], ['Boat__c']]);
  });
});

describe('deleting a whole app', () => {
  it('leaves the app of the program and its tabs where they are', async () => {
    expect((await check('Sales')).refused).toMatch(/can be changed but not deleted/);
    expect([403, 404]).toContain((await world.call('POST', '/builder/apps/Sales/delete', { parts: [] })).status);
    for (const path of ['app/Sales', 'tab/standard-Lead', 'setting/Lead_Conversion']) expect((await world.call('DELETE', `/builder/designs/${path}`)).status, path).toBeGreaterThanOrEqual(400);
    expect((await good('GET', '/session')).app.name).toBe('Sales');
  });

  it('keeps an object that a lookup with a filter needs, and says where', async () => {
    await object('Slip');
    await field('Slip__c', 'Size__c', { type: 'Text', length: 20 });
    await newApp('Marina', ['Slip__c']);
    await field('Account', 'Slip__c', { type: 'Lookup', referenceTo: ['Slip__c'], relationshipName: 'Accounts', lookupFilter: { active: true, isOptional: true, filterItems: [{ field: 'Slip__c.Size__c', operation: 'equals', value: 'Large' }] } });
    const { parts, kept } = await check('Marina');
    expect(parts.map((p) => p.name)).not.toContain('Slip__c');
    expect(kept.find((k) => k.name === 'Slip__c')?.uses).toContainEqual(expect.objectContaining({ kind: 'field', name: 'Account.Slip__c' }));
    const slip = await good('GET', '/builder/designs/object/Slip__c');
    expect((await world.call('POST', '/builder/apps/Marina/delete', { parts: [slip.id] })).status).toBe(400);
    await good('POST', '/builder/apps/Marina/delete', { parts: [] });
    expect((await good('GET', '/objects/Account/describe')).fields.find((f: { name: string }) => f.name === 'Slip__c').lookupFilter.items).toHaveLength(1);
  });

  it('takes dependent picklists and lookup filters of its own objects along, and brings them back', async () => {
    const values = (names: readonly string[]) => ({ sorted: false, value: names.map((v) => ({ valueName: v, label: v, default: false })) });
    await object('Crew');
    await field('Crew__c', 'Shift__c', { type: 'Picklist', valueSet: { restricted: true, valueSetDefinition: values(['Day', 'Night']) } });
    await field('Crew__c', 'Task__c', { type: 'Picklist', valueSet: { restricted: true, valueSetDefinition: values(['Paint', 'Watch']), controllingField: 'Shift__c', valueSettings: [{ controllingFieldValue: ['Night'], valueName: 'Watch' }] } });
    await field('Crew__c', 'Buddy__c', { type: 'Lookup', referenceTo: ['Crew__c'], relationshipName: 'Buddies', lookupFilter: { active: true, isOptional: false, filterItems: [{ field: 'Crew__c.Shift__c', operation: 'equals', valueField: '$Source.Shift__c' }] } });
    await newApp('Crews', ['Crew__c']);
    const described = async () => {
      const { fields } = await good('GET', '/objects/Crew__c/describe') as { fields: { name: string; dependentValues?: unknown; lookupFilter?: unknown }[] };
      return [fields.find((f) => f.name === 'Task__c')?.dependentValues, fields.find((f) => f.name === 'Buddy__c')?.lookupFilter];
    };
    const before = await described();
    expect(before).toEqual([{ Night: ['Watch'] }, expect.objectContaining({ optional: false })]);

    const { parts, kept } = await check('Crews');
    expect([parts.map((p) => p.name), kept]).toEqual([['Crew__c'], []]);
    const { id } = await good('GET', '/builder/designs/app/Crews');
    await good('POST', '/builder/apps/Crews/delete', { parts: parts.map((p) => p.id) });
    expect((await world.call('GET', '/objects/Crew__c/describe')).status).toBe(404);
    await good('POST', `/builder/bin/${id}/restore`);
    expect(await described()).toEqual(before);
  });
});
