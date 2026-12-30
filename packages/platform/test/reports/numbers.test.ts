import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReportResult } from '../../src/api.js';
import type { JsonObject } from '../../src/contracts.js';
import { groupLines, reportPlatform, type ReportPlatform } from './support.js';

let t: ReportPlatform;
beforeAll(async () => {
  t = await reportPlatform({}, [
    { kind: 'report', name: 'By_status', label: 'By status', body: { name: 'By status', reportType: 'LeadList', scope: 'organization', format: 'Summary', rowLimit: 2, columns: [{ field: 'Company' }], groupingsDown: [{ field: 'Status' }] } },
  ]);
});
afterAll(() => t.db.close());

const widget = async (component: JsonObject) => {
  const body = { title: 'One', dashboardType: 'LoggedInUser', gridColumns: 12, dashboardGridComponents: [{ columnIndex: 0, rowIndex: 0, colSpan: 6, rowSpan: 4, dashboardComponent: { name: 'one', title: 'One', report: 'By_status', ...component } }] };
  const { chart } = (await t.engine.previewDashboard(t.ctx(), body)).components['one'] as ReportResult;
  return chart!;
};
const table = (columns: JsonObject[], sortColumn?: string): JsonObject => ({ componentType: 'FlexTable', flexComponentProperties: { flexTableColumn: columns, ...(sortColumn && { flexTableSortInfo: { sortColumn, sortOrder: 'Desc' } }) } });

describe('numbers of a record with several related records', () => {
  it('counts them once in every group and in the total', async () => {
    // Alpha (1000) has 2 tasks, Beta (2000.5) has 4, Gamma (no fee) has 1.
    const result = await t.report({ reportType: 'Lead$Task.WhoId', scope: 'organization', groupingsDown: [{ field: 'Status' }], columns: [{ field: 'Company' }, { field: 'Fee__c', aggregateTypes: ['Sum', 'Average', 'Median', 'Maximum'] }] });
    expect(groupLines(result)).toEqual([['New', 3000.5, 1500.25, 1500.25, 2000.5, 6], ['Contacted', null, null, null, null, 1], ['T', 3000.5, 1500.25, 1500.25, 2000.5, 7]]);
  });

  it('counts a record once in each group of its related records', async () => {
    const result = await t.report({ reportType: 'Lead$Task.WhoId', scope: 'organization', groupingsDown: [{ field: 'Task$Call_Result__c' }], columns: [{ field: 'Fee__c', aggregateTypes: ['Sum'] }] });
    expect(groupLines(result)).toEqual([['-', 2000.5, 1], ['No answer', 3000.5, 2], ['Spoken to', 3000.5, 3], ['Visit agreed', null, 1], ['T', 3000.5, 7]]);
  });
});

it('shows the average of whole percents with its decimals', async () => {
  const result = await t.report({ reportType: 'Task', scope: 'organization', filter: { criteriaItems: [{ column: 'Subject', operator: 'equals', value: 'Call 1, Call 2, Call 3' }] }, columns: [{ field: 'Spoken_Pct__c', aggregateTypes: ['Average'] }] });
  const { value, label } = result.totals['T!T']![0]!;
  expect(label).toBe(`${Math.round(value! * 100) / 100}%`);
});

it('tells an export which totals are something else than their column', async () => {
  const { rows } = await t.engine.export(t.ctx(), { body: { name: 'X', reportType: 'LeadList', scope: 'organization', columns: [{ field: 'Fee__c', aggregateTypes: ['Unique'] }], groupingsDown: [{ field: 'Status' }] } }, 'formatted');
  let last;
  for await (const row of rows) last = row;
  expect(last).toMatchObject({ cells: ['Total (Unique)', 6, 7], as: { 1: { type: 'double', scale: 0 } } });
});

describe('widgets', () => {
  it('puts the groups beyond the most shown into Others', async () => {
    const { categories, series, hiddenCategories } = await widget({ componentType: 'Donut', chartSummary: { aggregate: 'RowCount' }, groupingColumn: 'Status', maxValuesDisplayed: 1, expandOthers: false });
    expect([categories.map((c) => c.label), series[0]!.values, hiddenCategories]).toEqual([['New', 'Others'], [4, 3], 0]);
  });

  it('sorts a table by its group', async () => {
    const { table: drawn } = await widget(table([{ reportColumn: 'Status' }, { reportColumn: 'RowCount' }], 'Status'));
    expect(drawn!.rows.map((r) => r.cells[0]!.label)).toEqual(['Won', 'Visit planned', 'Contacted', 'New']);
  });

  it('shows the records of a grouped report whatever its unused row limit', async () => {
    expect((await widget(table([{ reportColumn: 'Company' }]))).table!.rows).toHaveLength(7);
  });
});

describe('a text with small and capital letters', () => {
  const NEW: JsonObject = { reportType: 'LeadList', scope: 'organization', filter: { criteriaItems: [{ column: 'Company', operator: 'startsWith', value: 'Spelled' }] } };
  beforeAll(async () => {
    const values = ['Big Rapids', 'big rapids', 'big rapids', 'Ulm', ''].map((City, i) => ({ values: { LastName: `P${i}`, Company: `Spelled ${i}`, City, Fee__c: 10 ** i } }));
    expect((await t.records.saveMany(t.ctx(), 'Lead', values)).every((r) => r.ok)).toBe(true);
  });

  it('is one group, as in a filter, and shows the most frequent spelling', async () => {
    const result = await t.report({ ...NEW, sortColumn: 'Company', groupingsDown: [{ field: 'City' }], columns: [{ field: 'Company' }, { field: 'City', aggregateTypes: ['Unique'] }, { field: 'Fee__c', aggregateTypes: ['Sum'] }] });
    expect(groupLines(result)).toEqual([['-', 0, 10_000, 1], ['big rapids', 1, 111, 3], ['Ulm', 1, 1000, 1], ['T', 2, 11_111, 5]]);
    expect(result.groupsDown.map((g) => g.value)).toEqual([null, 'big rapids', 'Ulm']);
    expect(result.rows.map((r) => [r.group, r.cells[1]!.label])).toEqual([['0!T', ''], ['1!T', 'Big Rapids'], ['1!T', 'big rapids'], ['1!T', 'big rapids'], ['2!T', 'Ulm']]);
  });

  it('is one group in a matrix and in the blocks of a joined report', async () => {
    const matrix = await t.report({ ...NEW, groupingsDown: [{ field: 'Status' }], groupingsAcross: [{ field: 'City' }], columns: [{ field: 'Company' }] });
    expect(matrix.groupsAcross.map((g) => g.label)).toEqual(['-', 'big rapids', 'Ulm']);
    const block = (name: string, company: string) => ({ name, developerName: name, reportType: 'LeadList', scope: 'organization', columns: [{ field: 'Company' }], filter: { criteriaItems: [{ column: 'Company', operator: 'equals', value: company }] } });
    const joined = await t.report({ format: 'MultiBlock', groupingsDown: [{ field: 'City' }], block: [block('B1', 'Spelled 0'), block('B2', 'Spelled 1')] });
    expect(joined.groupsDown.map((g) => g.label)).toEqual(['Big Rapids']);
  });
});
