import { afterAll, beforeAll, expect, it } from 'vitest';
import type { DashboardResult, DesignListItem } from '@sales-suite/platform/api';
import type { FolderView } from '@sales-suite/platform/folders-api';
import { serverWorld, type Answer, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 10 }); }, 180_000);
afterAll(() => world.close());

const good = <T>({ status, body }: Answer<T>): T => {
  expect(status, JSON.stringify(body)).toBe(200);
  return body;
};
const make = async (kind: string, name: string, body: object) => good(await world.call('POST', '/builder/designs', { kind, name, label: name, body }));
const report = (folder: string | null) => ({ name: 'R', reportType: 'LeadList', format: 'Summary', columns: [{ field: 'Company' }], groupingsDown: [{ field: 'Status', sortOrder: 'Asc' }], scope: 'organization', ...(folder && { folder }) });
const board = (name: string) => ({
  title: 'Board', dashboardType: 'LoggedInUser', gridColumns: 12,
  dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { name: 'one', title: 'One', componentType: 'Metric', report: name, chartSummary: { aggregate: 'RowCount' } } }],
});

it('lists every folder, also an empty one, and what is in it', async () => {
  await make('reportFolder', 'Plans', { label: 'Plans' });
  await make('reportFolder', 'Empty', { label: 'Empty' });
  await make('report', 'In_Plans', report('Plans'));
  await make('dashboard', 'On_Plans', board('In_Plans'));
  const folders = good(await world.call<readonly FolderView[]>('GET', '/report-folders/report'));
  expect(folders.map((f) => f.name).sort()).toEqual(['Empty', 'Plans', 'Sales_Reports']);
  expect(folders.find((f) => f.name === 'Plans')).toMatchObject({ label: 'Plans', level: 'manage' });
  const reports = good(await world.call<readonly DesignListItem[]>('GET', '/reports'));
  expect(reports.find((r) => r.name === 'In_Plans')).toMatchObject({ folder: 'Plans', level: 'manage' });
  const { components } = good(await world.call<DashboardResult>('GET', '/dashboards/On_Plans'));
  expect(components['one']).toMatchObject({ chart: { total: { value: 11 } } });
});

it('makes a report on notes, which all belong to the one person', async () => {
  good(await world.call('POST', '/records/Note', { values: { Title: 'Quiet words', Body: '<p>Made up</p>' } }));
  await make('report', 'On_Notes', { name: 'Notes', reportType: 'Note', format: 'Tabular', columns: [{ field: 'Title' }], scope: 'organization' });
  expect(JSON.stringify(good(await world.call('GET', '/reports/On_Notes')).rows)).toContain('Quiet words');
});
