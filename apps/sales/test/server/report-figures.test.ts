// The four reports and the dashboard of the program over records whose figures are worked out by hand here.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import type { DashboardResult, ReportResult } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld();
  const { status } = await world.call('DELETE', '/sample-data');
  expect(status).toBe(200);
}, 180_000);
afterAll(() => world.close());

/** Each group with whatever the report adds up and, last, its number of records. */
const groupsOf = ({ groupsDown, totals }: ReportResult): Record<string, readonly string[]> =>
  Object.fromEntries([...groupsDown.map((g) => [g.label, totals[`${g.key}!T`]!.map((v) => v.label)] as const), ['Total', totals['T!T']!.map((v) => v.label)]]);
const report = async (name: string) => {
  const { status, body } = await world.call('GET', `/reports/${name}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return groupsOf(body);
};

interface Shown { readonly categories: Record<string, number | null>; readonly total: string }
/** The widgets by title, as numbers. */
async function dashboard(): Promise<Record<string, Shown>> {
  const { status, body } = await world.call<DashboardResult>('POST', '/dashboards/Sales_Overview/refresh', {});
  expect(status, JSON.stringify(body)).toBe(200);
  const widgets = (body.dashboard.body as { dashboardGridComponents: { dashboardComponent: { title: string } }[] }).dashboardGridComponents.map((g) => g.dashboardComponent.title);
  const results = Object.values(body.components) as ReportResult[];
  expect(results).toHaveLength(widgets.length);
  return Object.fromEntries(results.map((r, i) => {
    const chart = r.chart!;
    return [widgets[i]!, { categories: Object.fromEntries(chart.categories.map((c, n) => [c.label, chart.series[0]?.values[n] ?? null])), total: chart.total.label }];
  }));
}

it('shows 0 and no groups while there is nothing', async () => {
  for (const name of ['Open_Leads_by_Status', 'Pipeline_by_Stage', 'Closed_Won_This_Quarter', 'Tasks_Due']) {
    const groups = await report(name);
    expect(Object.keys(groups), name).toEqual(['Total']);
    expect(groups['Total']!.at(-1), name).toBe('0');
  }
  const shown = await dashboard();
  expect(shown['Open leads']!.total).toBe('0');
  expect(shown['Tasks due']!.total).toBe('0');
  expect(shown['Pipeline by stage']!.categories).toEqual({});
});

describe('with records', () => {
  beforeAll(async () => {
    const { platform, systemContext } = world.core;
    const make = async (object: string, rows: readonly RecordValues[]): Promise<void> => {
      await platform.records.saveMany(systemContext('migration'), object, rows.map((values) => ({ values: { OwnerId: world.me, ...values } })), { allOrNone: true });
    };
    const lead = (n: number, Status: string): RecordValues => ({ LastName: `Made Up ${n}`, Company: `Made-up Company ${n}`, Status });
    await make('Lead', [lead(1, 'New'), lead(2, 'New'), lead(3, 'Contacted'), lead(4, 'Qualified'), lead(5, 'New')]);
    const deal = (Name: string, StageName: string, Amount: number | null, CloseDate = '2026-12-30'): RecordValues => ({ Name, StageName, Amount, CloseDate });
    await make('Opportunity', [
      deal('A', 'Prospecting', 100), deal('B', 'Prospecting', 250), deal('C', 'Proposal', 1000, '2027-06-01'), deal('D', 'Proposal', null),
      // The first and the last day of the quarter count, the days beside them do not.
      deal('E', 'Closed Won', 5000, '2026-10-01'), deal('F', 'Closed Won', 700, '2026-12-31'), deal('G', 'Closed Won', 9, '2026-09-30'), deal('H', 'Closed Won', 9, '2027-01-01'),
      deal('I', 'Closed Lost', 90_000),
    ]);
    const task = (Subject: string, ActivityDate: string | null, Status = 'Not Started'): RecordValues => ({ Subject, ActivityDate, Status, Priority: 'Normal' });
    await make('Task', [task('Late', '2026-12-01'), task('Today', '2026-12-21'), task('Tomorrow', '2026-12-22'), task('Some day', null), task('Done', '2026-12-01', 'Completed')]);
  });

  it('counts the open leads by status', async () => {
    expect(await report('Open_Leads_by_Status')).toEqual({ New: ['3'], Contacted: ['1'], Qualified: ['1'], Total: ['5'] });
  });

  it('adds up the open opportunities by stage', async () => {
    expect(await report('Pipeline_by_Stage')).toEqual({ Prospecting: ['$350.00', '2'], Proposal: ['$1,000.00', '2'], Total: ['$1,350.00', '4'] });
  });

  it('adds up what was won in this quarter, and only that', async () => {
    expect(await report('Closed_Won_This_Quarter')).toEqual({ 'October 2026': ['$5,000.00', '1'], 'December 2026': ['$700.00', '1'], Total: ['$5,700.00', '2'] });
  });

  it('counts the open tasks that are due today or were due before', async () => {
    expect((await report('Tasks_Due'))['Total']).toEqual(['2']);
  });

  it('puts the same figures on the dashboard', async () => {
    const shown = await dashboard();
    expect(shown['Pipeline by stage']!.categories).toEqual({ Prospecting: 350, Proposal: 1000 });
    expect(shown['Open leads by status']!.categories).toEqual({ New: 3, Contacted: 1, Qualified: 1 });
    expect([shown['Open leads']!.total, shown['Tasks due']!.total]).toEqual(['5', '2']);
    expect([shown['Open pipeline']!.total, shown['Closed won this quarter']!.total]).toEqual(['$1.4K', '$5.7K']);
  });
});
