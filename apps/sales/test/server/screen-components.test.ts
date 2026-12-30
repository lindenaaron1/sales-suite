import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { FlowRunView } from '@sales-suite/platform/automation';
import { serverWorld, type ServerWorld } from './world.js';

/** File Upload and Data Table with this program's own files and records. */
let world: ServerWorld;
let garden: string;
const text = (stringValue: string) => ({ stringValue });
const component = (name: string, extensionName: string, inputs: Readonly<Record<string, JsonObject>>): JsonObject => ({
  name, fieldType: 'ComponentInstance', extensionName, isRequired: true, storeOutputAutomatically: true, inputParameters: Object.entries(inputs).map(([key, value]) => ({ name: key, value })),
});
const flow = (name: string, fields: readonly JsonObject[], said: string, more: JsonObject = {}, first = 'Ask') => ({
  kind: 'flow' as const, name, label: name, active: true, body: {
    processType: 'Flow', status: 'Active', start: { connector: { targetReference: first } }, variables: [{ name: 'recordId', dataType: 'String', isInput: true }],
    screens: [{ name: 'Ask', label: 'Ask', connector: { targetReference: 'Done' }, fields: [...fields] }, { name: 'Done', label: 'Done', fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: said }] }], ...more,
  } as JsonObject,
});

beforeAll(async () => {
  world = await serverWorld({ leads: 8 });
  const made = await world.call('POST', '/builder/objects', { name: 'Garden__c', label: 'Garden', pluralLabel: 'Gardens', nameField: { type: 'Text', label: 'Garden Name' }, allowActivities: true });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  garden = (await world.call('POST', '/records/Garden__c', { values: { Name: 'Made-up garden' } })).body.id;
  const uploadTo = { label: text('Plans of the garden'), recordId: { elementReference: 'recordId' }, required: { booleanValue: true } };
  await world.core.platform.designs.seed(world.core.systemContext('migration'), [
    flow('One_File', [component('Plans', 'forceContent:fileUpload', { ...uploadTo, accept: text('.pdf, png') })], '{!Plans.uploadedFileNames} {!Plans.contentDocIds}'),
    flow('Many_Files', [component('Plans', 'forceContent:fileUpload', { ...uploadTo, multiple: { booleanValue: true } })], '{!Plans.uploadedFileNames}'),
    flow('Pick_Leads', [component('Leads', 'flowruntime:datatable', { label: text('Leads'), tableData: { elementReference: 'Get_Leads' }, selectionMode: text('MULTI_SELECT'), columns: text(JSON.stringify(['Company', 'Phone', 'Email', 'Web_Link__c'].map((apiName) => ({ apiName })))) })], 'Done', {
      recordLookups: [{ name: 'Get_Leads', label: 'Get Leads', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'Ask' } }],
    }, 'Get_Leads'),
  ], { existing: 'replace' });
}, 180_000);
afterAll(() => world.close());

const ok = async (path: string, body: object): Promise<FlowRunView> => {
  const answer = await world.call<FlowRunView>('POST', path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body;
};
const start = (name: string) => ok(`/flows/${name}/start`, { recordId: garden });
const next = (v: FlowRunView, values: object) => ok(`/flows/runs/${v.runId}/next`, { step: v.step, values });
const upload = async (name: string): Promise<string> => {
  const answer = await world.upload('/files', name, Buffer.from('made up'), { recordId: garden });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.documentId;
};
const said = (v: FlowRunView): string => (v.screen!['fields'] as { fieldText: string }[])[0]!.fieldText;

describe('File Upload', () => {
  it('gives back the files the person uploaded, which stay on the record', async () => {
    const v = await start('One_File');
    expect(v.values['Plans']).toMatchObject({ label: 'Plans of the garden', accept: '.pdf,.png', multiple: false, recordId: garden, contentDocIds: [], rehearsal: false });
    expect((await next(v, { Plans: { contentDocIds: [] } })).errors).toMatchObject([{ field: 'Plans', message: 'Complete this field.' }]);
    const again = await start('One_File');
    const id = await upload('plan.PDF');
    expect(said(await next(again, { Plans: { contentDocIds: [id], uploadedFileNames: ['a name the browser made up'] } }))).toBe(`[plan.PDF] [${id}]`);
    expect((await world.call('GET', `/files?recordId=${garden}`)).body).toMatchObject([{ name: 'plan.PDF' }]);
  });

  it('refuses a file of another kind, one too many, and what is no file', async () => {
    const wrong = async (name: string, contentDocIds: string[]) => (await next(await start(name), { Plans: { contentDocIds } })).errors.map((e) => e.message);
    const mine = await upload('mine.pdf');
    expect(await wrong('Many_Files', [garden])).toEqual(['A file wasn\'t uploaded. Upload it again.']);
    expect(await wrong('One_File', [await upload('plan.docx')])).toEqual(['plan.docx can\'t be used here. Accepted formats: .pdf, .png.']);
    const two = [mine, await upload('other.pdf')];
    expect(await wrong('One_File', two)).toEqual(['Upload only one file.']);
    expect(said(await next(await start('Many_Files'), { Plans: { contentDocIds: two } }))).toBe('[mine.pdf, other.pdf]');
  });

  it('takes no file in a run that is rolled back, because an upload can\'t be', async () => {
    const v = await ok('/flows/One_File/start', { recordId: garden, debug: { rollback: true } });
    expect(v.values['Plans']).toMatchObject({ rehearsal: true });
  });
});

describe('Data Table', () => {
  it('shows records as words only: nothing in it is a link', async () => {
    const field = await world.call('POST', '/builder/fields/Lead', { name: 'Web_Link__c', label: 'Web Link', body: { type: 'Text', label: 'Web Link', formula: 'HYPERLINK("tel:" & Phone, "Call " & Phone)' } });
    expect(field.status, JSON.stringify(field.body)).toBe(200);
    const { records } = world.core.platform;
    const ctx = world.core.systemContext();
    const { id } = await records.create(ctx, 'Lead', { LastName: 'Tester', Company: 'Table Co', Phone: '(555) 555-0161', Email: 'table@example.com', OwnerId: world.me });
    expect((await records.get(ctx, 'Lead', id, ['Web_Link__c']))!.values['Web_Link__c']).toContain('<a href="tel:');

    const v = await start('Pick_Leads');
    const table = v.values['Leads'] as { columns: { name: string }[]; rows: { id: string; values: JsonObject }[] };
    expect(table.columns.map((c) => c.name)).toEqual(['Company', 'Phone', 'Email', 'Web_Link__c']);
    expect(table.rows.find((r) => r.id === id)!.values).toEqual({ Company: 'Table Co', Phone: '(555) 555-0161', Email: 'table@example.com', Web_Link__c: 'Call (555) 555-0161' });
    expect(JSON.stringify([v.values, v.screen])).not.toMatch(/tel:|mailto:|href|<a/i);
  });
});
