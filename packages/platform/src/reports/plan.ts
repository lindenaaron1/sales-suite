import type { Db, RunContext } from '../contracts.js';
import type { FormulaOptions } from '../records/formula.js';
import { valueType } from '../records/model.js';
import { applyLogic } from '../records/query/logic.js';
import { GRANULARITIES, type ChartItem, type CriterionItem, type Granularity, type GroupingItem, type ReportBody } from './body.js';
import { ReportError, type Problems } from './errors.js';
import { isDate, ReportFields, type ReportField } from './fields.js';
import { criterion, crossClause, requiredClauses, scopeClause, timeClause, type Clause } from './filters.js';
import { groupingSql, type Grouping } from './groupings.js';
import { Measures, ROW_COUNT, type Measure } from './measures.js';
import { RowSource, type RowSort } from './rows.js';
import type { ReportSchema } from './schema.js';
import { SummaryFormula, type MeasureFinder } from './summary-formulas.js';

/** The limits, by what they limit. */
export const DESIGN_LIMITS = { down: 3, matrixDown: 2, across: 2, buckets: 5, bucketValues: 20, crossFilters: 3, crossFilterCriteria: 5, criteria: 20, summaryFormulas: 5, blocks: 5, columns: 100 } as const;

export type ReportFormat = 'TABULAR' | 'SUMMARY' | 'MATRIX' | 'JOINED';
export type ShownValue = Measure | SummaryFormula;

export interface ChartPlan {
  readonly item: ChartItem;
  readonly groupings: readonly Grouping[];
  readonly values: readonly ShownValue[];
}

/** A report that was checked and is ready to become SQL. */
export interface ReportPlan {
  /** Where its statements run; an export gives it a new transaction for each part. */
  readonly db: Db;
  readonly body: ReportBody;
  readonly schema: ReportSchema;
  readonly fields: ReportFields;
  readonly format: ReportFormat;
  readonly columns: readonly ReportField[];
  readonly down: readonly Grouping[];
  readonly across: readonly Grouping[];
  readonly measures: Measures;
  readonly find: MeasureFinder;
  /** What each group shows: the summaries of its columns, the summary formulas, and the record count last. */
  readonly shown: readonly ShownValue[];
  readonly sort: RowSort | null;
  /** Set for reports without groups only. */
  readonly rowLimit: number | null;
  readonly chart: ChartPlan | null;
  /** Announces what the filters use. */
  need(source: RowSource): void;
  where(source: RowSource): string;
}

export interface PlanInput {
  readonly ctx: RunContext;
  readonly schema: ReportSchema;
  readonly options: FormulaOptions;
  readonly body: ReportBody;
  /** On top of the saved filters: a dashboard's. */
  readonly extra?: readonly CriterionItem[];
  /** Where the body stands in a bigger one, in front of the places of its problems. */
  readonly path?: string;
}

const present = <T>(list: readonly (T | null)[]): T[] => list.filter((v): v is T => v !== null);

/** Turns a body into a plan and writes everything that is wrong with it into `problems`. Parts with an error are left out. */
export function planReport({ ctx, schema, options, body, extra = [], path = '' }: PlanInput, problems: Problems): ReportPlan {
  const at = (place: string): string => `${path}${place}`;
  const fields = new ReportFields(schema, ctx, options, body);
  fields.check(problems, path);
  checkLimits(body, problems, at);

  const columns: ReportField[] = [];
  const measures = new Measures();
  const shown: ShownValue[] = [];
  body.columns.forEach((item, i) => {
    // A shared report still opens for someone who may not see one of its columns.
    if (!fields.has(item.field) && fields.isHidden(item.field)) return problems.warn(at(`columns[${i}]`), 'A column of this report is left out because you may not see it.');
    const field = problems.try(at(`columns[${i}]`), () => fields.find(item.field));
    if (!field) return;
    if (columns.some((c) => c.key === field.key)) problems.warn(at(`columns[${i}]`), `${field.label} is in the report twice; it is shown once.`);
    else columns.push(field);
    for (const aggregate of item.aggregateTypes) {
      const measure = problems.try(at(`columns[${i}].aggregateTypes`), () => measures.add(field, aggregate));
      if (measure && measure !== ROW_COUNT && !shown.includes(measure)) shown.push(measure);
    }
  });

  const groupings = (items: readonly GroupingItem[], key: string): Grouping[] => present(items.map((g, i) => problems.try(at(`${key}[${i}]`), () => makeGrouping(g, fields, measures))));
  const down = groupings(body.down, 'groupingsDown');
  const across = groupings(body.across, 'groupingsAcross');
  if (body.across.length > 0 && body.down.length === 0) problems.error(at('groupingsAcross'), 'Group the rows, too: a matrix report needs a row group and a column group.');
  const keys = [...down, ...across].map((g) => `${g.field.key}|${g.granularity}`);
  if (new Set(keys).size < keys.length) problems.error(at('groupingsDown'), 'The report is grouped by the same field twice.');

  const find: MeasureFinder = (block, column, aggregate) => {
    if (block !== null) return null;
    if (column === null) return ROW_COUNT;
    return fields.has(column) ? measures.add(fields.find(column), aggregate) : null;
  };
  const formulas = present(body.summaryFormulas.map((item, i) => (item.crossBlock ? null : problems.try(at(`aggregates[${i}]`), () => new SummaryFormula(item, find, down, across)))));
  shown.push(...formulas, ROW_COUNT);

  const located = (place: string, work: () => Clause | null): { place: string; clause: Clause }[] => {
    const clause = problems.try(at(place), work);
    return clause ? [{ place: at(place), clause }] : [];
  };
  const clauses = [
    ...(problems.try(at('reportType'), () => requiredClauses(fields)) ?? []).map((clause) => ({ place: at('reportType'), clause })),
    ...located('scope', () => scopeClause(fields, body.scope)), ...located('timeFrameFilter', () => timeClause(fields, body.timeFrame)),
    ...body.crossFilters.flatMap((c, i) => located(`crossFilters[${i}]`, () => crossClause(fields, c, i))), ...extra.flatMap((c) => located('dashboardFilters', () => criterion(fields, c))),
  ];
  // A filter that is wrong keeps its number, so that the logic is still read right.
  const criteria = body.criteria.map((c, i) => located(`filter.criteriaItems[${i}]`, () => criterion(fields, c))[0] ?? null);
  const everything = [...clauses, ...present(criteria)];

  const grouped = body.down.length + body.across.length > 0;
  if (body.rowLimit !== null && grouped) problems.warn(at('rowLimit'), 'The row limit works only in a report without groups, so it is not used.');
  const sortField = body.sort && problems.try(at('sortColumn'), () => fields.find(body.sort!.column));
  const plan: ReportPlan = {
    db: ctx.db, body, schema, fields, columns, down, across, measures, find, shown, format: across.length > 0 ? 'MATRIX' : down.length > 0 ? 'SUMMARY' : 'TABULAR',
    sort: sortField ? { field: sortField, descending: body.sort!.descending } : null, rowLimit: grouped || body.rowLimit === null ? null : Math.max(1, Math.trunc(body.rowLimit)),
    chart: body.chart && problems.try(at('chart'), () => chartPlan(body.chart!, { fields, measures, find, shown, reportGroupings: [...down, ...across], anyField: false })),
    need: (source) => everything.forEach(({ clause }) => clause.fields.forEach((f) => source.need(f))),
    where: (source) => [
      'NOT t.isdeleted', ...clauses.map(({ clause }) => `(${clause.sql(source)})`),
      ...(criteria.length > 0 ? [`(${applyLogic(body.logic, criteria.map((c) => c?.clause.sql(source) ?? 'true'))})`] : []),
    ].join(' AND '),
  };
  probe(plan, everything, problems, at);
  return plan;
}

/** Writes the SQL of every part once without running it: a wrong date or number in a filter shows only then. */
function probe(plan: ReportPlan, clauses: readonly { readonly place: string; readonly clause: Clause }[], problems: Problems, at: (place: string) => string): void {
  const write = (place: string, uses: readonly ReportField[], sql: (source: RowSource) => unknown): void => {
    problems.try(place, () => {
      const source = new RowSource(plan.fields);
      uses.forEach((f) => source.need(f));
      return sql(source) ?? null;
    });
  };
  for (const { place, clause } of clauses) write(place, clause.fields, (s) => clause.sql(s));
  plan.columns.forEach((c, i) => write(at(`columns[${i}]`), [c], (s) => s.operand(c)));
  [...plan.down, ...plan.across].forEach((g) => write(at('groupingsDown'), [g.field], (s) => groupingSql(s, g)));
  if (plan.body.criteria.length > 0) problems.try(at('filter.booleanFilter'), () => applyLogic(plan.body.logic, plan.body.criteria.map(() => 'true')));
}

function checkLimits(body: ReportBody, problems: Problems, at: (place: string) => string): void {
  const most = (count: number, limit: number, place: string, what: string): void => {
    if (count > limit) problems.error(at(place), `A report can have at most ${limit} ${what}; this one has ${count}.`);
  };
  const isMatrix = body.across.length > 0;
  most(body.down.length, isMatrix ? DESIGN_LIMITS.matrixDown : DESIGN_LIMITS.down, 'groupingsDown', 'row groups');
  most(body.across.length, DESIGN_LIMITS.across, 'groupingsAcross', 'column groups');
  most(body.columns.length, DESIGN_LIMITS.columns, 'columns', 'columns');
  most(body.criteria.length, DESIGN_LIMITS.criteria, 'filter', 'field filters');
  most(body.crossFilters.length, DESIGN_LIMITS.crossFilters, 'crossFilters', 'cross filters');
  body.crossFilters.forEach((c, i) => most(c.criteria.length, DESIGN_LIMITS.crossFilterCriteria, `crossFilters[${i}]`, 'filters inside a cross filter'));
  most(body.buckets.length, DESIGN_LIMITS.buckets, 'buckets', 'bucket columns');
  body.buckets.forEach((b, i) => most(b.values.length, DESIGN_LIMITS.bucketValues, `buckets[${i}]`, 'buckets in a bucket column'));
  most(body.summaryFormulas.length, DESIGN_LIMITS.summaryFormulas, 'aggregates', 'summary formulas');
  const names = [...body.buckets, ...body.rowFormulas, ...body.summaryFormulas].map((n) => n.name.toLowerCase());
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) problems.error(at('aggregates'), `Two formulas or buckets have the same name, "${twice}".`);
}

export const NOT_GROUPED: ReadonlySet<string> = new Set(['longtextarea', 'richtext', 'encryptedstring', 'address', 'location']);

export function makeGrouping(item: GroupingItem, fields: ReportFields, measures: Measures): Grouping {
  const field = fields.find(item.field);
  if (NOT_GROUPED.has(valueType(field.def))) throw new ReportError('INVALID', `The report can't be grouped by ${field.label}: it is a long text, an address, a place or encrypted.`);
  if (item.granularity !== null && !(GRANULARITIES as readonly string[]).includes(item.granularity)) throw new ReportError('INVALID', `"${item.granularity}" is not a way to group dates.`);
  const sortBy = item.sortBy && measures.add(item.sortBy.column === null ? null : fields.find(item.sortBy.column), item.sortBy.aggregate);
  return { field, descending: item.descending, sortBy, granularity: isDate(field.def) ? (item.granularity as Granularity | null) ?? 'Day' : null };
}

export interface ChartParts {
  readonly fields: ReportFields;
  readonly measures: Measures;
  readonly find: MeasureFinder;
  readonly shown: readonly ShownValue[];
  readonly reportGroupings: readonly Grouping[];
  /** A dashboard may group by any column of the report; a report's own chart only by its groups. */
  readonly anyField: boolean;
}

const WITHOUT_GROUPS = /^(metric|gauge|table|flextable|text|image)/i;

/** What a chart shows: by which groups, and which numbers. */
export function chartPlan(item: ChartItem, { fields, measures, find, shown, reportGroupings, anyField }: ChartParts): ChartPlan {
  const plain = { descending: false, granularity: null, sortBy: null };
  const groupings = item.groupings.map((name) => {
    const { key, label } = fields.find(name);
    const own = reportGroupings.find((g) => g.field.key === key);
    if (!own && !anyField) throw new ReportError('INVALID', `The chart shows ${label}, but the report is not grouped by it.`);
    return own ?? makeGrouping({ field: name, ...plain }, fields, measures);
  });
  const needsGroups = !WITHOUT_GROUPS.test(item.type);
  if (needsGroups && groupings.length === 0) {
    if (reportGroupings.length === 0) throw new ReportError('INVALID', 'Group the report first: a chart shows one bar, slice or point for each group.');
    groupings.push(reportGroupings[0]!);
  }
  const used = groupings.slice(0, 2);
  const values = item.summaries.map(({ column, aggregate }): ShownValue => {
    const formula = shown.find((s): s is SummaryFormula => s instanceof SummaryFormula && s.name.toLowerCase() === column?.toLowerCase());
    // The chart's groups may differ from the report's, and a formula counts its levels by them.
    if (formula) return new SummaryFormula({ ...formula.item, down: null, across: null }, find, used, []);
    return measures.add(column === null ? null : fields.find(column), aggregate);
  });
  return { item, groupings: used, values: values.length > 0 ? values : [ROW_COUNT] };
}
