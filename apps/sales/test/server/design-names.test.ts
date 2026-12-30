import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { refuseLostNames } from '@sales-suite/app-builder';
import type { JsonObject } from '@sales-suite/platform';
import { ICONS } from '@sales-suite/platform/page-engine';
import { readsSetting } from '../../src/server/routes/builder.js';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 1 }); }, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown): Promise<any> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 400)}`).toBe(200);
  return answer.body;
};
const make = (kind: string, name: string, body: JsonObject) => world.call('POST', '/builder/designs', { kind, name, label: 'Made up', body });
/** The sentences of a refused save, and the same from the check that keeps nothing. */
const refusedFor = async (kind: string, name: string, body: JsonObject): Promise<string[]> => {
  const { status, body: answer } = await make(kind, name, body);
  expect(status, JSON.stringify(answer)).toBe(400);
  const said = answer.errors.map((e: { message: string }) => e.message);
  const { problems } = await good('POST', '/builder/designs/check', { kind, name, label: 'Made up', body });
  expect(problems.map((p: { message: string }) => p.message)).toEqual(said);
  expect(answer.message).toBe(said[0]);
  return said;
};
const widget = (report: string): JsonObject => ({ columnIndex: 0, rowIndex: 0, colSpan: 3, rowSpan: 4, dashboardComponent: { title: 'Made up', componentType: 'Metric', report, chartSummary: { aggregate: 'RowCount' } } });
const dashboard = (...reports: string[]): JsonObject => ({ title: 'Made up', folder: 'Sales_Dashboards', dashboardType: 'LoggedInUser', gridColumns: 12, dashboardGridComponents: reports.map(widget) });

describe('a design that names something that is not there', () => {
  it('is refused with one sentence for each name', async () => {
    expect(await refusedFor('listView', 'Lead.Odd', { filterScope: 'Everything', columns: ['Name', 'Shoe_Size__c', 'Owner.Shoe'], filters: [] })).toEqual(['There is no field "Shoe_Size__c" on Lead.', 'There is no field "Owner.Shoe" on Lead.']);
    expect(await refusedFor('compactLayout', 'Lead.Odd', { fields: ['Name', 'Shoe_Size__c'] })).toEqual(['There is no field "Shoe_Size__c" on Lead.']);
    expect(await refusedFor('app', 'Odd', { label: 'Odd', tabs: ['standard-Lead', 'Nowhere'], icon: 'utility:no_such_picture', color: 'green' })).toEqual([
      expect.stringContaining('Choose the icon'), expect.stringContaining('The color of the app'), 'There is no tab "Nowhere".',
    ]);
    expect(await refusedFor('dashboard', 'Odd', dashboard('Tasks_Due', 'No_Such_Report'))).toEqual(['There is no report "No_Such_Report".']);
    expect(await refusedFor('text', 'My_Own_Text', { value: 'Hello' })).toEqual([expect.stringContaining('shows no text named "My_Own_Text"')]);
    expect(await refusedFor('setting', 'My_Own_Setting', { value: true })).toEqual([expect.stringContaining('reads no setting named "My_Own_Setting"')]);
    expect(await refusedFor('setting', 'List_Settings_Nothing__c', { object: 'Nothing__c' })).toEqual([expect.stringContaining('reads no setting')]);
  });

  it('is refused by the lists of the pages too', async () => {
    const { status, body } = await world.call('POST', '/lists/Lead', { label: 'Odd list', body: { filterScope: 'Everything', columns: ['Shoe_Size__c'], filters: [] } });
    expect([status, body.message]).toEqual([400, 'There is no field "Shoe_Size__c" on Lead.']);
  });

  it('is saved when all its names are there', async () => {
    expect((await make('listView', 'Lead.Fine', { filterScope: 'Everything', columns: ['Name', 'Owner.Alias', 'ConvertedAccount.Name'], filters: [], sortField: 'Name' })).body).toMatchObject({ design: { name: 'Lead.Fine' } });
    expect((await make('setting', 'List_Settings_Topic', { object: 'Topic' })).status).toBe(200);
  });

  it('can still be changed when the name was in it before', async () => {
    const report = (await good('GET', '/builder/designs/report/Tasks_Due')).body;
    await good('POST', '/builder/designs', { kind: 'report', name: 'Short_Lived', label: 'Short Lived', body: { ...report, name: 'Short Lived' } });
    const { design } = await good('POST', '/builder/designs', { kind: 'dashboard', name: 'Two_Parts', label: 'Two parts', body: dashboard('Tasks_Due', 'Short_Lived') });
    // As after a report that an older program let go.
    await world.core.db.query("UPDATE crm_design_versions SET body = replace(body::text, 'Short_Lived', 'Gone_Report')::jsonb WHERE design_id = $1", [design.id]);
    const save = (...reports: string[]) => world.call('PUT', '/builder/designs/dashboard/Two_Parts', { label: 'Two parts', baseVersion: 1, body: dashboard(...reports) });
    expect((await save('Gone_Report', 'Another_One')).body.message).toBe('There is no report "Another_One".');
    expect((await save('Gone_Report')).status).toBe(200);
  });

  it('is not among those the program comes with', async () => {
    const seed = fileURLToPath(new URL('../../seed/', import.meta.url));
    const { platform } = world.core;
    const ctx = world.core.systemContext();
    let looked = 0;
    for (const kind of ['listView', 'compactLayout', 'app', 'dashboard', 'text', 'setting'] as const) {
      for (const file of readdirSync(join(seed, kind))) {
        for (const { name, label, body } of [JSON.parse(readFileSync(join(seed, kind, file), 'utf8'))].flat()) {
          looked++;
          // Looked at as if it were new: what a design had before is never complained about.
          await expect(refuseLostNames({ platform, readsSetting }, ctx, { kind, name, body }, null), `${kind} ${name} ${label}`).resolves.toBeUndefined();
        }
      }
    }
    expect(looked).toBeGreaterThan(80);
  });

  it('has only pictures that the pages have', () => {
    const pages = Object.keys(JSON.parse(readFileSync(new URL('../../../../web/src/ui/vendor/icons/sha256.json', import.meta.url), 'utf8')));
    expect(ICONS.length).toBeGreaterThan(600);
    expect(ICONS.filter((icon) => !pages.includes(icon))).toEqual([]);
  });
});

describe('the answers of the App Builder', () => {
  it('say each thing that is wrong once', async () => {
    const { status, body } = await world.call('POST', '/builder/designs', { kind: 'validationRule', name: 'Lead.Odd', label: 'Odd', body: { active: true, errorConditionFormula: 'TRUE', errorMessage: '' } });
    expect(status).toBe(400);
    const said = body.errors.map((e: { message: string }) => e.message);
    expect(said).toEqual([...new Set(said)]);
    expect(said).toHaveLength(1);
  });

  it('list the pages, reports, automations and tabs of an object', async () => {
    const names = async (kind: string, object: string): Promise<string[]> => (await good('GET', `/builder/designs?kind=${kind}&object=${object}`)).map((d: { name: string }) => d.name);
    expect(await names('page', 'Lead')).toEqual(['Lead_Record_Page']);
    expect(await names('report', 'Opportunity')).toEqual(expect.arrayContaining(['Pipeline_by_Stage', 'Closed_Won_This_Quarter']));
    expect(await names('report', 'Opportunity')).not.toContain('Open_Leads_by_Status');
    expect(await names('flow', 'Opportunity')).toEqual(['Won_Opportunity_Follow_Up']);
    expect(await names('flow', 'Lead')).toEqual([]);
    expect(await names('pageAssignment', 'Lead')).toEqual(['Sales.Lead']);
    expect(await names('tab', 'Lead')).toEqual(['standard-Lead']);
    expect((await names('field', 'Lead')).every((n) => n.startsWith('Lead.'))).toBe(true);
  });

  it('give an object its new label everywhere it has one', async () => {
    await good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' } });
    const rename = (to: JsonObject) => good('POST', '/builder/designs/object/Boat__c/rename', to);
    expect(await rename({ label: 'Ferry' })).toMatchObject({ label: 'Ferry', body: { label: 'Ferry', pluralLabel: 'Ferries' } });
    expect(await good('GET', '/objects/Boat__c/describe')).toMatchObject({ label: 'Ferry', labelPlural: 'Ferries' });
    expect(await rename({ label: 'Craft', pluralLabel: 'Craft' })).toMatchObject({ label: 'Craft', body: { label: 'Craft', pluralLabel: 'Craft' } });
    expect((await world.call('POST', '/builder/designs/object/Boat__c/rename', { label: '  ' })).status).toBe(400);
    const list = await good('POST', '/builder/designs/listView/Lead.Fine/rename', { label: 'Better' });
    expect(list.label).toBe('Better');
  });

  it('try an automation that is not active in its newest version', async () => {
    const { body } = await good('GET', '/builder/designs/flow/Won_Opportunity_Follow_Up');
    await good('POST', '/builder/designs', { kind: 'flow', name: 'Quiet', label: 'Quiet', body: { ...body, label: 'Quiet', status: 'Draft' } });
    const { result } = await good('POST', '/builder/flows/debug', { name: 'Quiet', record: { values: { Name: 'Made up deal', StageName: 'Closed Won', CloseDate: '2026-12-31' } } });
    expect(result.status).toBe('finished');
    expect(await world.call('POST', '/builder/flows/debug', { name: 'Quiet', record: { id: '006000000000000AAA' } })).toMatchObject({ status: 404 });
  });
});
