import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Design, JsonObject } from '@sales-suite/platform';
import { serverWorld, type Answer, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 1 }); }, 180_000);
afterAll(() => world.close());

const at = (kind: string, name: string): string => `/builder/designs/${kind}/${encodeURIComponent(name)}`;
const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const design = (kind: string, name: string): Promise<Design<JsonObject>> => good('GET', at(kind, name));
const put = (d: Pick<Design<JsonObject>, 'kind' | 'name' | 'label'>, body: unknown, baseVersion: number, more: JsonObject = {}): Promise<Answer> =>
  world.call('PUT', at(d.kind, d.name), { label: d.label, body, baseVersion, ...more });
/** Puts a body in place past the checks, the way one from an older program would be there. */
const plant = (id: string, version: number, body: JsonObject): Promise<unknown> =>
  world.core.db.query('UPDATE crm_design_versions SET body = $3 WHERE design_id = $1 AND version = $2', [id, version, JSON.stringify(body)]);

const LIST = { columns: ['Name', 'Company'], filterScope: 'Everything', filters: [{ field: 'Status', operation: 'equals', value: 'New' }] };
const newList = async (name: string): Promise<Design<JsonObject>> =>
  (await good('POST', '/builder/designs', { kind: 'listView', name: `Lead.${name}`, label: name.replaceAll('_', ' '), body: LIST })).design;

describe('a list view', () => {
  it('that cannot be opened is not saved, restored or brought back from the bin', async () => {
    const list = await newList('Made_Up_List');
    const broken = { ...LIST, booleanFilter: '1 AND 7' };
    expect((await put(list, broken, 1)).status).toBe(400);
    const next = await put(list, { ...LIST, columns: ['Name'] }, 1);
    expect(next.status, JSON.stringify(next.body)).toBe(200);
    await plant(list.id, 1, broken);
    expect((await world.call('POST', `${at('listView', list.name)}/restore`, { version: 1 })).status).toBe(400);
    expect((await design('listView', list.name)).version).toBe(2);

    await plant(list.id, 2, broken);
    await good('DELETE', at('listView', list.name));
    expect((await world.call('POST', `/builder/bin/${list.id}/restore`, {})).status).toBe(400);
    await plant(list.id, 2, LIST);
    await good('POST', `/builder/bin/${list.id}/restore`, {});
  });

  it('goes back through History after it was given another name', async () => {
    const list = await newList('First_Name');
    expect((await put(list, { ...LIST, columns: ['Name'] }, 1)).status).toBe(200);
    await good('POST', `${at('listView', list.name)}/rename`, { name: 'Lead.Second_Name' });
    const other = await newList('First_Name');
    const { rows: [event] } = await world.core.db.query<{ id: number }>('SELECT id FROM crm_design_events WHERE design_id = $1 AND version = 1 ORDER BY id LIMIT 1', [list.id]);
    await good('POST', `/builder/history/${event!.id}/restore`, {});
    expect((await design('listView', 'Lead.Second_Name')).body['columns']).toEqual(LIST.columns);
    expect((await design('listView', 'Lead.First_Name')).version).toBe(other.version);
  });
});

describe('where a design is used', () => {
  const uses = (kind: string, name: string): Promise<{ kind: string; name: string; label: string; places: string[] }[]> => good('GET', `/builder/uses?kind=${kind}&name=${encodeURIComponent(name)}`);

  it('is said in the words of the screens, and an assignment leads to its page', async () => {
    const found = await uses('field', 'Lead.Status');
    expect(found.filter((u) => u.kind === 'layout').flatMap((u) => u.places)).toEqual(expect.arrayContaining([expect.stringMatching(/^section "/)]));
    const places = [...found, ...(await uses('object', 'Lead')), ...(await uses('field', 'Lead.Phone'))].filter((u) => ['page', 'layout'].includes(u.kind)).flatMap((u) => u.places);
    expect(places.length).toBeGreaterThan(2);
    expect(places.filter((p) => /region|instance|Layout (sections|columns|items)|_/i.test(p))).toEqual([]);

    const visibilityRule = { booleanFilter: null, criteria: [{ leftValue: '{!Record.Industry}', operator: 'EQUAL', rightValue: 'Banking' }] };
    const componentInstance = { componentName: 'force:detailPanel', identifier: 'force_detailPanel_9', componentInstanceProperties: [], visibilityRule };
    const flexiPageRegions = [{ name: 'main', type: 'Region', itemInstances: [{ componentInstance }] }];
    await good('POST', '/builder/designs', { kind: 'page', name: 'Ruled', label: 'Ruled', body: { masterLabel: 'Ruled', type: 'RecordPage', sobjectType: 'Lead', template: { name: 'flexipage:recordHomeTemplateDesktop' }, flexiPageRegions } });
    expect((await uses('field', 'Lead.Industry')).filter((u) => u.kind === 'page')).toEqual([expect.objectContaining({ name: 'Ruled', places: ['Record Detail, visibility rule'] })]);
    await good('DELETE', at('page', 'Ruled'));

    const assigned = await uses('page', 'Lead_Record_Page');
    expect(assigned).toEqual([expect.objectContaining({ kind: 'page', name: 'Lead_Record_Page' })]);
    expect(assigned[0]!.places[0]).toMatch(/^Activation: Lead records in /);
  });

  it('is said in plain words for automations, fields and rules too', async () => {
    const places = (await Promise.all(['Lead.Status', 'Lead.DoNotCall', 'Lead.Phone', 'Opportunity.Amount'].map((f) => uses('field', f)))).flat().filter((u) => ['flow', 'field', 'validationRule', 'listView', 'report'].includes(u.kind)).flatMap((u) => u.places);
    expect(places.length).toBeGreaterThan(5);
    expect(places.filter((p) => / > |assignments|lookups|criteria/i.test(p))).toEqual([]);
  });

  it('is taken out with a button where that is safe, and says why elsewhere', async () => {
    interface Line { readonly kind: string; readonly name: string; readonly takeOut?: readonly unknown[]; readonly stays?: string }
    const target = { kind: 'field', name: 'Lead.Crate__c' };
    await good('POST', '/builder/fields/Lead', { name: 'Crate__c', label: 'Crate', body: { type: 'Text', length: 20 } });
    await good('POST', '/builder/designs', { kind: 'listView', name: 'Lead.Crates', label: 'Crates', body: { label: 'Crates', columns: ['Name', 'Crate__c'], filters: [], filterScope: 'Everything' } });
    await good('POST', '/builder/designs', { kind: 'validationRule', name: 'Lead.Crate_Rule', label: 'Crate Rule', body: { active: true, errorConditionFormula: 'LEN(Crate__c) > 15', errorMessage: 'Too long.' } });
    const lines = async (): Promise<readonly Line[]> => (await uses('field', target.name)) as unknown as readonly Line[];
    const [list, rule] = ['listView', 'validationRule'].map((kind) => async () => (await lines()).find((u) => u.kind === kind));
    expect((await list!())!.takeOut).toEqual([{ kind: 'listView', name: 'Lead.Crates' }]);
    expect((await rule!())).toMatchObject({ stays: expect.stringContaining('rule') });

    await good('POST', '/builder/uses/take-out', { target, from: (await list!())!.takeOut });
    expect((await design('listView', 'Lead.Crates')).body['columns']).toEqual(['Name']);
    expect(await list!()).toBeUndefined();
    expect((await world.call('POST', '/builder/uses/take-out', { target, from: [{ kind: 'validationRule', name: 'Lead.Crate_Rule' }] })).status).toBe(400);
    for (const [kind, name] of [['validationRule', 'Lead.Crate_Rule'], ['listView', 'Lead.Crates'], ['field', target.name]] as const) await good('DELETE', at(kind, name));
  });
});

describe('the history', () => {
  it('offers Restore only for what can still come back', async () => {
    const { id } = await newList('Gone_Soon');
    const lines = async (): Promise<{ ref: { name: string }; canRestore: boolean; wasDeleted: boolean }[]> =>
      (await good('GET', '/builder/history?kind=listView')).entries.filter((e: { ref: { name: string } }) => e.ref.name === 'Lead.Gone_Soon');
    await good('DELETE', at('listView', 'Lead.Gone_Soon'));
    expect((await lines()).map((l) => [l.wasDeleted, l.canRestore])).toEqual([[true, true], [false, true]]);
    await good('POST', `/builder/bin/${id}/restore`, {});
    expect((await lines()).find((l) => l.wasDeleted)!.canRestore).toBe(false);
    await good('DELETE', at('listView', 'Lead.Gone_Soon'));
    await good('POST', `/builder/bin/${id}/erase`, {});
    expect((await lines()).filter((l) => l.canRestore)).toEqual([]);
  });
});

describe('what stays as it is', () => {
  it('is the app Sales: it can be changed, not deleted, switched off or renamed', async () => {
    const app = await design('app', 'Sales');
    expect((await world.call('DELETE', at('app', 'Sales'))).status).toBe(403);
    expect((await world.call('POST', `${at('app', 'Sales')}/activate`, { version: null })).status).toBe(403);
    expect((await world.call('POST', `${at('app', 'Sales')}/rename`, { name: 'Phone' })).status).toBe(403);
    expect((await put(app, app.body, app.version)).status).toBe(200);
  });

  it('is every field and object, which nobody can switch off, not even around the screens', async () => {
    for (const [kind, name] of [['field', 'Lead.Email'], ['object', 'Task']] as const) expect((await world.call('POST', `${at(kind, name)}/activate`, { version: null })).status, name).toBe(403);
  });

  it('is that a tab opens no phone or e-mail address', async () => {
    const tab = (url: string) => world.call('POST', '/builder/designs', { kind: 'tab', name: 'Outside', label: 'Outside', body: { url } });
    for (const url of ['tel:+15555550143', 'mailto:someone@example.com', '//example.com', 'javascript:alert(1)']) expect((await tab(url)).status, url).toBe(400);
    expect((await tab('https://example.com/page')).status).toBe(200);
  });

  it('is that a character the database cannot keep is taken out, and stops nothing', async () => {
    const field = await world.call('POST', '/builder/fields/Lead', { name: 'Odd__c', label: 'Odd', body: { label: 'Odd', type: 'Text', formula: '"a\0b"' }, addToLayouts: [] });
    expect(field.status, JSON.stringify(field.body)).toBe(200);
    const found = await world.call('POST', '/query', { object: 'Lead', fields: ['Name'], filters: [{ field: 'Company', operator: 'equals', value: 'No\0body' }] });
    expect(found, JSON.stringify(found.body)).toMatchObject({ status: 200, body: { records: [] } });
  });

});

it('Debug without rollback runs only a saved version', async () => {
  const flow = await design('flow', 'Won_Opportunity_Follow_Up');
  const { body } = await world.call('POST', '/builder/flows/debug', { name: flow.name, label: flow.label, body: flow.body, inputs: {}, rollback: false });
  expect(body.message).toContain('Save the automation first');
});

it('the session names the permissions of the owner: every one', async () => {
  expect((await good('GET', '/session')).user.permissions).toEqual(['sales.use', 'app-builder.use', 'import-export', 'users.manage']);
});
