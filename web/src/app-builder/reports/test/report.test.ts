import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { bucketProblem, newBucket, readBucket, writeBucket } from '../model/bucket';
import { drillFrom, drillInto, drillQuery, groupCriteria } from '../model/drill';
import { commonFields, FieldBook, type ReportTypeFields } from '../model/fields';
import { dropField } from '../model/move';
import {
  addBlock, addColumn, addGroup, blocksOf, changePart, columnsOf, criteriaOf, freeName, groupLimit, groupsOf, kindOf, logicOf, losesWhenJoined, madeGroupsOf, newReport, partOf, putCriterion, putMade, readEntry, removeAllColumns, removeColumn, removeCriterion, removeGroup, removeMade, setLogic, setTimeFrame, sortBy, sortOf, timeFrameOf,
  toJoined, toggleAggregate, toSingle,
} from '../model/report';
import { isChanged, redo, saved, startSteps, step, undo } from '../model/steps';
import { newChart, withNewChart } from '../model/chart';

const start = newReport('Leads', 'New Leads', ['Company', 'Status', 'CreatedDate', 'Amount__c']);
const fields = (body: JsonObject): string[] => columnsOf(body).map((c) => c.field);
const down = (body: JsonObject): string[] => groupsOf(body, 'down').map((g) => g.field);
const across = (body: JsonObject): string[] => groupsOf(body, 'across').map((g) => g.field);
const equals = (column: string, value: string) => ({ column, operator: 'equals', value, columnToColumn: false });

describe('groups and the format', () => {
  it('follow each other, and a grouped field is no column any more', () => {
    const summary = addGroup(start, 'down', 'Status', false);
    expect(kindOf(summary)).toBe('Summary');
    expect(summary['format']).toBe('Summary');
    expect(fields(summary)).toEqual(['Company', 'CreatedDate', 'Amount__c']);
    const matrix = addGroup(summary, 'across', 'CreatedDate', true);
    expect(matrix['format']).toBe('Matrix');
    expect(groupsOf(matrix, 'across')[0]?.granularity).toBe('Day');
    expect(removeGroup(matrix, 'CreatedDate')['format']).toBe('Summary');
  });
  it('column groups become row groups when they are the last ones', () => {
    const matrix = addGroup(addGroup(start, 'down', 'Status', false), 'across', 'CreatedDate', true);
    const left = removeGroup(matrix, 'Status');
    expect([down(left), across(left), left['format']]).toEqual([['CreatedDate'], [], 'Summary']);
  });
  it('are limited', () => {
    const three = ['A', 'B', 'C'].reduce((b, f) => addGroup(b, 'down', f, false), start);
    expect(groupLimit(three, 'down')).toMatch(/at most 3/);
    expect(addGroup(three, 'down', 'D', false)).toBe(three);
    expect(groupLimit(start, 'across')).toMatch(/rows first/);
  });
  it('sort by a click on the header, whatever the field is', () => {
    const grouped = addGroup(start, 'down', 'Status', false);
    expect(sortOf(sortBy(grouped, 'Status', 'desc'), 'Status')).toBe('desc');
    expect(sortOf(sortBy(grouped, 'Company', 'asc'), 'Company')).toBe('asc');
  });
});

describe('a joined report made of one', () => {
  const size = { developerName: 'BucketField_Size', masterLabel: 'Size', sourceColumnName: 'Amount__c' };
  it('takes a group by a bucket back among the columns of its block', () => {
    const grouped = addGroup(addGroup(putMade(start, 'buckets', size), 'down', 'Status', false), 'down', 'BucketField_Size', false);
    expect([madeGroupsOf(grouped), losesWhenJoined(grouped)]).toEqual([['BucketField_Size'], true]);
    const joined = toJoined(grouped);
    expect(down(joined)).toEqual(['Status']);
    expect(fields(partOf(joined, 0))).toContain('BucketField_Size');
  });
  it('asks only when something goes', () => {
    const plain = addGroup(start, 'down', 'Status', false);
    expect(losesWhenJoined(plain)).toBe(false);
    expect(losesWhenJoined(withNewChart(plain))).toBe(true);
    expect(losesWhenJoined(putMade(plain, 'aggregates', { developerName: 'F', masterLabel: 'F' }))).toBe(true);
  });
  it('offers no bucket as a group of the whole', () => {
    const type = { name: 'Leads', label: 'Leads', baseObject: 'Lead', sections: [{ label: 'Lead', fields: [{ name: 'Status', label: 'Status', type: 'picklist', groupable: true, summarizable: false, isDate: false }] }] } as unknown as ReportTypeFields;
    expect(commonFields([new FieldBook(type, { buckets: [size] }), new FieldBook(type, { buckets: [size] })]).map((f) => f.name)).toEqual(['Status']);
  });
});

describe('a locked filter', () => {
  it('is kept in the design, and can be opened again', () => {
    const locked = putCriterion(start, 0, { ...equals('Status', 'New'), locked: true });
    expect(criteriaOf(locked)[0]).toMatchObject({ column: 'Status', isUnlocked: false });
    expect(readEntry(criteriaOf(locked)[0]!).locked).toBe(true);
    const open = putCriterion(locked, 0, { ...readEntry(criteriaOf(locked)[0]!), locked: false });
    expect(readEntry(criteriaOf(open)[0]!).locked).toBeUndefined();
  });
});

describe('dropping fields on the outline', () => {
  it('orders columns, makes groups of columns and columns of groups', () => {
    expect(fields(dropField(start, 'Amount__c', 'columns', 0, false))).toEqual(['Amount__c', 'Company', 'Status', 'CreatedDate']);
    const grouped = dropField(start, 'Status', 'down', 0, false);
    expect(down(grouped)).toEqual(['Status']);
    const back = dropField(grouped, 'Status', 'columns', 1, false);
    expect([down(back), fields(back)]).toEqual([[], ['Company', 'Status', 'CreatedDate', 'Amount__c']]);
  });
  it('moves a row group to the columns and keeps its date step', () => {
    const two = addGroup(addGroup(start, 'down', 'Status', false), 'down', 'CreatedDate', true);
    const moved = dropField(two, 'CreatedDate', 'across', 0, true);
    expect([down(moved), across(moved), groupsOf(moved, 'across')[0]?.granularity]).toEqual([['Status'], ['CreatedDate'], 'Day']);
    expect(dropField(addGroup(start, 'down', 'Status', false), 'Status', 'across', 0, false)['format']).toBe('Summary');
  });
});

describe('filters', () => {
  it('a new one joins the logic, a removed one leaves it to be put right', () => {
    const two = putCriterion(putCriterion(start, 0, equals('Status', 'New')), 1, equals('Company', 'Widgets'));
    const three = putCriterion(setLogic(two, '1 OR 2'), 2, equals('Amount__c', '5'));
    expect(logicOf(three)).toBe('(1 OR 2) AND 3');
    expect(criteriaOf(removeCriterion(three, 0))).toHaveLength(2);
    expect(logicOf(removeCriterion(removeCriterion(two, 0), 0))).toBeNull();
  });
  it('keep the date range', () => {
    const t = { column: 'CreatedDate', interval: 'INTERVAL_CUSTOM', start: '2026-01-01', end: null };
    expect(timeFrameOf(setTimeFrame(start, t))).toEqual(t);
    expect(timeFrameOf(setTimeFrame(start, null))).toBeNull();
  });
});

describe('what the report makes itself', () => {
  const bucket = writeBucket('BucketField_Size', { ...newBucket('Amount__c', 'Size', true), rows: [{ label: 'Small', to: 10, values: [] }, { label: 'Large', to: null, values: [] }] });
  it('a bucket is a column at once and goes with every use of it', () => {
    const body = putCriterion(addGroup(putMade(start, 'buckets', bucket), 'down', 'BucketField_Size', false), 0, equals('BucketField_Size', 'Small'));
    expect(down(body)).toEqual(['BucketField_Size']);
    const gone = removeMade(body, 'buckets', 'BucketField_Size');
    expect([down(gone), criteriaOf(gone), gone['buckets']]).toEqual([[], [], []]);
  });
  it('reads back what it wrote', () => {
    expect(readBucket(bucket).rows).toEqual([{ label: 'Small', to: 10, values: [] }, { label: 'Large', to: null, values: [] }]);
    const texts = writeBucket('B', { ...newBucket('Status', 'Stage', false), rows: [{ label: 'Open', to: null, values: ['New', 'Working'] }] });
    expect(readBucket(texts)).toMatchObject({ isNumber: false, useOther: true, other: 'Other', rows: [{ label: 'Open', values: ['New', 'Working'] }] });
  });
  it('says what a bucket still needs', () => {
    const draft = newBucket('Amount__c', 'Size', true);
    expect(bucketProblem(draft)).toMatch(/name/);
    expect(bucketProblem({ ...draft, rows: [{ label: 'a', to: 5, values: [] }, { label: 'b', to: 4, values: [] }, { label: 'c', to: null, values: [] }] })).toMatch(/above/);
    expect(bucketProblem({ ...draft, rows: [{ label: 'a', to: 5, values: [] }, { label: 'b', to: null, values: [] }] })).toBeNull();
  });
  it('gets a name nothing has yet', () => {
    expect(freeName(putMade(start, 'buckets', bucket), 'Size', 'BucketField')).toBe('BucketField_Size_2');
  });
});

describe('joined reports', () => {
  it('put the report into a first block and take it out again', () => {
    const joined = toJoined(addColumn(start, 'Phone'));
    expect([kindOf(joined), blocksOf(joined).length, fields(partOf(joined, 0))]).toEqual(['MultiBlock', 1, ['Company', 'Status', 'CreatedDate', 'Amount__c', 'Phone']]);
    const two = addBlock(joined, 'Tasks', 'Tasks', ['Subject']);
    expect(fields(partOf(two, 1))).toEqual(['Subject']);
    const changed = changePart(two, 1, (p) => toggleAggregate(p, 'Subject', 'Unique'));
    expect(columnsOf(partOf(changed, 1))[0]?.aggregates).toEqual(['Unique']);
    const single = toSingle(two);
    expect([kindOf(single), single['reportType'], fields(single).length]).toEqual(['Tabular', 'Leads', 5]);
  });
});

describe('the chart', () => {
  it('needs a group, and goes with the last one', () => {
    expect(newChart(start)).toBeNull();
    const body = withNewChart(addGroup(start, 'down', 'Status', false));
    expect((body['chart'] as JsonObject)['groupingColumn']).toBe('Status');
    expect(removeGroup(body, 'Status')['chart']).toBeUndefined();
  });
  it('counts records again once its sum is taken out of the report', () => {
    const summed = withNewChart(toggleAggregate(addGroup(start, 'down', 'Status', false), 'Amount__c', 'Sum'));
    const shows = (body: JsonObject): unknown => (body['chart'] as JsonObject)['chartSummaries'];
    expect(shows(summed)).toEqual([{ aggregate: 'Sum', column: 'Amount__c', axisBinding: 'y' }]);
    expect(shows(removeColumn(summed, 'Company'))).toEqual(shows(summed));
    for (const without of [removeColumn(summed, 'Amount__c'), removeAllColumns(summed), toggleAggregate(summed, 'Amount__c', 'Sum')]) expect(shows(without)).toEqual([{ aggregate: 'RowCount', axisBinding: 'y' }]);
  });
});

describe('drilling down', () => {
  it('turns a group into filters', () => {
    expect(groupCriteria('Status', null, null)).toEqual([equals('Status', '')]);
    expect(groupCriteria('CreatedDate', 'Month', '2026-01-01')).toEqual([{ ...equals('CreatedDate', '2026-01-01'), operator: 'greaterOrEqual' }, { ...equals('CreatedDate', '2026-02-01'), operator: 'lessThan' }]);
    expect(groupCriteria('CreatedDate', 'MonthInYear', '1')).toBeNull();
  });
  it('filters the report and groups it by something else', () => {
    const body = withNewChart(addGroup(start, 'down', 'Status', false));
    const next = drillInto(body, [{ field: 'Status', value: 'New', label: 'New' }], { field: 'Company', isDate: false })!;
    expect([down(next), criteriaOf(next).length, next['chart']]).toEqual([['Company'], 1, undefined]);
  });
  it('travels in an address', () => {
    const drill = { field: 'Status', value: 'New & old', label: 'New & old' };
    expect(drillFrom(new URLSearchParams(drillQuery(drill)))).toEqual(drill);
    expect(drillFrom(new URLSearchParams(drillQuery({ field: 'Status', value: null, label: '-' })))).toEqual({ field: 'Status', value: null, label: '-' });
  });
});

describe('undo and redo', () => {
  it('goes back and forward, and typing is one step', () => {
    let s = startSteps('a', false);
    s = step(step(step(s, 'b'), 'bc', 'name'), 'bcd', 'name');
    expect(undo(s).now).toBe('b');
    expect(redo(undo(s)).now).toBe('bcd');
    expect(isChanged(s)).toBe(true);
    expect(isChanged(saved(s, 'bcd'))).toBe(false);
    expect(isChanged(startSteps('a', true))).toBe(true);
  });
});
