// Changes to a report's body. Everything a function does not know stays as it is, so a report keeps what this editor has no place for.
import type { Json, JsonObject } from '../../../../../packages/platform/src/contracts';
import { objects, readCriterion, text, type Aggregate } from '../../../../../packages/platform/src/reports/body';

export type Axis = 'down' | 'across';
export type Direction = 'asc' | 'desc';
export type ReportKind = 'Tabular' | 'Summary' | 'Matrix' | 'MultiBlock';

const LISTS = { down: 'groupingsDown', across: 'groupingsAcross' } as const;
/** The limits (the engine checks them, too). */
export const MOST = { down: 3, matrixDown: 2, across: 2, buckets: 5, bucketValues: 20, crossFilters: 3, crossFilterCriteria: 5, criteria: 20, summaryFormulas: 5, blocks: 5, columns: 100 } as const;

export const sameName = (a: string | null | undefined, b: string | null | undefined): boolean => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
/** Sets a part, or takes it away with `undefined`. */
export function put(body: JsonObject, key: string, value: Json | undefined): JsonObject {
  if (value !== undefined) return { ...body, [key]: value };
  const { [key]: _, ...rest } = body;
  return rest;
}
const listOf = (body: JsonObject, key: string): JsonObject[] => objects(body[key]);
const replaceAt = <T>(list: readonly T[], i: number, item: T): T[] => list.map((x, n) => (n === i ? item : x));
const without = <T>(list: readonly T[], i: number): T[] => list.filter((_, n) => n !== i);

/** A new report of one type; `columns` are the fields it starts with. */
export const newReport = (reportType: string, label: string, columns: readonly string[]): JsonObject => ({
  name: label, reportType, format: 'Tabular', scope: 'organization', columns: columns.map((field) => ({ field })), filter: { criteriaItems: [] },
  showDetails: true, showSubTotals: true, showGrandTotal: true, showRowCounts: true,
});

export const isJoined = (body: JsonObject): boolean => /^(multiblock|joined)$/i.test(text(body['format']) ?? '');
export function kindOf(body: JsonObject): ReportKind {
  if (isJoined(body)) return 'MultiBlock';
  return listOf(body, 'groupingsAcross').length > 0 ? 'Matrix' : listOf(body, 'groupingsDown').length > 0 ? 'Summary' : 'Tabular';
}
/** The groups decide the format. */
const settled = (body: JsonObject): JsonObject => put(body, 'format', kindOf(body));

// ---------------------------------------------------------------- columns

export interface ColumnEntry { readonly field: string; readonly aggregates: readonly string[] }
export const columnsOf = (body: JsonObject): ColumnEntry[] => (Array.isArray(body['columns']) ? body['columns'] : []).flatMap((c) => {
  if (typeof c === 'string') return [{ field: c, aggregates: [] }];
  const field = objects(c)[0] ? text(objects(c)[0]!['field']) : null;
  const own = objects(c)[0]?.['aggregateTypes'];
  return field ? [{ field, aggregates: Array.isArray(own) ? own.map(String) : typeof own === 'string' ? [own] : [] }] : [];
});
const withColumns = (body: JsonObject, columns: readonly ColumnEntry[]): JsonObject =>
  put(body, 'columns', columns.map(({ field, aggregates }) => ({ field, ...(aggregates.length > 0 && { aggregateTypes: [...aggregates] }) })));

/** A chart can only show what the report still sums up: a measure that was taken out becomes the record count. */
function chartOfWhatIsLeft(body: JsonObject): JsonObject {
  const chart = objects(body['chart'])[0];
  if (!chart || !chart['chartSummaries']) return body;
  const columns = columnsOf(body);
  const kept = objects(chart['chartSummaries']).map((s) => {
    const column = text(s['column']);
    if (!column || madeOf(body, 'aggregates').some((f) => sameName(nameOfMade(f), column))) return s;
    const still = columns.some((c) => sameName(c.field, column) && c.aggregates.includes(text(s['aggregate']) ?? 'Sum'));
    return still ? s : { aggregate: 'RowCount', ...(s['axisBinding'] !== undefined && { axisBinding: s['axisBinding'] }) };
  });
  return put(body, 'chart', { ...chart, chartSummaries: kept });
}

export const hasColumn = (body: JsonObject, field: string): boolean => columnsOf(body).some((c) => sameName(c.field, field));
export function addColumn(body: JsonObject, field: string, at?: number): JsonObject {
  const columns = columnsOf(body);
  if (columns.some((c) => sameName(c.field, field)) || columns.length >= MOST.columns) return body;
  const place = at ?? columns.length;
  return withColumns(body, [...columns.slice(0, place), { field, aggregates: [] }, ...columns.slice(place)]);
}
export function removeColumn(body: JsonObject, field: string): JsonObject {
  const next = chartOfWhatIsLeft(withColumns(body, columnsOf(body).filter((c) => !sameName(c.field, field))));
  return sameName(text(body['sortColumn']), field) ? put(put(next, 'sortColumn', undefined), 'sortOrder', undefined) : next;
}
export const removeAllColumns = (body: JsonObject): JsonObject => chartOfWhatIsLeft(put(put(put(body, 'columns', []), 'sortColumn', undefined), 'sortOrder', undefined));
export const orderColumns = (body: JsonObject, columns: readonly ColumnEntry[]): JsonObject => withColumns(body, columns);
/** "Summarize" of a column's menu: Sum, Average, Max, Min, Median. */
export const toggleAggregate = (body: JsonObject, field: string, aggregate: Aggregate): JsonObject =>
  chartOfWhatIsLeft(withColumns(body, columnsOf(body).map((c) => (sameName(c.field, field) ? { ...c, aggregates: c.aggregates.includes(aggregate) ? c.aggregates.filter((a) => a !== aggregate) : [...c.aggregates, aggregate] } : c))));

// ---------------------------------------------------------------- groups and sorting

export interface GroupEntry { readonly field: string; readonly descending: boolean; readonly granularity: string | null; readonly raw: JsonObject }
export const groupsOf = (body: JsonObject, axis: Axis): GroupEntry[] => listOf(body, LISTS[axis]).map((raw) => ({
  field: text(raw['field']) ?? '', descending: /^desc/i.test(text(raw['sortOrder']) ?? ''), granularity: text(raw['dateGranularity']) === 'None' ? null : text(raw['dateGranularity']), raw,
}));
const withGroups = (body: JsonObject, axis: Axis, groups: readonly JsonObject[]): JsonObject => settled(put(body, LISTS[axis], [...groups]));
export const isGrouped = (body: JsonObject, field: string): boolean => (['down', 'across'] as const).some((a) => groupsOf(body, a).some((g) => sameName(g.field, field)));

/** Null when one more group fits. */
export function groupLimit(body: JsonObject, axis: Axis): string | null {
  const down = listOf(body, 'groupingsDown').length;
  const across = listOf(body, 'groupingsAcross').length;
  if (axis === 'across') return down === 0 ? 'Group the rows first.' : across >= MOST.across ? `A report can have at most ${MOST.across} column groups.` : down > MOST.matrixDown ? `With column groups a report can have at most ${MOST.matrixDown} row groups.` : null;
  const most = across > 0 ? MOST.matrixDown : MOST.down;
  return down >= most ? `A report can have at most ${most} row groups${across > 0 ? ' when it has column groups' : ''}.` : null;
}

/** A field that becomes a group is no column any more. */
export function addGroup(body: JsonObject, axis: Axis, field: string, isDate: boolean, at?: number): JsonObject {
  if (groupLimit(body, axis) !== null || isGrouped(body, field)) return body;
  const groups = listOf(body, LISTS[axis]);
  const place = at ?? groups.length;
  const made: JsonObject = { field, sortOrder: 'Asc', ...(isDate && { dateGranularity: 'Day' }) };
  return withGroups(removeColumn(body, field), axis, [...groups.slice(0, place), made, ...groups.slice(place)]);
}
export function removeGroup(body: JsonObject, field: string): JsonObject {
  let next = body;
  for (const axis of ['down', 'across'] as const) next = withGroups(next, axis, listOf(next, LISTS[axis]).filter((g) => !sameName(text(g['field']), field)));
  // Column groups can't stand alone.
  if (listOf(next, 'groupingsDown').length === 0 && listOf(next, 'groupingsAcross').length > 0) next = withGroups(withGroups(next, 'down', listOf(next, 'groupingsAcross')), 'across', []);
  return dropChartGroup(next, field);
}
export const orderGroups = (body: JsonObject, axis: Axis, groups: readonly GroupEntry[]): JsonObject => withGroups(body, axis, groups.map((g) => g.raw));
export const changeGroup = (body: JsonObject, field: string, change: JsonObject): JsonObject => (['down', 'across'] as const).reduce((b, axis) =>
  put(b, LISTS[axis], listOf(b, LISTS[axis]).map((g) => (sameName(text(g['field']), field) ? { ...g, ...change } : g))), body);
/** Rows become columns and the other way round ("Swap Rows and Columns"). */
export const swapGroups = (body: JsonObject): JsonObject => (listOf(body, 'groupingsAcross').length === 0 ? body : withGroups(withGroups(body, 'down', listOf(body, 'groupingsAcross')), 'across', listOf(body, 'groupingsDown')));

export function sortOf(body: JsonObject, field: string): Direction | null {
  const group = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].find((g) => sameName(g.field, field));
  if (group) return text(group.raw['aggregateType']) && text(group.raw['sortType']) !== 'Column' ? null : group.descending ? 'desc' : 'asc';
  return sameName(text(body['sortColumn']), field) ? (/^desc/i.test(text(body['sortOrder']) ?? '') ? 'desc' : 'asc') : null;
}
const NO_GROUP_SORT = { aggregateType: null, sortByName: null, sortType: null } as const;
export function sortBy(body: JsonObject, field: string, direction: Direction): JsonObject {
  const order = direction === 'desc' ? 'Desc' : 'Asc';
  if (isGrouped(body, field)) return changeGroup(body, field, { ...NO_GROUP_SORT, sortOrder: order });
  return put(put(body, 'sortColumn', field), 'sortOrder', order);
}
/** Orders the groups by a number instead of by their names. `column` null: the record count. */
export const sortGroupsBy = (body: JsonObject, column: string | null, aggregate: string, direction: Direction): JsonObject => {
  const inner = groupsOf(body, 'down').at(-1);
  return inner ? changeGroup(body, inner.field, { sortOrder: direction === 'desc' ? 'Desc' : 'Asc', sortType: 'Aggregate', aggregateType: aggregate, sortByName: column }) : body;
};

// ---------------------------------------------------------------- filters

const filterOf = (body: JsonObject): JsonObject => objects(body['filter'])[0] ?? {};
export const criteriaOf = (body: JsonObject): JsonObject[] => objects(filterOf(body)['criteriaItems']);
export const logicOf = (body: JsonObject): string | null => text(filterOf(body)['booleanFilter']);
const withFilter = (body: JsonObject, change: JsonObject): JsonObject => put(body, 'filter', { ...filterOf(body), ...change });

/** `locked`: people who run the report see the filter and can't change it. It is kept as `isUnlocked`. */
export interface CriterionEntry { readonly column: string; readonly operator: string; readonly value: string; readonly columnToColumn: boolean; readonly locked?: boolean }
export function readEntry(item: JsonObject): CriterionEntry {
  const { column, operator, value, columnToColumn } = readCriterion(item);
  return { column, operator, value: typeof value === 'string' ? value : value.join(','), columnToColumn, ...(item['isUnlocked'] === false && { locked: true }) };
}
const written = ({ column, operator, value, columnToColumn, locked }: CriterionEntry): JsonObject => ({ column, operator, value, ...(columnToColumn && { columnToColumn }), ...(locked && { isUnlocked: false }) });

/** `at` past the end adds one; the logic then goes on with AND. */
export function putCriterion(body: JsonObject, at: number, entry: CriterionEntry): JsonObject {
  const items = criteriaOf(body);
  if (at < items.length) return withFilter(body, { criteriaItems: replaceAt(items, at, { ...items[at], ...written(entry), columnToColumn: entry.columnToColumn, ...(items[at]!['isUnlocked'] === false && !entry.locked && { isUnlocked: true }) }) });
  const logic = logicOf(body);
  return withFilter(body, { criteriaItems: [...items, written(entry)], ...(logic && { booleanFilter: `(${logic}) AND ${items.length + 1}` }) });
}
/** The logic is only dropped when nothing is left for it; otherwise the person is told that it names a filter that is gone. */
export function removeCriterion(body: JsonObject, at: number): JsonObject {
  const items = without(criteriaOf(body), at);
  return withFilter(body, { criteriaItems: items, ...(items.length === 0 && { booleanFilter: null }) });
}
export const setLogic = (body: JsonObject, logic: string | null): JsonObject => withFilter(body, { booleanFilter: logic });

export interface TimeFrame { readonly column: string; readonly interval: string; readonly start: string | null; readonly end: string | null }
export function timeFrameOf(body: JsonObject): TimeFrame | null {
  const t = objects(body['timeFrameFilter'])[0];
  const column = t && text(t['dateColumn']);
  return column ? { column, interval: text(t['interval']) ?? 'INTERVAL_CUSTOM', start: text(t['startDate']), end: text(t['endDate']) } : null;
}
export const setTimeFrame = (body: JsonObject, t: TimeFrame | null): JsonObject =>
  put(body, 'timeFrameFilter', t ? { dateColumn: t.column, interval: t.interval, ...(t.interval === 'INTERVAL_CUSTOM' && { ...(t.start && { startDate: t.start }), ...(t.end && { endDate: t.end }) }) } : undefined);

export const crossFiltersOf = (body: JsonObject): JsonObject[] => listOf(body, 'crossFilters');
export const putCrossFilter = (body: JsonObject, at: number, item: JsonObject): JsonObject => { const all = crossFiltersOf(body); return put(body, 'crossFilters', at < all.length ? replaceAt(all, at, item) : [...all, item]); };
export const removeCrossFilter = (body: JsonObject, at: number): JsonObject => put(body, 'crossFilters', without(crossFiltersOf(body), at));

// ---------------------------------------------------------------- buckets and formulas

export type MadeList = 'buckets' | 'customDetailFormulas' | 'aggregates';
export const madeOf = (body: JsonObject, list: MadeList): JsonObject[] => listOf(body, list);
export const nameOfMade = (item: JsonObject): string => text(item['developerName']) ?? '';
export const labelOfMade = (item: JsonObject): string => text(item['masterLabel']) ?? text(item['label']) ?? nameOfMade(item);

export function putMade(body: JsonObject, list: MadeList, item: JsonObject): JsonObject {
  const all = madeOf(body, list);
  const at = all.findIndex((m) => sameName(nameOfMade(m), nameOfMade(item)));
  const next = put(body, list, at < 0 ? [...all, item] : replaceAt(all, at, { ...all[at], ...item }));
  // A new bucket or row-level formula is a column right away; a summary formula shows with the totals by itself.
  return at < 0 && list !== 'aggregates' ? addColumn(next, nameOfMade(item)) : next;
}
/** Takes away the thing and every use of it in the report. */
export function removeMade(body: JsonObject, list: MadeList, name: string): JsonObject {
  const next = put(body, list, madeOf(body, list).filter((m) => !sameName(nameOfMade(m), name)));
  if (list === 'aggregates') return dropChartValue(next, name);
  const items = criteriaOf(next).filter((c) => !sameName(text(c['column']), name));
  const filtered = items.length === criteriaOf(next).length ? next : withFilter(next, { criteriaItems: items, booleanFilter: null });
  return dropChartValue(removeGroup(removeColumn(filtered, name), name), name);
}
/** An API name nothing in the report has yet: `BucketField_Size`. */
export function freeName(body: JsonObject, label: string, start: string): string {
  const base = `${start}_${label.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`.slice(0, 36).replace(/_+$/, '');
  const used = (['buckets', 'customDetailFormulas', 'aggregates'] as const).flatMap((l) => madeOf(body, l).map((m) => nameOfMade(m).toLowerCase()));
  for (let i = 1; ; i += 1) {
    const name = i === 1 ? base : `${base}_${i}`;
    if (!used.includes(name.toLowerCase())) return name;
  }
}

// ---------------------------------------------------------------- the chart's ties to the rest

export const chartOf = (body: JsonObject): JsonObject | null => { const c = objects(body['chart'])[0]; return c && text(c['chartType']) ? c : null; };
export const setChart = (body: JsonObject, chart: JsonObject | null): JsonObject => put(body, 'chart', chart ?? undefined);

/** A chart shows only groups of its report: without the group it takes the first one left, and without any it goes. */
function dropChartGroup(body: JsonObject, field: string): JsonObject {
  const chart = chartOf(body);
  if (!chart) return body;
  const left = [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].map((g) => g.field);
  if (left.length === 0) return setChart(body, null);
  const second = text(chart['secondaryGroupingColumn']);
  const first = sameName(text(chart['groupingColumn']), field) ? left[0]! : text(chart['groupingColumn']);
  return setChart(body, { ...chart, groupingColumn: first, secondaryGroupingColumn: sameName(second, field) || sameName(second, first) ? null : second });
}
function dropChartValue(body: JsonObject, name: string): JsonObject {
  const chart = chartOf(body);
  return chart ? setChart(body, { ...chart, chartSummaries: objects(chart['chartSummaries']).filter((s) => !sameName(text(s['column']), name)) }) : body;
}

// ---------------------------------------------------------------- joined reports

export const blocksOf = (body: JsonObject): JsonObject[] => listOf(body, 'block');
export const blockIdOf = (block: JsonObject, at: number): string => text(objects(block['blockInfo'])[0]?.['blockId']) ?? `B${at + 1}`;
const BLOCK_KEYS = ['columns', 'filter', 'timeFrameFilter', 'scope', 'crossFilters', 'buckets', 'customDetailFormulas', 'sortColumn', 'sortOrder'] as const;

/** The groups on buckets and row-level formulas. Those belong to one block of a joined report, so the whole can't be grouped by them. */
export const madeGroupsOf = (body: JsonObject): string[] => {
  const made = (['buckets', 'customDetailFormulas'] as const).flatMap((list) => madeOf(body, list).map(nameOfMade));
  return [...groupsOf(body, 'down'), ...groupsOf(body, 'across')].map((g) => g.field).filter((f) => made.some((m) => sameName(m, f)));
};
/** What "Joined Report" takes away from the report. */
export const losesWhenJoined = (body: JsonObject): boolean => chartOf(body) !== null || madeOf(body, 'aggregates').length > 0 || madeGroupsOf(body).length > 0;
/** "Choose report format > Joined Report": what the report shows becomes its first block. */
export function toJoined(report: JsonObject): JsonObject {
  const body = madeGroupsOf(report).reduce((b, field) => addColumn(removeGroup(b, field), field), report);
  const block: Record<string, Json> = { name: `${text(body['name']) ?? 'Report'} block 1`, reportType: body['reportType'] ?? null, format: 'Summary', blockInfo: { blockId: 'B1', joinTable: 't0' } };
  let whole = body;
  for (const key of BLOCK_KEYS) if (body[key] !== undefined) { block[key] = body[key]!; whole = put(whole, key, undefined); }
  return { ...put(put(whole, 'aggregates', undefined), 'chart', undefined), format: 'MultiBlock', block: [block] };
}
/** Back to one report: the first block stays, the others go. */
export function toSingle(body: JsonObject): JsonObject {
  const first = blocksOf(body)[0] ?? {};
  let next = put(put(put(body, 'block', undefined), 'aggregates', undefined), 'chart', undefined);
  for (const key of BLOCK_KEYS) if (first[key] !== undefined) next = { ...next, [key]: first[key]! };
  return settled({ ...next, format: 'Tabular', reportType: first['reportType'] ?? body['reportType'] ?? null });
}
export function addBlock(body: JsonObject, reportType: string, label: string, columns: readonly string[]): JsonObject {
  const blocks = blocksOf(body);
  const used = blocks.map(blockIdOf);
  let n = 1;
  while (used.includes(`B${n}`)) n += 1;
  const { format: _, ...start } = newReport(reportType, label, columns);
  return put(body, 'block', [...blocks, { ...start, format: 'Summary', blockInfo: { blockId: `B${n}`, joinTable: 't0' } }]);
}
export const removeBlock = (body: JsonObject, at: number): JsonObject => put(body, 'block', without(blocksOf(body), at));
export const partOf = (body: JsonObject, block: number | null): JsonObject => (block === null ? body : blocksOf(body)[block] ?? {});
/** Changes the report, or one block of it. */
export const changePart = (body: JsonObject, block: number | null, change: (part: JsonObject) => JsonObject): JsonObject =>
  (block === null ? change(body) : put(body, 'block', replaceAt(blocksOf(body), block, { ...change(partOf(body, block)), format: 'Summary' })));
