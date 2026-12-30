import { afterAll, beforeAll, expect, it } from 'vitest';
import { serverWorld, type ServerWorld } from './world.js';

/** An object somebody made in the Builder works like the ones the Sales comes with. */
let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld({ leads: 4 });
  await good('POST', '/builder/objects', { name: 'Garden__c', label: 'Garden', pluralLabel: 'Gardens', nameField: { type: 'Text', label: 'Garden Name' } });
}, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
  return answer.body;
};
const garden = async (values: object): Promise<string> => (await world.core.platform.records.create(world.core.systemContext(), 'Garden__c', values as never)).id;

it('its lists go by the name, also one saved without an order, and say which columns are searched', async () => {
  for (const Name of ['Zinnia bed', 'Aster bed']) await garden({ Name });
  await good('POST', '/lists/Garden__c', { label: 'Loose', name: 'Loose', body: { filterScope: 'Everything', columns: ['Name', 'CreatedBy.Name', 'CreatedDate'], filters: [{ field: 'Name', operation: 'contains', value: 'bed' }], booleanFilter: null } });
  const { list, records, columns } = await good('POST', '/lists/Garden__c/Loose/query', {});
  expect(list.body).toMatchObject({ sortField: 'Name', sortOrder: 'Asc' });
  expect(records.map((r: { values: { Name: string } }) => r.values.Name)).toEqual(['Aster bed', 'Zinnia bed']);
  expect(columns.map((c: { searchable: boolean }) => c.searchable)).toEqual([true, true, false]);
  expect((await good('GET', '/lists/Garden__c')).lists.map((l: { label: string }) => l.label)).toEqual(expect.arrayContaining(['All', 'Loose', 'Recently Viewed']));
});

it('an import shows the numbers and the owner it will give, and the preview uses none up', async () => {
  await good('POST', '/builder/objects', { name: 'Shed__c', label: 'Shed', pluralLabel: 'Sheds', nameField: { type: 'AutoNumber', label: 'Shed Number', displayFormat: 'S-{0000}' } });
  await good('POST', '/builder/fields/Shed__c', { name: 'Place__c', label: 'Place', body: { label: 'Place', type: 'Text', length: 40 } });
  const uploaded = (await world.upload('/data/imports', 'made up sheds.csv', Buffer.from('Place\r\nNorth\r\nSouth'), { object: 'Shed__c' })).body;
  await good('PUT', `/data/imports/${uploaded.id}/plan`, { object: 'Shed__c', mode: 'insert', mapping: [{ column: 'Place', field: 'Place__c' }] });
  const preview = async () => {
    await good('POST', `/data/imports/${uploaded.id}/preview`, {});
    await world.core.data.imports.finished(uploaded.id);
    return good('GET', `/data/imports/${uploaded.id}`);
  };
  await preview();
  const view = await preview();
  expect(view.status, view.message ?? '').toBe('previewed');
  const of = (name: string) => view.preview.map((r: { fields: readonly { name: string }[] }) => r.fields.find((f) => f.name === name));
  expect(of('Name').map((f: { to: string }) => f.to)).toEqual(['S-0001', 'S-0002']);
  for (const owner of of('OwnerId')) expect(owner).toMatchObject({ toName: 'Owner' });
  await good('POST', `/data/imports/${uploaded.id}/run`, { confirmed: [] });
  await world.core.data.imports.finished(uploaded.id);
  const { records } = await world.core.platform.records.query(world.core.systemContext(), { object: 'Shed__c', fields: ['Name', 'Place__c'], sort: [{ field: 'Name', direction: 'asc' }] });
  expect(records.map((r) => [r.values['Name'], r.values['Place__c']])).toEqual([['S-0001', 'North'], ['S-0002', 'South']]);
});

it('a button that makes a record says its number, unless it has words of its own', async () => {
  const on = await garden({ Name: 'Garden with a shed' });
  const made = async (name: string, more: object = {}): Promise<any> => {
    const body = { type: 'Create', label: name, targetObject: 'Shed__c', quickActionLayout: { layoutSectionStyle: 'TwoColumnsLeftToRight', quickActionLayoutColumns: [{ quickActionLayoutItems: [{ field: 'Place__c', uiBehavior: 'Edit', emptySpace: false }] }] }, ...more };
    await good('POST', '/builder/designs', { kind: 'quickAction', name: `Garden__c.${name}`, label: name, body });
    await good('POST', `/builder/designs/quickAction/Garden__c.${name}/activate`, { version: 1 });
    return (await good('POST', `/actions/Garden__c.${name}`, { recordId: on, values: { Place__c: 'East' } }));
  };
  const plain = await made('New_Shed');
  const shed = plain.changed.find((c: { object: string }) => c.object === 'Shed__c');
  expect(plain.toast).toEqual({ variant: 'success', title: 'Shed "S-0003" was created.', record: { object: 'Shed__c', id: shed.id, name: 'S-0003' } });
  expect((await made('Quick_Shed', { successMessage: 'The shed is there.' })).toast).toEqual({ variant: 'success', title: 'The shed is there.' });
});

it('its lists offer New and Import, and reports can be made of it', async () => {
  const [list] = (await good('GET', '/builder/designs?kind=listView&object=Garden__c')) as readonly { readonly name: string }[];
  const { buttons } = await good('POST', `/lists/Garden__c/${encodeURIComponent(list!.name.replace('Garden__c.', ''))}/query`, {});
  expect(buttons.map((b: { name: string }) => b.name)).toEqual(['New', 'Import']);
  expect((await good('GET', '/builder/report-types')).map((t: { name: string }) => t.name)).toContain('Garden__c');
});

it('two objects joined by a lookup have a report type of their own, and a report opened in the builder is among the recent ones', async () => {
  await good('POST', '/builder/objects', { name: 'Tree__c', label: 'Tree', pluralLabel: 'Trees', nameField: { type: 'Text', label: 'Tree Name' } });
  await good('POST', '/builder/fields/Tree__c', { name: 'Garden__c', label: 'Garden', body: { label: 'Garden', type: 'Lookup', referenceTo: 'Garden__c', relationshipName: 'Trees', relationshipLabel: 'Trees' } });
  const { id } = await world.core.platform.records.create(world.core.systemContext(), 'Garden__c', { Name: 'Orchard' });
  await world.core.platform.records.create(world.core.systemContext(), 'Tree__c', { Name: 'Apple', Garden__c: id });
  const pair = (await good('GET', '/builder/report-types')).find((t: { label: string }) => t.label === 'Gardens with Trees');
  expect(pair).toMatchObject({ name: 'Garden__c$Tree__c.Garden__c', category: 'Other Reports', baseObject: 'Garden__c' });
  expect((await good('GET', `/report-types/${encodeURIComponent(pair.name)}`)).sections.map((s: { label: string }) => s.label)).toEqual(expect.arrayContaining(['Garden', 'Tree']));
  const body = { name: 'Orchards', reportType: pair.name, format: 'Tabular', columns: [{ field: 'Name' }] };
  expect((await good('POST', '/reports/run', { body })).rows.map((r: { cells: readonly { label: string }[] }) => r.cells[0]!.label)).toEqual(['Orchard']);

  await good('POST', '/builder/designs', { kind: 'report', name: 'Orchards', label: 'Orchards', body });
  const viewedAt = async () => (await good('GET', '/reports')).find((r: { name: string }) => r.name === 'Orchards').viewedAt;
  expect(await viewedAt()).toBeNull();
  await good('POST', '/reports/Orchards/viewed', {});
  expect(await viewedAt()).not.toBeNull();
});
