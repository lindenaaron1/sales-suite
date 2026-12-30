import { afterAll, beforeAll, expect, it } from 'vitest';
import { serverWorld, type ServerWorld } from './world.js';

/** What the program keeps beside the designs under the name of a field or an app. */
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
  return answer.body;
};

it('a calendar goes on when its date field gets another API name', async () => {
  await good('POST', '/builder/fields/Lead', { name: 'Visit__c', label: 'Visit', body: { type: 'Date' } });
  await good('POST', '/calendars', { name: 'Visits', object: 'Lead', startField: 'Visit__c', nameField: 'Name' });
  await good('POST', '/builder/designs/field/Lead.Visit__c/rename', { name: 'Lead.Meeting__c' });
  expect((await good('GET', '/calendars')).own).toMatchObject([{ startField: 'Meeting__c' }]);
  expect((await good('GET', '/calendars/items?from=2026-07-01&to=2026-07-08')).broken).toEqual([]);
});

it('a saved import mapping and a person\'s own set-up of the lists know a field by its new API name', async () => {
  await good('POST', '/builder/fields/Lead', { name: 'Stage__c', label: 'Stage', body: { type: 'Text', length: 40 } });
  await good('PUT', '/data/import-maps', { object: 'Lead', name: 'Fair', mapping: [{ column: 'Step', field: 'Stage__c' }, { column: 'Town', field: 'City' }] });
  const settings = (field: string) => ({
    'list-sort:Lead/AllLeads': [{ field, direction: 'asc' }], 'list-widths:Lead/AllLeads': { Company: 100, [field]: 200 },
    'list-charts:Lead': [{ name: 'Stage__c', type: 'bar', aggregate: 'count', field: null, groupBy: field }], 'list-kanban:Lead': { groupBy: field, summarizeBy: null },
  });
  for (const [key, value] of [...Object.entries(settings('Stage__c')), ['list-kanban:Account', { groupBy: 'Stage__c', summarizeBy: null }]] as const) await good('PUT', '/settings', { key, value });
  await good('POST', '/builder/designs/field/Lead.Stage__c/rename', { name: 'Lead.Phase__c' });
  expect((await good('GET', '/data/import-maps?object=Lead')).map((m: { mapping: unknown }) => m.mapping)).toEqual([[{ column: 'Step', field: 'Phase__c' }, { column: 'Town', field: 'City' }]]);
  expect((await good('GET', '/session')).settings).toMatchObject({ ...settings('Phase__c'), 'list-kanban:Account': { groupBy: 'Stage__c', summarizeBy: null } });
});

it('favorites and tabs of an app follow its new name, and go when it is erased', async () => {
  const favorite = (id: string, href: string) => ({ id, label: id, kind: 'Object', href, icon: 'standard:lead' });
  const app = (name: string) => good('POST', '/builder/designs', { kind: 'app', name, label: name, body: { label: name, tabs: ['standard-Lead'] } });
  const hrefs = async () => (await good('GET', '/favorites')).map((f: { href: string }) => f.href);
  const tabs = async () => Object.keys((await good('GET', '/session')).settings).filter((k) => k.startsWith('nav:'));
  await app('Pier');
  await app('Pier_Two');
  await good('PUT', '/settings', { key: 'nav:Pier', value: [{ tab: 'standard-Lead' }] });
  await good('PUT', '/favorites', { favorites: [favorite('a', '/apps/Pier/o/Lead/list'), favorite('b', '/sales/o/Lead/list'), favorite('c', '/apps/Pier_Two/o/Lead/list')] });
  await good('POST', '/builder/designs/app/Pier/rename', { name: 'Dock' });
  expect(await hrefs()).toEqual(['/apps/Dock/o/Lead/list', '/sales/o/Lead/list', '/apps/Pier_Two/o/Lead/list']);
  expect(await tabs()).toEqual(['nav:Dock']);

  await good('POST', '/builder/apps/Dock/delete', { parts: [] });
  const [gone] = await good('GET', '/builder/bin') as { id: string }[];
  await good('POST', `/builder/bin/${gone!.id}/erase`, {});
  expect(await hrefs()).toEqual(['/sales/o/Lead/list', '/apps/Pier_Two/o/Lead/list']);
  expect(await tabs()).toEqual([]);
});
