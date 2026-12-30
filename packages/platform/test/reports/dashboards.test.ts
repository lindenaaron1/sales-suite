import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DashboardResult, ReportResult } from '../../src/api.js';
import type { JsonObject } from '../../src/contracts.js';
import type { SeedDesign } from '../../src/design-store/index.js';
import type { ReportChart } from '../../src/reports/index.js';
import { MEMBER, OWNER, person } from '../support/platform.js';
import { reportPlatform, type ReportPlatform } from './support.js';

const place = (columnIndex: number, dashboardComponent: JsonObject): JsonObject => ({ columnIndex, rowIndex: 0, colSpan: 3, rowSpan: 4, dashboardComponent });
const report = (name: string, body: JsonObject): SeedDesign => ({ kind: 'report', name, label: name, body: { name, reportType: 'LeadList', columns: [{ field: 'Company' }, { field: 'Fee__c', aggregateTypes: ['Sum'] }], ...body } });
const COUNT = { aggregate: 'RowCount' };

const MORE: readonly SeedDesign[] = [
  report('All_leads', { groupingsDown: [{ field: 'Status' }], scope: 'organization', chart: { chartType: 'HorizontalBar', groupingColumn: 'Status', chartSummaries: [{ aggregate: 'Sum', column: 'Fee__c' }], title: 'Fees' } }),
  report('Lead_rows', { scope: 'organization', sortColumn: 'Fee__c', sortOrder: 'Desc' }),
  report('Mine', { scope: 'user' }),
  report('Gone_wrong', { groupingsDown: [{ field: 'No_Such__c' }] }),
  {
    kind: 'dashboard', name: 'Mixed', label: 'Mixed', body: {
      title: 'Mixed', dashboardType: 'LoggedInUser', gridColumns: 24,
      dashboardFilters: [{ name: 'City', dashboardFilterOptions: [{ operator: 'equals', values: ['Ashton'] }, { operator: 'notEqual', values: ['Ashton'] }] }],
      dashboardGridComponents: [
        place(0, { name: 'fees', title: 'Fees', componentType: 'Metric', report: 'All_leads', chartSummary: { aggregate: 'Sum', column: 'Fee__c' }, displayUnits: 'Thousands', decimalPrecision: 1, indicatorBreakpoint1: 5000, indicatorBreakpoint2: 10_000, indicatorLowColor: '#C25454', indicatorMiddleColor: '#C2C254', indicatorHighColor: '#54C254', dashboardFilterColumns: [{ column: 'City' }] }),
        place(3, { name: 'gauge', title: 'Gauge', componentType: 'Gauge', report: 'All_leads', chartSummary: COUNT, gaugeMin: 0, gaugeMax: 20 }),
        place(6, { name: 'stacked', title: 'Stacked', componentType: 'ColumnStacked', report: 'All_leads', chartSummary: COUNT, groupingColumn: ['Status', 'City'] }),
        place(9, { name: 'top', title: 'Top', componentType: 'Bar', report: 'All_leads', chartSummary: COUNT, groupingColumn: 'Status', sortBy: 'RowValueDescending', maxValuesDisplayed: 2 }),
        place(12, { name: 'rows', title: 'Rows', componentType: 'FlexTable', report: 'Lead_rows', maxValuesDisplayed: 2 }),
        place(15, { name: 'groups', title: 'Groups', componentType: 'FlexTable', report: 'All_leads' }),
        place(18, { name: 'own', title: 'Own chart', componentType: 'Bar', useReportChart: true, report: 'All_leads' }),
        place(21, { name: 'broken', title: 'Broken', componentType: 'Bar', report: 'Gone_wrong', chartSummary: COUNT }),
        place(0, { name: 'words', componentType: 'Text', text: 'Hello' }),
      ],
    },
  },
  { kind: 'dashboard', name: 'As_Owner', label: 'As owner', body: { title: 'As owner', dashboardType: 'SpecifiedUser', runningUser: 'olive@example.com', gridColumns: 12, dashboardGridComponents: [place(0, { name: 'mine', componentType: 'Metric', report: 'Mine', chartSummary: COUNT })] } },
  { kind: 'dashboard', name: 'Choose', label: 'Choose', body: { title: 'Choose', dashboardType: 'MyTeamUser', gridColumns: 12, dashboardGridComponents: [place(0, { name: 'mine', componentType: 'Metric', report: 'Mine', chartSummary: COUNT })] } },
];

let t: ReportPlatform;
beforeAll(async () => {
  t = await reportPlatform({
    userFor: async (who) => (who === 'olive@example.com' || who === OWNER ? person(OWNER, 'owner', { FirstName: 'Olive', LastName: 'Owner' }) : null), mayViewAs: (viewer) => viewer.role === 'owner' || viewer.role === 'lead',
  }, MORE);
});
afterAll(async () => { await t.db.close(); });

const shown = (result: DashboardResult, id: string): ReportResult => {
  const found = result.components[id];
  if (!found || 'error' in found) throw new Error(`${id}: ${found?.error ?? 'nothing'}`);
  return found;
};
const chart = (result: DashboardResult, id: string): ReportChart => shown(result, id).chart!;

describe('the Sales dashboard', () => {
  it('draws every widget from its report', async () => {
    const result = await t.engine.dashboard(t.ctx(), 'Today');
    expect(chart(result, '0')).toMatchObject({ kind: 'donut', categories: [{ label: 'No answer' }, { label: 'Spoken to' }, { label: 'Visit agreed' }], series: [{ label: 'Record Count', values: [2, 1, 1] }], total: { value: 4 } });
    expect(chart(result, '1')).toMatchObject({ kind: 'metric', valueLabel: 'Average Spoken Rate', total: { value: 50, label: '50%' } });
    expect(chart(result, '2').total).toEqual({ value: 1, label: '1' });
    expect(chart(result, '3').categories.map((c) => c.label)).toEqual(['New', 'Contacted', 'Visit planned', 'Won']);
    expect(result).toMatchObject({ asOf: t.clock.now.toISOString(), runningUser: { id: OWNER } });
  });

  it('keeps the numbers until someone refreshes', async () => {
    const before = await t.engine.dashboard(t.ctx(), 'Today');
    await t.records.create(t.ctx(), 'Lead', { LastName: 'New', Company: 'Newcomer' });
    t.clock.now = new Date(t.clock.now.getTime() + 60_000);
    const later = await t.engine.dashboard(t.ctx(), 'Today');
    expect([later.asOf, chart(later, '3').total.value]).toEqual([before.asOf, 5]);
    const fresh = await t.engine.refreshDashboard(t.ctx(), 'Today');
    expect([fresh.asOf, chart(fresh, '3').total.value]).toEqual([t.clock.now.toISOString(), 6]);
    expect((await t.engine.dashboard(t.ctx(), 'Today')).asOf).toBe(fresh.asOf);
  });
});

describe('widgets', () => {
  it('writes numbers in display units, with ranges, and filters by the dashboard filter', async () => {
    const all = await t.engine.dashboard(t.ctx(), 'Mixed');
    expect(chart(all, 'fees')).toMatchObject({ total: { value: 19_500.5, label: '$19.5K' }, ranges: [{ to: 5000, color: '#C25454' }, { to: 10_000, color: '#C2C254' }, { to: null, color: '#54C254' }] });
    const ashton = await t.engine.dashboard(t.ctx(), 'Mixed', { filters: [0] });
    expect(ashton.filters).toEqual([0]);
    expect(chart(ashton, 'fees').total.value).toBe(10_000);
    expect(chart(ashton, 'gauge')).toMatchObject({ kind: 'gauge', range: { min: 0, max: 20 }, total: { value: chart(all, 'gauge').total.value } });
    await expect(t.engine.dashboard(t.ctx(), 'Mixed', { filters: [7] })).rejects.toThrow('no such choice');
  });

  it('stacks, sorts and cuts groups', async () => {
    const all = await t.engine.dashboard(t.ctx(), 'Mixed');
    const stacked = chart(all, 'stacked');
    expect(stacked).toMatchObject({ kind: 'column', stacked: 'stacked', categoryLabel: 'Lead Status', seriesLabel: 'City' });
    expect(stacked.series.map((s) => s.label)).toEqual(['-', 'Ashton', 'Elton']);
    expect(stacked.series[1]!.values).toEqual([2, 1, null, null]);
    expect(chart(all, 'top')).toMatchObject({ hiddenCategories: 2, categories: [{ label: 'New' }, {}] });
    expect(chart(all, 'own')).toMatchObject({ kind: 'bar', title: 'Own chart', valueLabel: 'Sum of Fee' });
  });

  it('shows records or groups in a table', async () => {
    const all = await t.engine.dashboard(t.ctx(), 'Mixed');
    expect(chart(all, 'rows').table!.rows.map((r) => r.cells.map((c) => c.label))).toEqual([['Zeta', '$9,000.00'], ['Old', '$4,000.00']]);
    expect(chart(all, 'rows').table!.rows[0]!.recordId).toBe(t.leads['Zeta']);
    expect(chart(all, 'groups').table!.columns.map((c) => c.label)).toEqual(['Lead Status', 'Sum of Fee', 'Record Count']);
  });

  it('says what is wrong in the place of a broken widget, and skips text', async () => {
    const all = await t.engine.dashboard(t.ctx(), 'Mixed');
    expect(all.components['broken']).toEqual({ error: 'There is no column "No_Such__c" in the report type "Leads".' });
    expect(all.components).not.toHaveProperty('words');
  });
});

describe('viewing as', () => {
  const caller = () => t.ctx('page', person(MEMBER, 'member'));

  it('uses the chosen person whoever looks', async () => {
    const result = await t.engine.dashboard(caller(), 'As_Owner');
    expect(result.runningUser).toEqual({ id: OWNER, name: 'Olive Owner' });
    expect(chart(result, 'mine').total.value).toBeGreaterThan(5);
  });

  it('lets a viewer choose only where the dashboard and the server allow it', async () => {
    expect(chart(await t.engine.dashboard(caller(), 'Choose'), 'mine').total.value).toBe(1);
    await expect(t.engine.dashboard(caller(), 'Choose', { viewAs: OWNER })).rejects.toThrow("can't view");
    const lead = t.ctx('page', person(MEMBER, 'lead'));
    expect((await t.engine.dashboard(lead, 'Choose', { viewAs: OWNER })).runningUser!.id).toBe(OWNER);
    await expect(t.engine.dashboard(lead, 'Today', { viewAs: OWNER })).rejects.toThrow("can't view");
  });
});

describe('a dashboard being edited', () => {
  const mine = (more: JsonObject = {}): JsonObject => ({ title: 'Draft', dashboardType: 'SpecifiedUser', runningUser: 'olive@example.com', gridColumns: 12, dashboardGridComponents: [place(0, { name: 'mine', componentType: 'Metric', report: 'Mine', chartSummary: COUNT, dashboardFilterColumns: [{ column: 'City' }] })], ...more });
  const stored = async (): Promise<unknown> => (await t.db.query('SELECT key, as_of FROM crm_dashboard_results ORDER BY key')).rows;

  it('shows its numbers as the chosen person and stores nothing', async () => {
    const before = await stored();
    const body = mine({ dashboardFilters: [{ name: 'City', dashboardFilterOptions: [{ operator: 'equals', values: ['Ashton'] }] }] });
    const result = await t.engine.previewDashboard(t.ctx('page', person(MEMBER, 'lead')), body, { filters: [0] });
    expect(result).toMatchObject({ dashboard: { kind: 'dashboard', label: 'Draft', version: 0 }, runningUser: { id: OWNER }, filters: [0], asOf: t.clock.now.toISOString() });
    expect(chart(result, 'mine').total.value).toBe(2);
    expect(await stored()).toEqual(before);
  });

  it('shows the numbers of whoever edits when they may not look through the eyes of the chosen person', async () => {
    expect((await t.engine.previewDashboard(t.ctx('page', person(MEMBER, 'member')), mine())).runningUser!.id).toBe(MEMBER);
  });

  it('refuses a body that is not right, and says what is wrong', async () => {
    await expect(t.engine.previewDashboard(t.ctx(), mine({ dashboardGridComponents: [place(0, { title: 'Lost', componentType: 'Bar', report: 'Missing' })] }))).rejects.toMatchObject({
      code: 'INVALID', message: 'Lost: There is no report named "Missing". It may have been deleted.', problems: [{ at: 'dashboardGridComponents[0]' }],
    });
    await expect(t.engine.previewDashboard(t.ctx('page', person(MEMBER, 'member')), mine({ dashboardType: 'LoggedInUser' }), { viewAs: OWNER })).rejects.toThrow("can't view");
  });
});

describe('charts of reports', () => {
  const draw = async (more: JsonObject, body: JsonObject = {}): Promise<ReportChart> => (await t.report({ columns: [{ field: 'Fee__c', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Status' }, { field: 'City' }], showDetails: false, chart: { chartType: 'VerticalColumn', ...more }, ...body })).chart!;

  it('uses the first group of the report unless it names others', async () => {
    expect((await draw({ chartSummaries: [{ aggregate: 'Sum', column: 'Fee__c' }] })).series[0]!.values).toEqual([16_000.5, null, 3000, 500]);
    const second = await draw({ groupingColumn: 'City', chartSummaries: [{ aggregate: 'Sum', column: 'Fee__c' }] });
    expect(second.categories.map((c) => c.label)).toContain('Ashton');
  });

  it('adds up a cumulative line, and gives a scatter its points', async () => {
    const line = await draw({ chartType: 'LineCumulative', chartSummaries: [{ aggregate: 'Sum', column: 'Fee__c' }] });
    expect(line.series[0]!.values).toEqual([16_000.5, 16_000.5, 19_000.5, 19_500.5]);
    const scatter = await draw({ chartType: 'Scatter', groupingColumn: 'Status', chartSummaries: [{ axisBinding: 'x', aggregate: 'RowCount' }, { axisBinding: 'y', aggregate: 'Sum', column: 'Fee__c' }] });
    expect(scatter).toMatchObject({ xLabel: 'Record Count', valueLabel: 'Sum of Fee' });
    expect(scatter.points!.find((p) => p.label === 'Won')).toEqual({ label: 'Won', group: null, x: 1, y: 500 });
  });
});
