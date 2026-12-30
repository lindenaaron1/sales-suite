import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '../../src/contracts.js';
import { MEMBER, person } from '../support/platform.js';
import { firstCells, groupLines, reportPlatform, type ReportPlatform } from './support.js';

let t: ReportPlatform;
beforeAll(async () => { t = await reportPlatform(); });
afterAll(async () => { await t.db.close(); });

const company = [{ field: 'Company' }];
const by = (...fields: string[]): JsonObject[] => fields.map((field) => ({ field }));
const filter = (column: string, operator: string, value: string, more: JsonObject = {}): JsonObject => ({ filter: { criteriaItems: [{ column, operator, value, ...more }] } });
const names = async (body: JsonObject): Promise<string[]> => firstCells(await t.report({ columns: company, sortColumn: 'Company', ...body }));

describe('the Sales reports', () => {
  it("shows my leads since the launch by status, in the picklist's order", async () => {
    const result = await t.engine.run(t.ctx(), { name: 'Leads_by_status' });
    expect(result).toMatchObject({ name: 'Leads_by_status', label: 'Leads by status', format: 'SUMMARY', rowCount: 5, moreRows: false });
    expect(groupLines(result)).toEqual([['New', 2], ['Contacted', 1], ['Visit planned', 1], ['Won', 1], ['T', 5]]);
    expect(result.rows.find((r) => r.cells[0]!.label === 'Gamma')).toMatchObject({ group: '1!T', recordId: t.leads['Gamma'] });
  });

  it("shows today's calls of leads with the connect rate", async () => {
    const result = await t.engine.run(t.ctx(), { name: 'Todays_calls' });
    expect(groupLines(result)).toEqual([['No answer', 0, 2], ['Spoken to', 100, 1], ['Visit agreed', 100, 1], ['T', 50, 4]]);
    expect(result.totals['T!T']![0]!.label).toBe('50%');
    expect(result.columns.map((c) => c.label)).toEqual(['Last Modified Date', 'Company', 'Spoken Rate', 'Subject']);
    expect(result.rows.map((r) => r.cells[3]!.label).sort()).toEqual(['Call 1', 'Call 2', 'Call 3', 'Call 4']);
  });

  it('shows the callbacks that are due now', async () => {
    const result = await t.engine.run(t.ctx(), { name: 'Visits_due' });
    expect(result.rows.map((r) => r.cells.map((c) => c.label))).toEqual([['Delta', '12/21/2026, 9:00 AM']]);
  });

  it('gives another person their own leads', async () => {
    expect(firstCells(await t.engine.run(t.ctx('page', person(MEMBER, 'member')), { name: 'Leads_by_status' }))).toEqual(['Zeta']);
  });
});

describe('formats', () => {
  it('sorts and limits a tabular report, and its totals follow the limit', async () => {
    const result = await t.report({ columns: [{ field: 'Company' }, { field: 'Fee__c', aggregateTypes: ['Sum'] }], sortColumn: 'Fee__c', sortOrder: 'Desc', rowLimit: 2 });
    expect(result.format).toBe('TABULAR');
    expect(result.rows.map((r) => [r.group, r.cells[1]!.label])).toEqual([['T!T', '$9,000.00'], ['T!T', '$4,000.00']]);
    expect(groupLines(result)).toEqual([['T', 13_000, 2]]);
  });

  it('works out every kind of summary', async () => {
    const result = await t.report({ columns: [{ field: 'Fee__c', aggregateTypes: ['Sum', 'Average', 'Maximum', 'Minimum', 'Median'] }, { field: 'City', aggregateTypes: ['Unique'] }] });
    const [sum, average, max, min, median, unique, count] = result.totals['T!T']!.map((v) => v.value);
    expect([sum, max, min, median, unique, count]).toEqual([19_500.5, 9000, 500, 2500.25, 2, 7]);
    expect(average).toBeCloseTo(3250.083, 3);
    expect(result.summaries!.at(-1)!.label).toBe('Record Count');
  });

  it('groups in two levels with subtotals, and hides the details', async () => {
    const result = await t.report({ columns: [{ field: 'Fee__c', aggregateTypes: ['Sum'] }], groupingsDown: by('City', 'Status'), showDetails: false });
    expect(groupLines(result)).toEqual([
      ['-', 3000, 1], ['Visit planned', 3000, 1], ['Ashton', 10_000, 3], ['New', 10_000, 2], ['Contacted', null, 1], ['Elton', 6500.5, 3], ['New', 6000.5, 2], ['Won', 500, 1], ['T', 19_500.5, 7],
    ]);
    expect(result.rows).toEqual([]);
    expect(result.groupsDown[1]!.groups[0]!.key).toBe('1_0');
  });

  it('puts the largest groups first, and the rows in them by the sort column', async () => {
    const result = await t.report({ columns: company, groupingsDown: [{ field: 'Status', sortOrder: 'Desc', sortByName: 'Fee__c', aggregateType: 'Sum', sortType: 'Aggregate' }], sortColumn: 'Company', sortOrder: 'Desc' });
    expect(result.groupsDown.map((g) => g.label)).toEqual(['New', 'Visit planned', 'Won', 'Contacted']);
    expect(firstCells(result)).toEqual(['Zeta', 'Old', 'Beta', 'Alpha', 'Delta', 'Epsilon', 'Gamma']);
  });

  it('makes a matrix with totals both ways', async () => {
    const result = await t.report({ columns: [{ field: 'Fee__c', aggregateTypes: ['Sum'] }], groupingsDown: by('Status'), groupingsAcross: by('City') });
    expect(result.format).toBe('MATRIX');
    expect(result.groupsAcross.map((g) => g.label)).toEqual(['-', 'Ashton', 'Elton']);
    expect(result.totals['0!1']!.map((v) => v.value)).toEqual([10_000, 2]);
    expect(result.totals['T!2']!.map((v) => v.value)).toEqual([6500.5, 3]);
    expect(result.totals['3!1']).toBeUndefined();
    expect(result.rows[0]!.group).toBe('0!1');
  });

  it('groups dates by month and week in the time zone of the person', async () => {
    const months = await t.report({ reportType: 'Opportunity', columns: [{ field: 'Amount', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'CloseDate', dateGranularity: 'Month' }] });
    expect(groupLines(months)).toEqual([['November 2026', 100, 1], ['December 2026', 300, 2], ['T', 400, 3]]);
    const weeks = await t.report({ reportType: 'Opportunity', columns: [], groupingsDown: [{ field: 'CloseDate', dateGranularity: 'Week' }], sortOrder: 'Asc' });
    expect(weeks.groupsDown.map((g) => g.value)).toEqual(['2026-11-01', '2026-12-13', '2026-12-20']);
  });

  it('joins blocks under the same groups, with a formula over both', async () => {
    const block = (id: string, label: string, more: JsonObject): JsonObject => ({ blockInfo: { blockId: id }, name: label, reportType: 'LeadList', columns: company, ...more });
    const result = await t.report({
      format: 'MultiBlock', groupingsDown: by('Status'), aggregates: [{ developerName: 'Share', masterLabel: 'Share', calculatedFormula: 'B2#RowCount / B1#RowCount', datatype: 'percent', scale: 0, isActive: true, isCrossBlock: true }],
      block: [block('B1', 'All', {}), block('B2', 'Ashton', filter('City', 'equals', 'Ashton'))],
    });
    expect(result.format).toBe('JOINED');
    expect(result.groupsDown.map((g) => g.label)).toEqual(['New', 'Contacted', 'Visit planned', 'Won']);
    expect(result.totals['0!T']![0]).toEqual({ label: '50%', value: 50 });
    expect(result.blocks!.map((b) => [b.id, b.result.rowCount])).toEqual([['B1', 7], ['B2', 3]]);
    expect(result.blocks![1]!.result.totals['1!T']![0]!.value).toBe(1);
  });

  it('sorts the groups of blocks by a summary of the first block', async () => {
    const block = (id: string, more: JsonObject): JsonObject => ({ blockInfo: { blockId: id }, name: id, reportType: 'Opportunity', columns: [{ field: 'Amount', aggregateTypes: ['Sum'] }], ...more });
    const sorted = async (sortOrder: string): Promise<string[]> => {
      const { groupsDown, blocks } = await t.report({ format: 'MultiBlock', groupingsDown: [{ field: 'StageName', sortOrder, sortType: 'Aggregate', sortByName: 'Amount', aggregateType: 'Sum' }], block: [block('B1', {}), block('B2', filter('Amount', 'lessThan', '100'))] });
      expect(blocks![0]!.result.totals['0!T']![0]!.value).toBe(sortOrder === 'Asc' ? 150 : 250);
      return groupsDown.map((g) => g.label);
    };
    expect([await sorted('Asc'), await sorted('Desc')]).toEqual([['Closed Won', 'Contacted'], ['Contacted', 'Closed Won']]);
  });

  it('says in plain words when a block has no such group', async () => {
    const block = (id: string, more: JsonObject = {}): JsonObject => ({ blockInfo: { blockId: id }, name: `Block ${id}`, reportType: 'LeadList', columns: company, ...more });
    const size = { buckets: [{ developerName: 'BucketField_Size', masterLabel: 'Size', bucketType: 'picklist', sourceColumnName: 'City', otherBucketLabel: 'Other', values: [{ value: 'Near', sourceValues: [{ sourceValue: 'Ashton' }] }] }] };
    await expect(t.report({ format: 'MultiBlock', groupingsDown: by('BucketField_Size'), block: [block('B1', size), block('B2')] })).rejects.toThrow('The block "Block B2" has no field "Size" to group by. Take that group off first.');
  });

  it('writes a total with the decimal places its formula asks for, and its error', async () => {
    const formula = (name: string, calculatedFormula: string, scale: number): JsonObject => ({ developerName: name, masterLabel: name, calculatedFormula, datatype: 'number', scale, isActive: true });
    const result = await t.report({ columns: company, groupingsDown: by('Status'), aggregates: [formula('Four', 'RowCount / 7', 4), formula('Two', 'RowCount', 2), formula('Bad', 'RowCount / 0', 2)] });
    expect(result.totals['T!T']!.slice(0, 3).map((v) => v.label)).toEqual(['1.0000', '7.00', '#Error!']);
  });

  it('draws a donut and a funnel of whole groups when the report has two', async () => {
    for (const chartType of ['Donut', 'Funnel']) {
      const { chart } = await t.report({ columns: company, groupingsDown: by('City', 'Status'), chart: { chartType, groupingColumn: 'City', secondaryGroupingColumn: 'Status', chartSummaries: [{ aggregate: 'RowCount', axisBinding: 'y' }] } });
      expect(chart!.seriesLabel).toBeNull();
      expect(chart!.categories.map((c) => c.label), chartType).toEqual(['-', 'Ashton', 'Elton']);
      expect(chart!.series.map((s) => s.values), chartType).toEqual([[1, 3, 3]]);
    }
  });
});

describe('filters', () => {
  it('uses the operators and the logic of filters', async () => {
    expect(await names(filter('City', 'notEqual', 'Ashton'))).toEqual(['Beta', 'Delta', 'Epsilon', 'Old']);
    expect(await names(filter('Company', 'contains', 'eta,amm'))).toEqual(['Beta', 'Gamma', 'Zeta']);
    expect(await names(filter('Fee__c', 'between', '1000,3000'))).toEqual(['Alpha', 'Beta', 'Delta']);
    expect(await names(filter('Fee__c', 'between', '1,000, 3,000'))).toEqual(['Alpha', 'Beta', 'Delta']);
    await expect(names(filter('Fee__c', 'between', '1,000,3,000'))).rejects.toThrow('"Between" needs two values.');
    await expect(names(filter('Fee__c', 'greaterThan', '1,5'))).rejects.toThrow('Use a point for decimals');
    expect(await names(filter('Reasons__c', 'includes', 'Lower Price'))).toEqual(['Alpha']);
    expect(await names({ filter: { booleanFilter: '1 AND (2 OR 3)', criteriaItems: [{ column: 'Status', operator: 'equals', value: 'New' }, { column: 'City', operator: 'equals', value: 'Ashton' }, { column: 'Fee__c', operator: 'greaterThan', value: '3500' }] } })).toEqual(['Alpha', 'Old', 'Zeta']);
  });

  it('filters by the name of a lookup, by another field and by relative dates', async () => {
    expect(await names(filter('OwnerId', 'equals', 'Carl Member'))).toEqual(['Zeta']);
    expect(await names(filter('Zone__r.Name', 'equals', 'North'))).toEqual(['Alpha']);
    expect(await names(filter('Deal_Size__c', 'greaterThan', 'Fee__c', { columnToColumn: true }))).toEqual(['Alpha', 'Beta', 'Epsilon']);
    expect(await names(filter('CreatedDate', 'equals', 'THIS_MONTH'))).not.toContain('Old');
    expect(await names({ timeFrameFilter: { dateColumn: 'CreatedDate', interval: 'INTERVAL_PREVQ' } })).toEqual([]);
    expect(await names({ timeFrameFilter: { dateColumn: 'CreatedDate', interval: 'INTERVAL_CUSTOM', endDate: '2026-10-01' } })).toEqual(['Old']);
  });

  it('finds leads with and without calls', async () => {
    const cross = (operation: string, more: JsonObject = {}): JsonObject => ({ crossFilters: [{ operation, primaryTableColumn: 'Id', relatedTable: 'Task', relatedTableJoinColumn: 'WhoId', ...more }] });
    expect(await names(cross('with'))).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(await names(cross('without'))).toEqual(['Delta', 'Epsilon', 'Old', 'Zeta']);
    expect(await names(cross('with', { criteriaItems: [{ column: 'Call_Result__c', operator: 'equals', value: 'Visit agreed' }] }))).toEqual(['Gamma']);
  });

  it('knows the name of a lookup in a cross filter, as in a filter', async () => {
    const count = async (operator: string, value: string): Promise<number> => (await t.report({ reportType: 'Account', columns: [{ field: 'Name' }], crossFilters: [{ operation: 'with', primaryTableColumn: 'Id', relatedTable: 'Opportunity', relatedTableJoinColumn: 'AccountId', criteriaItems: [{ column: 'AccountId', operator, value }] }] })).rowCount;
    expect([await count('equals', 'example works'), await count('contains', 'Works'), await count('equals', 'Nobody'), await count('notEqual', 'Example Works')]).toEqual([1, 1, 0, 0]);
    const { records: [account] } = await t.records.query(t.ctx(), { object: 'Account', fields: ['Id'] });
    expect(await count('equals', account!.id)).toBe(1);
  });

  it('adds the filters of one look to the saved ones', async () => {
    const result = await t.engine.run(t.ctx(), { name: 'Leads_by_status', filters: [{ field: 'City', operator: 'equals', value: 'Elton' }], showDetails: false });
    expect(groupLines(result)).toEqual([['New', 1], ['Won', 1], ['T', 2]]);
  });
});

describe('related records', () => {
  it('gives a row for each task of a lead, and with "or without" one for the leads that have none', async () => {
    const inner = await t.report({ reportType: 'Lead$Task.WhoId', columns: [{ field: 'Lead$Company' }, { field: 'Task$Subject' }], groupingsDown: by('Lead$Company'), showDetails: true });
    expect(groupLines(inner)).toEqual([['Alpha', 2], ['Beta', 4], ['Gamma', 1], ['T', 7]]);
    await t.designs.seed(t.ctx('migration'), [{ kind: 'reportType', name: 'Leads_or_not', label: 'Leads with or without Tasks', body: { baseObject: 'Lead', join: { object: 'Task', field: 'WhoId', outerJoin: true } } }], { existing: 'keep' });
    const outer = await t.report({ reportType: 'Leads_or_not', columns: [{ field: 'Company' }, { field: 'Task$Subject' }], sortColumn: 'Company' });
    expect(outer.rowCount).toBe(11);
    expect(outer.rows.find((r) => r.cells[0]!.label === 'Delta')!.cells[1]).toEqual({ value: null, label: '' });
  });
});

describe('buckets and formulas', () => {
  it('puts numbers and texts into buckets', async () => {
    const size = { developerName: 'Size', masterLabel: 'Size', bucketType: 'number', sourceColumnName: 'Fee__c', nullTreatment: 'n', values: [{ value: 'Small', sourceValues: [{ to: '1000' }] }, { value: 'Medium', sourceValues: [{ from: '1000', to: '4000' }] }, { value: 'Large', sourceValues: [{ from: '4000' }] }] };
    const sizes = await t.report({ columns: company, buckets: [size], groupingsDown: by('Size'), showDetails: false });
    expect(groupLines(sizes)).toEqual([['-', 1], ['Small', 2], ['Medium', 3], ['Large', 1], ['T', 7]]);
    const area = { developerName: 'Area', masterLabel: 'Area', bucketType: 'text', sourceColumnName: 'City', useOther: true, otherBucketLabel: 'Elsewhere', values: [{ value: 'West', sourceValues: [{ sourceValue: 'ashton' }] }] };
    const areas = await t.report({ columns: company, buckets: [area], groupingsDown: by('Area'), showDetails: false });
    expect(groupLines(areas)).toEqual([['-', 1], ['West', 3], ['Elsewhere', 3], ['T', 7]]);
  });

  it('works out a row-level formula and summarizes it', async () => {
    const result = await t.report({ customDetailFormulas: [{ developerName: 'CDF1', masterLabel: 'Per attempt', dataType: 'Currency', scale: 2, calculatedFormula: 'IF(Attempts__c = 0, 0, Fee__c / Attempts__c)' }], columns: [{ field: 'Company' }, { field: 'CDF1', aggregateTypes: ['Maximum'] }], sortColumn: 'CDF1', sortOrder: 'Desc' });
    expect(result.rows.slice(0, 2).map((r) => r.cells.map((c) => c.label))).toEqual([['Zeta', '$3,000.00'], ['Beta', '$1,000.25']]);
    expect(result.totals['T!T']![0]!.value).toBe(3000);
  });

  it('works out summary formulas, also over the parent and the previous group', async () => {
    const formula = (developerName: string, calculatedFormula: string, more: JsonObject = {}): JsonObject => ({ developerName, masterLabel: developerName, calculatedFormula, datatype: 'number', scale: 2, isActive: true, ...more });
    const result = await t.report({
      columns: [{ field: 'Fee__c' }], groupingsDown: by('Status'), showDetails: false,
      aggregates: [
        formula('Each', 'Fee__c:SUM / RowCount'), formula('Share', 'RowCount / PARENTGROUPVAL(RowCount, GRAND_SUMMARY)', { datatype: 'percent', scale: 0 }), formula('Change', 'RowCount - PREVGROUPVAL(RowCount, Status)', { downGroupingContext: 'Status' }),
        formula('Broken', '1 / (RowCount - RowCount)'),
      ],
    });
    const labels = (key: string): string[] => result.totals[key]!.map((v) => v.label);
    expect(labels('0!T').slice(0, 2)).toEqual(['4,000.13', '57%']);
    expect(labels('1!T')[2]).toBe('-3.00');
    expect(labels('T!T')[2]).toBe('');
    expect(labels('T!T')[3]).toBe('#Error!');
  });
});

describe('field access', () => {
  it('leaves out a hidden column, and refuses to filter by it', async () => {
    const caller = t.ctx('page', person(MEMBER, 'member'));
    const shared = await t.report({ columns: [{ field: 'Secret_Note__c' }, { field: 'Company' }] }, caller);
    expect(shared.columns.map((c) => c.label)).toEqual(['Company']);
    expect(shared.problems).toMatchObject([{ severity: 'warning', at: 'columns[0]' }]);
    await expect(t.report({ columns: company, ...filter('Secret_Note__c', 'equals', 'Shy') }, caller)).rejects.toThrow('There is no column "Secret_Note__c"');
    expect((await t.report({ columns: [{ field: 'Secret_Note__c' }] })).columns).toHaveLength(1);
  });
});
