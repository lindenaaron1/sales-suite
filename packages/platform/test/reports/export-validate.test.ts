import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FieldValue, JsonObject } from '../../src/contracts.js';
import { inTransaction } from '../../src/db/index.js';
import { ReportError, type ReportExportLayout } from '../../src/reports/index.js';
import { Guard } from '../../src/reports/guard.js';
import { reportPlatform, type ReportPlatform } from './support.js';

let t: ReportPlatform;
beforeAll(async () => { t = await reportPlatform({ limits: { rows: 3, groups: 8, exportRows: 8 } }); });
afterAll(async () => { await t.db.close(); });

const FEES: JsonObject = { reportType: 'LeadList', name: 'Fees', columns: [{ field: 'Company' }, { field: 'Fee__c', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Status' }], sortColumn: 'Company' };

async function table(body: JsonObject, layout: ReportExportLayout) {
  const { name, columns, rows } = await t.engine.export(t.ctx(), { body }, layout);
  const lines: { cells: readonly FieldValue[]; bold?: boolean }[] = [];
  for await (const row of rows) lines.push(row);
  return { name, columns, lines };
}

describe('exports', () => {
  it('writes the formatted report with its groups and totals', async () => {
    const { name, columns, lines } = await table(FEES, 'formatted');
    expect(name).toBe('Fees');
    expect(columns).toEqual([{ label: 'Lead Status', type: 'string' }, { label: 'Company', type: 'string' }, { label: 'Fee', type: 'currency', scale: 2 }, { label: 'Record Count', type: 'int', scale: 0 }]);
    expect(lines.slice(0, 7)).toEqual([
      { cells: ['New', 'Alpha', 1000, null] }, { cells: [null, 'Beta', 2000.5, null] }, { cells: [null, 'Old', 4000, null] }, { cells: [null, 'Zeta', 9000, null] }, { cells: ['Subtotal for New (Sum)', null, 16_000.5, 4], bold: true },
      { cells: ['Contacted', 'Gamma', null, null] }, { cells: ['Subtotal for Contacted (Sum)', null, null, 1], bold: true },
    ]);
    expect(lines.at(-1)).toEqual({ cells: ['Total (Sum)', null, 19_500.5, 7], bold: true });
  });

  it('writes details only: every row whole, with the group as a column', async () => {
    const { columns, lines } = await table({ ...FEES, showDetails: false }, 'details');
    expect(columns.map((c) => c.label)).toEqual(['Lead Status', 'Company', 'Fee']);
    expect(lines).toHaveLength(7);
    expect(lines[1]!.cells).toEqual(['New', 'Beta', 2000.5]);
  });

  it('writes a matrix with a set of columns for each column group', async () => {
    const { columns, lines } = await table({ ...FEES, groupingsDown: [{ field: 'DoNotCall' }], groupingsAcross: [{ field: 'City' }] }, 'formatted');
    expect(columns.map((c) => c.label)).toEqual(['Do Not Call', '-: Sum of Fee', '-: Record Count', 'Ashton: Sum of Fee', 'Ashton: Record Count', 'Elton: Sum of Fee', 'Elton: Record Count', 'Total: Sum of Fee', 'Total: Record Count']);
    expect(lines.at(-1)).toEqual({ cells: ['Total', 3000, 1, 10_000, 3, 6500.5, 3, 19_500.5, 7], bold: true });
  });

  it('writes the blocks of a joined report under each other', async () => {
    const { columns, lines } = await table({
      reportType: 'LeadList', name: 'Both', format: 'MultiBlock', groupingsDown: [{ field: 'Status' }],
      block: [{ name: 'Leads', reportType: 'LeadList', columns: [{ field: 'Company' }] }, { name: 'Fees', reportType: 'LeadList', columns: [{ field: 'Fee__c' }] }],
    }, 'details');
    expect(columns.map((c) => c.label)).toEqual(['Block', 'Lead Status', 'Company', 'Fee']);
    expect(lines).toHaveLength(14);
    expect(lines[7]!.cells.slice(0, 3)).toEqual(['Fees', 'New', null]);
  });
});

describe('limits', () => {
  it('shows the first rows and says there are more', async () => {
    const result = await t.report({ columns: [{ field: 'Company' }], sortColumn: 'Company' });
    expect([result.rows.length, result.moreRows, result.rowCount]).toEqual([3, true, 7]);
  });

  it('refuses too many groups and too many exported rows in plain words', async () => {
    await expect(t.report({ columns: [], groupingsDown: [{ field: 'Company' }, { field: 'City' }] })).rejects.toMatchObject({ code: 'TOO_BIG', message: expect.stringContaining('more than 8 groups') });
    await expect(table({ reportType: 'Leads_and_more', name: 'x', columns: [] }, 'details')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(table({ reportType: 'LeadActivity', name: 'x', columns: [{ field: 'Subject' }] }, 'details')).resolves.toMatchObject({ lines: { length: 7 } });
  });

  it('lets a few run at once, some wait and the rest try later', async () => {
    const guard = new Guard({ statementMs: 1000, atOnce: 1, waiting: 1 });
    let finish!: (value: string) => void;
    const finished = new Promise<string>((resolve) => { finish = resolve; });
    const first = guard.run(t.ctx(), () => finished);
    const second = guard.run(t.ctx(), async () => 'second');
    await expect(guard.run(t.ctx(), async () => 'third')).rejects.toMatchObject({ code: 'BUSY' });
    finish('first');
    expect(await Promise.all([first, second])).toEqual(['first', 'second']);
    expect(await guard.run(t.ctx(), async () => 'fourth')).toBe('fourth');
  });

  it('can change nothing, and turns a stopped statement into a plain message', async () => {
    const guard = new Guard({ statementMs: 1000, atOnce: 1, waiting: 1 });
    await expect(guard.run(t.ctx(), ({ db }) => db.query('CREATE TABLE no_such (a int)'))).rejects.toThrow('read-only');
    await expect(guard.run(t.ctx(), async () => { throw Object.assign(new Error('canceling statement'), { code: '57014' }); })).rejects.toBeInstanceOf(ReportError);
  });

  it('gives the time limit of a transaction back', async () => {
    await inTransaction(t.db, async (db) => {
      const limit = async (): Promise<string> => (await db.query<{ statement_timeout: string }>('SHOW statement_timeout')).rows[0]!.statement_timeout;
      await db.query(`SELECT set_config('statement_timeout', '90s', true)`);
      const before = await limit();
      await t.engine.run({ ...t.ctx(), db }, { name: 'Leads_by_status' });
      expect(await limit()).toBe(before);
    });
  });
});

describe('validation', () => {
  const problems = async (kind: 'report' | 'dashboard', body: JsonObject): Promise<string[]> => (await t.engine.validate(t.ctx(), kind, body)).map((p) => `${p.severity} ${p.at}: ${p.message}`);

  it('finds nothing wrong with the Sales reports and dashboard', async () => {
    for (const [kind, name] of [['report', 'Todays_calls'], ['report', 'Leads_by_status'], ['report', 'Visits_due'], ['dashboard', 'Today']] as const) {
      expect(await problems(kind, (await t.designs.get(t.ctx(), { kind, name }))!.body as unknown as JsonObject)).toEqual([]);
    }
  });

  it('lists everything wrong with a report at once', async () => {
    const found = await problems('report', {
      reportType: 'LeadList', columns: [{ field: 'Nope__c' }, { field: 'Company', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Notes__c' }],
      filter: { booleanFilter: '1 AND 3', criteriaItems: [{ column: 'Fee__c', operator: 'greaterThan', value: 'lots' }] }, rowLimit: 5,
      aggregates: [{ developerName: 'F', masterLabel: 'F', calculatedFormula: 'Fee__c:SUM +', datatype: 'number', isActive: true }],
    });
    for (const at of ['error columns[0]', 'error columns[1].aggregateTypes', 'error groupingsDown[0]', 'error filter.criteriaItems[0]', 'error filter.booleanFilter', 'error aggregates[0]', 'warning rowLimit']) {
      expect(found.filter((p) => p.startsWith(`${at}:`)), at).toHaveLength(1);
    }
  });

  it('names a missing report type, and what a dashboard lacks', async () => {
    expect(await problems('report', { reportType: 'Nothing', columns: [{ field: 'Company' }] })).toEqual(['error reportType: There is no report type named "Nothing".']);
    const found = await problems('dashboard', { title: 'x', gridColumns: 12, dashboardGridComponents: [{ columnIndex: 10, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { title: 'A', componentType: 'Bar', report: 'Missing', chartSummary: { aggregate: 'RowCount' } } }] });
    expect(found).toEqual([
      'error runningUser: Choose the person the dashboard is viewed as.', 'error dashboardGridComponents[0]: "A" does not fit on the dashboard\'s 12 columns.', 'error dashboardGridComponents[0]: A: There is no report named "Missing". It may have been deleted.',
    ]);
  });
});

describe('an object without reports', () => {
  it('is refused under every name: as the base, a joined object, a lookup or a cross filter', async () => {
    const closed = await reportPlatform({ unreported: ['Task', 'Account'] }, [
      { kind: 'reportType', name: 'Other_Name', label: 'Other name', body: { label: 'Other name', baseObject: 'Lead', join: { object: 'Task', field: 'WhoId' } } },
    ]);
    const run = (body: JsonObject) => closed.report({ columns: [], ...body });
    for (const reportType of ['Task', 'LeadActivity', 'Lead$Task.WhoId', 'Other_Name']) await expect(run({ reportType }), reportType).rejects.toThrow('there are no reports about');
    await expect(run({ reportType: 'Opportunity', columns: [{ field: 'Account.Name' }] })).rejects.toThrow('There is no column "Account.Name"');
    await expect(run({ reportType: 'LeadList', crossFilters: [{ operation: 'with', primaryTableColumn: 'Lead$Id', relatedTable: 'Task', relatedTableJoinColumn: 'WhoId' }] })).rejects.toThrow('There are no reports about');
    await expect(run({ reportType: 'LeadList' })).resolves.toBeTruthy();
    await closed.db.close();
  });
});

describe('what the builder offers', () => {
  it('lists report types and the fields of one', async () => {
    expect((await t.engine.reportTypes(t.ctx())).map((r) => r.name)).toEqual([
      'LeadList', 'LeadActivity', 'Opportunity',
      // These come by themselves.
      'Lead$Opportunity.Lead__c', 'Zone__c', 'Zone__c$Lead.Zone__c',
    ]);
    const { sections } = await t.engine.reportTypeFields(t.ctx(), 'LeadActivity');
    expect(sections.map((s) => s.label)).toEqual(expect.arrayContaining(['Task', 'Lead', 'Lead: Zone']));
    expect(sections.find((s) => s.label === 'Lead')!.fields.find((f) => f.name === 'Who.Fee__c')).toMatchObject({ label: 'Fee', type: 'currency', groupable: true, summarizable: true });
  });
});
