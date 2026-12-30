/** Reads report, report type and dashboard bodies. */
import type { FilterOperator, Json, JsonObject } from '../contracts.js';

export const AGGREGATES = ['Sum', 'Average', 'Maximum', 'Minimum', 'Median', 'Unique', 'RowCount'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

export const GRANULARITIES = ['Day', 'Week', 'Month', 'Quarter', 'Year', 'FiscalQuarter', 'FiscalYear', 'MonthInYear', 'DayInMonth'] as const;
export type Granularity = (typeof GRANULARITIES)[number];

export interface ColumnItem {
  readonly field: string;
  readonly aggregateTypes: readonly string[];
}

export interface GroupingItem {
  readonly field: string;
  readonly descending: boolean;
  readonly granularity: string | null;
  /** Orders the groups by a summary instead of by their own name. `column` is null for the record count. */
  readonly sortBy: { readonly column: string | null; readonly aggregate: string } | null;
}

export interface CriterionItem {
  readonly column: string;
  readonly operator: FilterOperator | 'between';
  readonly value: string | readonly string[];
  /** `value` names another column. */
  readonly columnToColumn: boolean;
}

export interface CrossFilterItem {
  readonly without: boolean;
  /** The column that holds the parent's id; null for the report type's main record. */
  readonly parent: string | null;
  readonly object: string;
  readonly lookup: string;
  readonly criteria: readonly CriterionItem[];
}

export interface BucketItem {
  readonly name: string;
  readonly label: string;
  readonly type: 'number' | 'text';
  readonly source: string;
  readonly values: readonly { readonly label: string; readonly from: number | null; readonly to: number | null; readonly texts: readonly string[] }[];
  readonly other: string | null;
  readonly blankAsZero: boolean;
}

export interface FormulaItem {
  readonly name: string;
  readonly label: string;
  readonly formula: string;
  readonly dataType: string;
  readonly scale: number;
  /** Summary formulas: the grouping they are shown at, `GRAND_SUMMARY`, or null for every level. */
  readonly down: string | null;
  readonly across: string | null;
  readonly crossBlock: boolean;
}

export interface ChartItem {
  readonly type: string;
  readonly groupings: readonly string[];
  readonly summaries: readonly { readonly column: string | null; readonly aggregate: string }[];
  readonly raw: JsonObject;
}

export interface ReportBody {
  readonly label: string;
  readonly description: string | null;
  readonly folder: string | null;
  readonly reportType: string;
  readonly joined: boolean;
  readonly columns: readonly ColumnItem[];
  readonly down: readonly GroupingItem[];
  readonly across: readonly GroupingItem[];
  readonly criteria: readonly CriterionItem[];
  readonly logic: string | null;
  readonly timeFrame: { readonly column: string; readonly interval: string; readonly start: string | null; readonly end: string | null } | null;
  readonly scope: string;
  readonly crossFilters: readonly CrossFilterItem[];
  readonly buckets: readonly BucketItem[];
  readonly rowFormulas: readonly FormulaItem[];
  readonly summaryFormulas: readonly FormulaItem[];
  readonly sort: { readonly column: string; readonly descending: boolean } | null;
  readonly rowLimit: number | null;
  readonly show: { readonly details: boolean; readonly subtotals: boolean; readonly grandTotal: boolean; readonly rowCounts: boolean };
  readonly chart: ChartItem | null;
  readonly blocks: readonly { readonly id: string; readonly body: ReportBody }[];
}

export const text = (v: Json | undefined): string | null => (typeof v === 'string' && v !== '' ? v : null);
export const number = (v: Json | undefined): number | null => (v === null || v === undefined || v === '' || typeof v === 'boolean' || Number.isNaN(Number(v)) ? null : Number(v));
const objectOf = (v: Json | undefined): JsonObject | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : null);
/** One item may stand without its list, as in some imported designs. */
export const objects = (v: Json | undefined): JsonObject[] => (Array.isArray(v) ? v : [v]).map(objectOf).filter((o): o is JsonObject => o !== null);
const texts = (v: Json | undefined): string[] => (Array.isArray(v) ? v : [v]).filter((t): t is string => typeof t === 'string' && t !== '');
const flag = (v: Json | undefined, otherwise: boolean): boolean => (typeof v === 'boolean' ? v : otherwise);

export function readCriterion(item: JsonObject): CriterionItem {
  const value = item['value'];
  return {
    column: text(item['column']) ?? text(item['field']) ?? '', operator: (text(item['operator']) ?? 'equals') as CriterionItem['operator'],
    value: Array.isArray(value) ? value.map(String) : value === null || value === undefined ? '' : String(value), columnToColumn: item['columnToColumn'] === true,
  };
}

function readGrouping(item: JsonObject): GroupingItem {
  const aggregate = text(item['aggregateType']);
  const sorted = aggregate !== null && text(item['sortType']) !== 'Column';
  const granularity = text(item['dateGranularity']);
  return {
    field: text(item['field']) ?? '', descending: text(item['sortOrder'])?.toLowerCase() === 'desc',
    granularity: granularity === 'None' ? null : granularity, sortBy: sorted ? { column: aggregate === 'RowCount' ? null : text(item['sortByName']), aggregate } : null,
  };
}

function readBucket(item: JsonObject): BucketItem {
  return {
    name: text(item['developerName']) ?? '', label: text(item['masterLabel']) ?? text(item['developerName']) ?? '', type: text(item['bucketType'])?.toLowerCase() === 'number' ? 'number' : 'text',
    source: text(item['sourceColumnName']) ?? '',
    values: objects(item['values']).map((v) => {
      const sources = objects(v['sourceValues']);
      return { label: text(v['value']) ?? '', from: number(sources[0]?.['from']), to: number(sources[0]?.['to']), texts: sources.flatMap((s) => texts(s['sourceValue'])) };
    }),
    other: item['useOther'] === true || (item['useOther'] === undefined && text(item['otherBucketLabel']) !== null) ? text(item['otherBucketLabel']) ?? 'Other' : null,
    blankAsZero: text(item['nullTreatment']) === 'z',
  };
}

function readFormula(item: JsonObject): FormulaItem {
  const name = text(item['developerName']) ?? '';
  return {
    name, label: text(item['masterLabel']) ?? text(item['label']) ?? name, formula: text(item['calculatedFormula']) ?? '',
    dataType: (text(item['dataType']) ?? text(item['datatype']) ?? 'number').toLowerCase(), scale: number(item['scale']) ?? 2,
    down: text(item['downGroupingContext']), across: text(item['acrossGroupingContext']), crossBlock: item['isCrossBlock'] === true,
  };
}

/** `chartSummaries` of a report's chart, `chartSummary` of a dashboard's. */
export function readChart(item: JsonObject, type: string): ChartItem {
  const summaries = objects(item['chartSummaries'] ?? item['chartSummary']);
  return {
    type, raw: item, groupings: [...texts(item['groupingColumn']), ...texts(item['secondaryGroupingColumn'])],
    summaries: summaries.map((s) => {
      const aggregate = text(s['aggregate']) ?? (text(s['column']) ? 'Sum' : 'RowCount');
      return { aggregate, column: aggregate === 'RowCount' ? null : text(s['column']) };
    }),
  };
}

export function readReport(body: JsonObject): ReportBody {
  const filter = objectOf(body['filter']);
  const time = objectOf(body['timeFrameFilter']);
  const chart = objectOf(body['chart']);
  const format = text(body['format'])?.toLowerCase() ?? '';
  const sortColumn = text(body['sortColumn']);
  return {
    label: text(body['name']) ?? 'New Report', description: text(body['description']), folder: text(body['folder']), reportType: text(body['reportType']) ?? '',
    joined: format === 'multiblock' || format === 'joined',
    columns: (Array.isArray(body['columns']) ? body['columns'] : []).flatMap((c) => {
      const field = typeof c === 'string' ? c : text(objectOf(c)?.['field']);
      return field ? [{ field, aggregateTypes: texts(objectOf(c)?.['aggregateTypes']) }] : [];
    }),
    down: objects(body['groupingsDown']).map(readGrouping), across: objects(body['groupingsAcross']).map(readGrouping),
    criteria: objects(filter?.['criteriaItems']).map(readCriterion), logic: text(filter?.['booleanFilter']),
    timeFrame: time && text(time['dateColumn']) ? { column: text(time['dateColumn'])!, interval: text(time['interval']) ?? 'INTERVAL_CUSTOM', start: text(time['startDate']), end: text(time['endDate']) } : null,
    scope: text(body['scope'])?.toLowerCase() ?? 'organization',
    crossFilters: objects(body['crossFilters']).map((c) => ({
      without: text(c['operation'])?.toLowerCase() === 'without', parent: text(c['primaryTableColumn']), object: text(c['relatedTable']) ?? '',
      lookup: text(c['relatedTableJoinColumn']) ?? '', criteria: objects(c['criteriaItems']).map(readCriterion),
    })),
    buckets: objects(body['buckets']).map(readBucket), rowFormulas: objects(body['customDetailFormulas']).map(readFormula),
    summaryFormulas: objects(body['aggregates']).filter((a) => a['isActive'] !== false).map(readFormula),
    sort: sortColumn ? { column: sortColumn, descending: text(body['sortOrder'])?.toLowerCase() === 'desc' } : null,
    rowLimit: number(body['rowLimit']),
    show: { details: flag(body['showDetails'], true), subtotals: flag(body['showSubTotals'], true), grandTotal: flag(body['showGrandTotal'], true), rowCounts: flag(body['showRowCounts'], true) },
    chart: chart && text(chart['chartType']) ? readChart(chart, text(chart['chartType'])!) : null,
    blocks: objects(body['block']).map((b, i) => ({ id: text(objectOf(b['blockInfo'])?.['blockId']) ?? `B${i + 1}`, body: readReport(b) })),
  };
}

export interface DashboardWidget {
  /** The key of its result: the component's own id, or its place in the list. */
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly report: string | null;
  readonly chart: ChartItem;
  /** For each dashboard filter, the column of this widget's report it works on. */
  readonly filterColumns: readonly (string | null)[];
  readonly raw: JsonObject;
  readonly place: { readonly column: number; readonly row: number; readonly width: number; readonly height: number };
}

export interface DashboardFilter {
  readonly name: string;
  readonly options: readonly { readonly label: string; readonly operator: CriterionItem['operator']; readonly values: readonly string[] }[];
}

export interface DashboardBody {
  readonly title: string;
  readonly folder: string | null;
  /** Whose records the numbers are over: a named person's, or those of whoever looks. */
  readonly runAs: 'specified' | 'viewer';
  readonly runningUser: string | null;
  readonly viewerMayChoose: boolean;
  readonly gridColumns: number;
  readonly widgets: readonly DashboardWidget[];
  readonly filters: readonly DashboardFilter[];
}

export function readDashboard(body: JsonObject): DashboardBody {
  const type = text(body['dashboardType']) ?? 'SpecifiedUser';
  return {
    title: text(body['title']) ?? 'New Dashboard', folder: text(body['folder']), runAs: type === 'LoggedInUser' ? 'viewer' : 'specified', runningUser: text(body['runningUser']),
    // `MyTeamUser`: "Let dashboard viewers choose whom they view the dashboard as".
    viewerMayChoose: type === 'MyTeamUser', gridColumns: number(body['gridColumns']) ?? 12,
    widgets: objects(body['dashboardGridComponents']).map((g, i) => {
      const c = objectOf(g['dashboardComponent']) ?? {};
      return {
        id: text(c['id']) ?? text(c['name']) ?? String(i), title: text(c['title']) ?? text(c['header']) ?? '', type: text(c['componentType']) ?? '', report: text(c['report']), raw: c,
        chart: readChart(c, text(c['componentType']) ?? ''), filterColumns: objects(c['dashboardFilterColumns']).map((f) => text(f['column'])),
        place: { column: number(g['columnIndex']) ?? 0, row: number(g['rowIndex']) ?? 0, width: number(g['colSpan']) ?? 1, height: number(g['rowSpan']) ?? 1 },
      };
    }),
    filters: objects(body['dashboardFilters']).map((f) => ({
      name: text(f['name']) ?? '',
      options: objects(f['dashboardFilterOptions']).map((o) => {
        const values = (Array.isArray(o['values']) ? o['values'] : [o['values'] ?? '']).map(String);
        return { operator: (text(o['operator']) ?? 'equals') as CriterionItem['operator'], values, label: text(o['label']) ?? values.join(', ') };
      }),
    })),
  };
}
