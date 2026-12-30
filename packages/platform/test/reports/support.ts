import type { JsonObject, RecordValues, RunContext } from '../../src/contracts.js';
import { migrate } from '../../src/db/index.js';
import type { SeedDesign } from '../../src/design-store/index.js';
import { createReportEngine, reportMigrations, type ReportEngine, type ReportEngineOptions } from '../../src/reports/index.js';
import { MEMBER, CRM, field, lead, OWNER, picklist, testPlatform, type TestPlatform } from '../support/platform.js';

const FIELDS: readonly SeedDesign[] = [
  field('Lead.Visit_Due__c', 'Visit Due', { type: 'Checkbox', formula: 'AND(NOT(ISBLANK(Visit_At__c)), Visit_At__c <= NOW())', formulaTreatBlanksAs: 'BlankAsBlank' }),
  field('Lead.Secret_Note__c', 'Secret Note', { type: 'Text', length: 40, access: { member: 'hidden' } }),
  field('Task.Type', 'Type', { type: 'Picklist', valueSet: picklist(['Call', 'Email']) }),
  field('Task.Call_Result__c', 'Call Result', { type: 'Picklist', valueSet: picklist(['No answer', 'Spoken to', 'Visit agreed']) }),
  field('Task.Result_Required__c', 'Result Required', { type: 'Checkbox', defaultValue: 'false' }),
  field('Task.Spoken_Pct__c', 'Spoken Rate', { type: 'Percent', precision: 18, scale: 0, formula: 'IF(ISPICKVAL(Call_Result__c, "No answer"), 0, 1)', formulaTreatBlanksAs: 'BlankAsZero' }),
];

const reportType = (name: string, label: string, baseObject: string, more: JsonObject = {}): SeedDesign => ({ kind: 'reportType', name, label, body: { label, category: 'Leads', baseObject, deployed: true, ...more } });
const report = (name: string, label: string, type: string, group: string, columns: JsonObject['columns'], more: JsonObject): SeedDesign => ({
  kind: 'report', name, label, body: { name: label, folder: 'Sales_Reports', format: 'Summary', reportType: type, groupingsDown: [{ field: group, sortOrder: 'Asc' }], columns, showDetails: true, showGrandTotal: true, showSubTotals: true, ...more } as JsonObject,
});
const SINCE_LAUNCH: JsonObject = { dateColumn: 'CreatedDate', interval: 'INTERVAL_CUSTOM', startDate: '2026-11-18' };
const only = (...items: readonly (readonly [string, string, string])[]): JsonObject => ({ criteriaItems: items.map(([column, operator, value]) => ({ column, operator, value })) });
const component = (at: readonly [number, number, number, number], more: JsonObject): JsonObject => ({ columnIndex: at[0], rowIndex: at[1], colSpan: at[2], rowSpan: at[3], dashboardComponent: { displayUnits: 'Auto', ...more } });

/** The four reports and the dashboard of the Sales, in the shape of its seed. */
export const SALES: readonly SeedDesign[] = [
  reportType('LeadList', 'Leads', 'Lead'), reportType('LeadActivity', 'Leads with Activities', 'Task', { joins: [{ relationship: 'Who', object: 'Lead', required: true }] }), reportType('Opportunity', 'Opportunities', 'Opportunity'),
  report('Leads_by_status', 'Leads by status', 'LeadList', 'Status', [{ field: 'Company' }, { field: 'Attempts__c' }], { timeFrameFilter: SINCE_LAUNCH, scope: 'user' }),
  report('Todays_calls', "Today's calls", 'LeadActivity', 'Call_Result__c', [{ field: 'LastModifiedDate' }, { field: 'Who.Company' }, { field: 'Spoken_Pct__c', aggregateTypes: ['Average'] }, { field: 'Subject' }], {
    filter: only(['Type', 'equals', 'Call'], ['Result_Required__c', 'equals', 'False'], ['Call_Result__c', 'notEqual', '']), timeFrameFilter: { dateColumn: 'LastModifiedDate', interval: 'INTERVAL_TODAY' }, scope: 'organization',
  }),
  report('Visits_due', 'Visits due', 'LeadList', 'Status', [{ field: 'Company' }, { field: 'Visit_At__c' }], { filter: only(['Visit_Due__c', 'equals', 'True'], ['Status', 'notEqual', 'STOP']), timeFrameFilter: SINCE_LAUNCH, scope: 'user' }),
  report('Won', 'Won', 'LeadList', 'Status', [{ field: 'Company' }, { field: 'Deal_Size__c' }], { filter: only(['Status', 'equals', 'Won']), timeFrameFilter: SINCE_LAUNCH, scope: 'user' }),
  {
    kind: 'dashboard', name: 'Today', label: 'Today', body: {
      title: 'Today', dashboardType: 'LoggedInUser', gridColumns: 12, dashboardGridComponents: [
        component([0, 0, 6, 8], { title: 'Results of today', componentType: 'Donut', report: 'Todays_calls', chartSummary: { aggregate: 'RowCount' }, groupingColumn: 'Call_Result__c' }),
        component([6, 0, 3, 4], { title: 'Spoken to today', componentType: 'Metric', report: 'Todays_calls', chartSummary: { aggregate: 'Average', column: 'Spoken_Pct__c' } }),
        component([9, 0, 3, 4], { title: 'Visits due', componentType: 'Metric', report: 'Visits_due', chartSummary: { aggregate: 'RowCount' } }),
        component([6, 4, 6, 8], { title: 'Leads by status', componentType: 'Bar', report: 'Leads_by_status', chartSummary: { aggregate: 'RowCount' }, groupingColumn: 'Status' }),
      ],
    },
  },
];

export interface ReportPlatform extends TestPlatform {
  readonly engine: ReportEngine;
  readonly leads: { readonly [company: string]: string };
  /** Runs a body over leads, unless it names another report type. */
  report(body: JsonObject, ctx?: RunContext): ReturnType<ReportEngine['run']>;
}

const CREATED = '2026-12-01T18:00:00.000Z';

export async function reportPlatform(options: ReportEngineOptions = {}, more: readonly SeedDesign[] = []): Promise<ReportPlatform> {
  const platform = await testPlatform([...CRM, ...FIELDS, ...SALES, ...more]);
  const { db, records, designs, ctx } = platform;
  await migrate(db, await reportMigrations());
  const add = async (object: string, rows: readonly RecordValues[]): Promise<string[]> => (await records.saveMany(ctx('migration'), object, rows.map((values) => ({ values })), { allowAuditFields: true })).map((r) => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.id;
  });
  const [zone] = await add('Zone__c', [{ Name: 'North', Allowed__c: true, Offset__c: -6 }]);
  const own = { OwnerId: OWNER, CreatedDate: CREATED };
  const rows = [
    lead('Alpha', { ...own, Status: 'New', City: 'Ashton', Fee__c: 1000, Deal_Size__c: 100_000, Attempts__c: 1, Zone__c: zone!, Secret_Note__c: 'Shy', Reasons__c: 'Lower Price;Other' }),
    lead('Beta', { ...own, Status: 'New', City: 'Elton', Fee__c: 2000.5, Deal_Size__c: 500_000, Attempts__c: 2 }),
    lead('Gamma', { ...own, Status: 'Contacted', City: 'Ashton', Attempts__c: 0 }),
    lead('Delta', { ...own, Status: 'Visit planned', Fee__c: 3000, Attempts__c: 5, Visit_At__c: '2026-12-21T15:00:00.000Z' }),
    lead('Epsilon', { ...own, Status: 'Won', City: 'Elton', Fee__c: 500, Deal_Size__c: 2_000_000, Attempts__c: 1 }),
    lead('Zeta', { ...own, OwnerId: MEMBER, Status: 'New', City: 'Ashton', Fee__c: 9000, Attempts__c: 3 }),
    lead('Old', { ...own, CreatedDate: '2026-10-01T18:00:00.000Z', Status: 'New', City: 'Elton', Fee__c: 4000, Attempts__c: 4 }),
  ];
  const ids = await add('Lead', rows);
  const leads = Object.fromEntries(rows.map((r, i) => [r['Company'] as string, ids[i]!]));

  const call = { Type: 'Call', Status: 'Completed', CreatedDate: '2026-12-21T16:00:00.000Z', LastModifiedDate: '2026-12-21T16:00:00.000Z' };
  await add('Task', [
    { ...call, Subject: 'Call 1', WhoId: leads['Alpha']!, Call_Result__c: 'Spoken to' }, { ...call, Subject: 'Call 2', WhoId: leads['Alpha']!, Call_Result__c: 'No answer' },
    { ...call, Subject: 'Call 3', WhoId: leads['Beta']!, Call_Result__c: 'No answer' }, { ...call, Subject: 'Call 4', WhoId: leads['Gamma']!, Call_Result__c: 'Visit agreed' },
    { ...call, Subject: 'Not finished', WhoId: leads['Beta']!, Call_Result__c: 'Spoken to', Result_Required__c: true }, { ...call, Subject: 'Nobody', Call_Result__c: 'Spoken to' },
    { ...call, Subject: 'Yesterday', WhoId: leads['Beta']!, Call_Result__c: 'Spoken to', LastModifiedDate: '2026-12-20T16:00:00.000Z' }, { ...call, Subject: 'A mail', Type: 'Email', WhoId: leads['Beta']! },
  ]);
  const [account] = await add('Account', [{ Name: 'Example Works' }]);
  await add('Opportunity', [
    { Name: 'First', AccountId: account!, StageName: 'Closed Won', Amount: 100, CloseDate: '2026-11-03' }, { Name: 'Second', AccountId: account!, StageName: 'Contacted', Amount: 250, CloseDate: '2026-12-15' },
    { Name: 'Third', AccountId: account!, StageName: 'Closed Won', Amount: 50, CloseDate: '2026-12-20' },
  ]);

  const engine = createReportEngine({ designCheckMs: 0, encryptionKey: Buffer.alloc(32, 7), ...options });
  engine.connect({ designs });
  return { ...platform, engine, leads, report: (body, at = ctx()) => engine.run(at, { body: { reportType: 'LeadList', ...body } }) };
}

export type Result = Awaited<ReturnType<ReportEngine['run']>>;

/** `[label, …numbers]` of every row group, parents first; the grand total comes last as `T`. */
export function groupLines(result: Result): (string | number | null)[][] {
  const lines: (string | number | null)[][] = [];
  const walk = (groups: Result['groupsDown']): void => {
    for (const g of groups) {
      lines.push([g.label, ...result.totals[`${g.key}!T`]!.map((t) => t.value)]);
      walk(g.groups);
    }
  };
  walk(result.groupsDown);
  return [...lines, ['T', ...result.totals['T!T']!.map((t) => t.value)]];
}

export const firstCells = (result: Result): string[] => result.rows.map((r) => r.cells[0]!.label);
