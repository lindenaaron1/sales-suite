import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until } from '../server/world.js';
import { teamWorld, type TeamWorld } from './world.js';

/** The right to export, for every object that a file holds values of. `a2` may take out leads and contacts, nothing else. */
let world: TeamWorld;

beforeAll(async () => {
  world = await teamWorld({ wide: true });
  await world.set('a2', { role: 'taker' });
  const account = await world.make('Account', { Name: 'Thornbury Works', Phone: '555-0142', Industry: 'Energy' }, 'a2');
  await world.make('Contact', { LastName: 'Umber', AccountId: account }, 'a2');
  await world.make('Lead', { LastName: 'Thornbury', Company: 'Thornbury Leads' }, 'a2');
  await world.make('Opportunity', { Name: 'Thornbury deal', StageName: 'Prospecting', CloseDate: '2027-02-28', Amount: 4242 }, 'a2');
  const ada = world.as('ada');
  await ada.good('POST', '/builder/designs', { kind: 'report', name: 'Leads_And_Deals', label: 'Leads and deals', body: BOTH });
  await ada.good('POST', '/builder/designs', { kind: 'listView', name: 'Contact.With_Phones', label: 'With Phones', body: { label: 'With Phones', columns: ['Name', 'Account.Phone'], filters: [], filterScope: 'Everything' } });
}, 180_000);
afterAll(() => world.close());

/** A joined report: leads in one block, opportunities in the other. */
const BOTH = {
  name: 'Leads and deals', format: 'MultiBlock', reportType: 'Lead', showDetails: true,
  block: [{ name: 'Leads', reportType: 'Lead', columns: [{ field: 'Company' }] }, { name: 'Deals', reportType: 'Opportunity', columns: [{ field: 'Name' }, { field: 'Amount' }] }],
};

const start = (who: 'a2' | 'ma' | 'ada', source: object, columns: unknown = 'visible') => world.as(who).call('POST', '/data/exports', { source, columns, format: 'csv', reportLayout: 'details' });

async function fileOf(who: 'a2' | 'ma' | 'ada', id: string): Promise<string> {
  const done = await until(() => world.as(who).good('GET', `/data/exports/${id}`), (e: any) => e.status === 'done' || e.status === 'failed');
  expect(done.status, JSON.stringify(done)).toBe('done');
  return (await world.as(who).call('GET', `/data/exports/${id}/file`)).bytes.toString('utf8');
}

describe('the right to export', () => {
  it('is asked for every block of a joined report, saved or changed on the screen', async () => {
    expect((await start('a2', { object: 'Opportunity', spec: { fields: ['Name'] } }, ['Name'])).status).toBe(403);
    expect((await start('a2', { object: 'Lead', spec: { fields: ['Company'] } }, ['Company'])).status).toBe(200);
    for (const source of [{ report: 'Open_Leads_by_Status', body: BOTH }, { report: 'Leads_And_Deals' }]) {
      const refused = await start('a2', source);
      expect(refused.status, JSON.stringify(source).slice(0, 60)).toBe(403);
    }
    // Somebody who may take out both gets the file, and the log names both objects.
    await world.written();
    const started = await start('ma', { report: 'Leads_And_Deals' });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const [line] = await world.written();
    expect(line).toMatchObject({ what: 'export' });
    expect(line!.text).toContain('Lead');
    expect(line!.text).toContain('Opportunity');
    await fileOf('ma', started.body.id);
  });

  it('is asked for the object of every column that goes through a lookup: chosen columns, the columns of a list, a report', async () => {
    const contacts = { object: 'Contact', spec: { fields: ['LastName', 'Account.Phone'] } };
    expect((await start('a2', contacts, ['LastName', 'Account.Phone'])).status).toBe(403);
    expect((await start('a2', { list: { object: 'Contact', name: 'With_Phones' } })).status).toBe(403);
    expect((await start('a2', { report: 'Open_Leads_by_Status', body: { name: 'Phones', reportType: 'Contact', columns: [{ field: 'LastName' }, { field: 'Account.Phone' }] } })).status).toBe(403);
    expect((await start('a2', { report: 'Open_Leads_by_Status', body: { name: 'By industry', reportType: 'Contact', format: 'Summary', columns: [{ field: 'LastName' }], groupingsDown: [{ field: 'Account.Industry' }] } })).status).toBe(403);
    // The refusal says which records it is about.
    expect((await start('a2', { list: { object: 'Contact', name: 'With_Phones' } })).body.message).toBe("This export has columns of Account records, and your role doesn't include exporting those.");
    // A filter shows no value.
    const filtered = await start('a2', { report: 'Open_Leads_by_Status', body: { name: 'Energy', reportType: 'Contact', columns: [{ field: 'LastName' }], filter: { criteriaItems: [{ column: 'Account.Industry', operator: 'equals', value: 'Energy' }] } } });
    expect(filtered.status, JSON.stringify(filtered.body)).toBe(200);
    expect(await fileOf('a2', filtered.body.id)).toContain('Umber');
    // With the right for accounts the same list goes out.
    const whole = await start('ma', { list: { object: 'Contact', name: 'With_Phones' } });
    expect(whole.status).toBe(200);
    expect(await fileOf('ma', whole.body.id)).toContain('555-0142');
  });

  it('lets the name of a linked record go with the row, as every list shows it', async () => {
    const named = await start('a2', { object: 'Contact', spec: { fields: ['LastName', 'Account.Name'] } }, ['LastName', 'Account.Name']);
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    expect(await fileOf('a2', named.body.id)).toContain('Thornbury Works');
    const report = await start('a2', { report: 'Open_Leads_by_Status', body: { name: 'Names', reportType: 'Contact', columns: [{ field: 'LastName' }, { field: 'Account.Name' }, { field: 'AccountId' }] } });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
  });

  it('is asked again when the file is fetched: an export made before the right was taken away stays in', async () => {
    const started = await start('ma', { object: 'Lead', spec: { fields: ['Company'] } }, ['Company']);
    expect(await fileOf('ma', started.body.id)).toContain('Thornbury Leads');
    const all = { see: true, create: true, edit: true, delete: true, import: true, export: true };
    const program = { builder: false, reports: true, transfer: true };
    await world.as('ada').good('PUT', '/team/roles/manager', { objects: { Lead: { ...all, export: false } }, others: all, program });
    try {
      expect(await world.as('ma').call('GET', `/data/exports/${started.body.id}/file`)).toMatchObject({ status: 403, body: { message: "Your role doesn't include exporting records of this kind." } });
      // An admin still has it.
      expect((await world.as('ada').call('GET', `/data/exports/${started.body.id}/file`)).status).toBe(200);
    } finally {
      await world.as('ada').good('PUT', '/team/roles/manager', { objects: {}, others: all, program });
    }
    expect((await world.as('ma').call('GET', `/data/exports/${started.body.id}/file`)).status).toBe(200);
  });
});
