import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Design, JsonObject, RecordValues } from '@sales-suite/platform';
import type { ConvertResult, DuplicatesView } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

// The designs "Lead conversion" and "Duplicate rules", from the Builder's routes to what the Sales does.
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 12 }); }, 180_000);
afterAll(() => world.close());

const good = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body as T;
};
const change = async (name: string, to: (body: JsonObject) => JsonObject): Promise<void> => {
  const design = await good<Design<JsonObject>>('GET', `/builder/designs/setting/${name}`);
  await good('PUT', `/builder/designs/setting/${name}`, { label: design.label, body: to(design.body), baseVersion: design.version });
};
const read = async (object: string, id: string): Promise<RecordValues> => (await good('GET', `/records/${object}/${id}`)).values;
const made = async (values: RecordValues): Promise<string> => (await good('POST', '/records/Lead', { values: { LastName: 'Sample', Company: 'Sample Harbor', ...values }, allowDuplicate: true })).id;
const convert = async (lead: string): Promise<ConvertResult> => good('POST', `/leads/${lead}/convert`, { account: { create: {} }, contact: { create: {} }, opportunity: { create: {} }, convertedStatus: 'Converted' });

it('copies what "Lead conversion" says into the new records', async () => {
  const usual = await convert(await made({ Title: 'Manager', City: 'Ashton', Website: 'https://www.example.com' }));
  expect(await read('Account', usual.accountId)).toMatchObject({ Name: 'Sample Harbor', BillingCity: 'Ashton', Website: 'https://www.example.com' });
  expect(await read('Contact', usual.contactId)).toMatchObject({ LastName: 'Sample', Title: 'Manager', MailingCity: 'Ashton' });
  expect(await read('Opportunity', usual.opportunityId!)).toMatchObject({ Name: 'Sample Harbor', StageName: 'Prospecting' });

  const mapping = (body: JsonObject) => (body['mapping'] as unknown as readonly { readonly field: string; readonly mapsTo: string }[]);
  await change('Lead_Conversion', (body) => ({
    ...body, stage: 'Qualification', closeInDays: 10, mapping: [...mapping(body).filter((m) => m.mapsTo !== 'Contact.Title'), { field: 'Title', mapsTo: 'Contact.Department' }],
  } as unknown as JsonObject));
  const { accountId: _, contactId, opportunityId } = await convert(await made({ Company: 'Sample Orchard', Title: 'Manager' }));
  expect(await read('Contact', contactId)).toMatchObject({ Title: null, Department: 'Manager' });
  const opportunity = await read('Opportunity', opportunityId!);
  expect(opportunity['StageName']).toBe('Qualification');
  const days = (Date.parse(`${opportunity['CloseDate']}T00:00:00Z`) - Date.parse(`${String(opportunity['CreatedDate']).slice(0, 10)}T00:00:00Z`)) / 86_400_000;
  expect(days).toBeGreaterThanOrEqual(9);
  expect(days).toBeLessThanOrEqual(10);
});

it('rounds a value of the lead when the field it goes to holds fewer decimal places', async () => {
  await good('POST', '/builder/fields/Lead', { name: 'Exact_Size__c', label: 'Exact Size', body: { type: 'Number', precision: 10, scale: 3 } });
  await change('Lead_Conversion', (body) => ({ ...body, mapping: [...(body['mapping'] as unknown as readonly { readonly mapsTo: string }[]).filter((m) => m.mapsTo !== 'Account.AnnualRevenue'), { field: 'Exact_Size__c', mapsTo: 'Account.AnnualRevenue' }] } as unknown as JsonObject));
  const { accountId } = await convert(await made({ Company: 'Sample Scales', Exact_Size__c: 12.625 }));
  expect(await read('Account', accountId)).toMatchObject({ AnnualRevenue: 13 });
});

it('a lead that wants no e-mail stays so as a contact, whatever "Lead conversion" copies', async () => {
  await change('Lead_Conversion', (body) => ({ ...body, mapping: (body['mapping'] as unknown as readonly { readonly mapsTo: string }[]).filter((m) => m.mapsTo !== 'Contact.HasOptedOutOfEmail') } as unknown as JsonObject));
  const { contactId } = await convert(await made({ Company: 'Sample Quarry', HasOptedOutOfEmail: true }));
  expect(await read('Contact', contactId)).toMatchObject({ HasOptedOutOfEmail: true });
});

it('finds duplicates by the rules and shows them in the columns of "Duplicate rules"', async () => {
  const id = await made({ Company: 'Sample Meadow', City: 'Elton', Title: 'Owner' });
  const look = (values: RecordValues): Promise<DuplicatesView> => good('POST', '/records/Lead/duplicates', values);
  const other = { LastName: 'Example', Company: 'Another', City: 'Elton', Title: 'Owner' };
  expect((await look({ ...other, LastName: 'Sample', Company: 'Sample Meadow' })).matches.map((m) => m.id)).toEqual([id]);
  expect((await look(other)).matches).toEqual([]);
  await change('Duplicate_Rules_Lead', (body) => ({ ...body, rules: [{ fields: ['City', 'Title'] }], columns: ['Name', 'Title'] }));
  const found = await look(other);
  expect([found.matches.map((m) => m.id), found.columns]).toEqual([[id], ['Name', 'Title']]);
  expect((await world.call('POST', '/records/Lead', { values: other, allowDuplicate: false })).body).toMatchObject({ errors: [{ code: 'DUPLICATES_DETECTED' }] });
});

it('keeps the settings and says where a field of them is used', async () => {
  expect((await world.call('DELETE', '/builder/designs/setting/Lead_Conversion')).status).not.toBe(200);
  const uses = JSON.stringify(await good('GET', '/builder/uses?kind=field&name=Contact.Department'));
  expect(uses).toContain('Lead conversion');
});

it('counts idle days and gives the columns that "List view settings" says', async () => {
  const lead = await made({ Company: 'Sample Prairie', City: 'Jasper' });
  await good('POST', '/records/Task', { values: { Subject: 'Call', WhoId: lead, Status: 'Completed', ActivityDate: new Date(world.clock.now.getTime() - 5 * 86_400_000).toISOString().slice(0, 10) } });
  const ask = () => good<{ counts: Record<string, number>; records: { id: string; values: RecordValues }[] }>('POST', '/intelligence/Lead/query', { created: 'ALL', ownerId: null, important: false, metric: 'total', filters: [], sort: [] });
  const before = await ask();
  expect(before.records.find((r) => r.id === lead)!.values).not.toHaveProperty('City');
  await change('List_Settings_Lead', (body) => ({ ...body, display: 'kanban', intelligence: { ...(body['intelligence'] as JsonObject), columns: ['City'], idleDays: 3 } }));
  const after = await ask();
  expect(after.counts['idle']).toBe(before.counts['idle']! + 1);
  expect(after.records.find((r) => r.id === lead)!.values).toHaveProperty('City', 'Jasper');
  expect((await good('GET', '/lists/Lead')).settings).toMatchObject({ display: 'kanban', kanban: { groupBy: 'Status' }, intelligence: { columns: ['City'], idleDays: 3 } });
});

it('names the designs that go on using a value of a picklist', async () => {
  const uses = async (value: string): Promise<string> => JSON.stringify(await good('GET', `/builder/uses?kind=field&name=Opportunity.StageName&value=${encodeURIComponent(value)}`));
  expect(await uses('Qualification')).toContain('Lead conversion');
  expect(await uses('No such stage')).toBe('[]');
});
