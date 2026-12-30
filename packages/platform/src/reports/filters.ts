import type { FieldDef, FilterOperator } from '../contracts.js';
import { wordOrder } from '../db/names.js';
import { mayRead, mayReadPath } from '../records/access.js';
import { targetsOf, UnknownNameError, valueType } from '../records/model.js';
import { condition, type ConditionContext, type Operand } from '../records/query/conditions.js';
import { dayIn, parseDay, relativeRange, type DayRange } from '../records/query/dates.js';
import { Select } from '../records/query/select.js';
import type { CriterionItem, CrossFilterItem, ReportBody } from './body.js';
import { ReportError } from './errors.js';
import { isDate, isNumeric, type ReportField, type ReportFields } from './fields.js';
import type { RowSource } from './rows.js';

/** One condition on the rows. `fields` must be given to `need` before `sql` is read. */
export interface Clause {
  readonly fields: readonly ReportField[];
  sql(source: RowSource): string;
}

const OPERATORS: ReadonlySet<string> = new Set([
  'equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith', 'endsWith', 'includes', 'excludes', 'isNull', 'in', 'notIn', 'between',
]);
const COMPARED: Partial<Record<string, string>> = { equals: '=', lessThan: '<', greaterThan: '>', lessOrEqual: '<=', greaterOrEqual: '>=' };

export function conditionsOf({ fields }: { readonly fields: ReportFields }, source: RowSource): ConditionContext {
  return { now: fields.ctx.now, timeZone: fields.ctx.user.timeZone, param: (value, type) => `${source.params.add(value)}::${type}` };
}

export function criterion(fields: ReportFields, item: CriterionItem): Clause {
  if (!OPERATORS.has(item.operator)) throw new ReportError('INVALID', `"${item.operator}" is not a filter operator.`);
  const field = fields.find(item.column);
  if (item.columnToColumn) return columnToColumn(fields, field, item);
  const byName = field.namePath !== null && !isId(fields, field.def, item.value);
  return {
    fields: [field],
    sql: (source) => {
      const stored = source.operand(field);
      // A person writes "Lead Owner equals Olive Owner"; the record holds an id.
      const operand: Operand = byName ? { sql: source.nameOf(field)!, field: asName(field.def) } : stored;
      return compare(operand, item, conditionsOf({ fields }, source));
    },
  };
}

const asName = (def: FieldDef): FieldDef => ({ ...def, type: 'string', picklist: undefined });

function compare(operand: Operand, item: CriterionItem, ctx: ConditionContext): string {
  const one = (operator: FilterOperator, value: CriterionItem['value']): string => condition(operand, { field: '', operator, value }, ctx);
  if (item.operator !== 'between') return one(item.operator, item.value);
  // With more than one comma the two values are parted by the one that has a space behind it: "1,000, 3,000".
  const written = String(item.value);
  const parted = written.split(/,\s+/).length === 2 ? written.split(/,\s+/) : written.split(',');
  const [from, to, more] = Array.isArray(item.value) ? item.value as readonly string[] : parted.map((v) => v.trim());
  if (from === undefined || to === undefined || more !== undefined) throw new ReportError('INVALID', '"Between" needs two values.');
  return `(${one('greaterOrEqual', from)}) AND (${one('lessOrEqual', to)})`;
}

function isId(fields: ReportFields, def: FieldDef, value: CriterionItem['value']): boolean {
  const prefixes = targetsOf(fields.schema.model, def).map((o) => o.def.keyPrefix);
  const values = (Array.isArray(value) ? value : [value]) as readonly string[];
  return values.every((v) => v === '' || (/^[a-zA-Z0-9]{18}$/.test(v) && prefixes.includes(v.slice(0, 3))));
}

/** Field-to-field filters: "Close Date greater than Created Date". */
function columnToColumn(fields: ReportFields, left: ReportField, item: CriterionItem): Clause {
  const right = fields.find(String(item.value));
  const kind = (f: ReportField): string => (isNumeric(f.def) ? 'number' : isDate(f.def) ? 'date' : valueType(f.def) === 'boolean' ? 'boolean' : 'text');
  if (kind(left) !== kind(right)) throw new ReportError('INVALID', `${left.label} can't be compared with ${right.label}: they are different kinds of field.`);
  const operator = item.operator === 'notEqual' ? '=' : COMPARED[item.operator];
  if (!operator) throw new ReportError('INVALID', `Two fields can't be compared with "${item.operator}".`);
  return {
    fields: [left, right],
    sql: (source) => {
      const mixed = kind(left) === 'date' && valueType(left.def) !== valueType(right.def);
      const side = (f: ReportField): string => {
        const { sql } = source.operand(f);
        if (kind(f) === 'text') return wordOrder(sql);
        return mixed && valueType(f.def) === 'datetime' ? `(${sql} AT TIME ZONE ${source.params.add(source.timeZone)}::text)::date` : sql;
      };
      const sql = `${side(left)} ${operator} ${side(right)}`;
      return item.operator === 'notEqual' ? `NOT COALESCE(${sql}, false)` : sql;
    },
  };
}

/** "Show Me". There is one person, so "my team's" are all. */
export function scopeClause(fields: ReportFields, scope: string): Clause | null {
  if (scope !== 'user' && scope !== 'mine') return null;
  const { base } = fields.schema;
  if (!base.object.byName.has('ownerid')) return null;
  const owner = fields.find(`${base.name}$OwnerId`);
  return { fields: [owner], sql: (source) => `${source.operand(owner).sql} = ${source.params.add(fields.ctx.user.id)}::text` };
}

/** Records of an object the type is about: a call whose lead is gone, or that belongs to a contact, is no lead's call. */
export function requiredClauses(fields: ReportFields): Clause[] {
  const { schema } = fields;
  return schema.ups.filter((u) => u.required).map((up) => {
    const id = fields.find(`${schema.base.name}$${up.relationship}.Id`);
    return { fields: [id], sql: (source) => `left(${source.operand(id).sql}, 3) = ${source.params.add(up.object.def.keyPrefix)}::text` };
  });
}

/** The names of the ranges of the standard date filter, as the first and the last part of each. */
const INTERVALS: Readonly<Record<string, readonly [first: string, last: string]>> = {
  TODAY: ['TODAY', 'TODAY'], YESTERDAY: ['YESTERDAY', 'YESTERDAY'], TOMORROW: ['TOMORROW', 'TOMORROW'],
  // The day itself counts as one of the seven.
  LAST7: ['LAST_N_DAYS:6', 'TODAY'], LAST30: ['LAST_N_DAYS:29', 'TODAY'], LAST60: ['LAST_N_DAYS:59', 'TODAY'], LAST90: ['LAST_N_DAYS:89', 'TODAY'], LAST120: ['LAST_N_DAYS:119', 'TODAY'],
  NEXT7: ['TOMORROW', 'NEXT_N_DAYS:7'], NEXT30: ['TOMORROW', 'NEXT_N_DAYS:30'], NEXT60: ['TOMORROW', 'NEXT_N_DAYS:60'], NEXT90: ['TOMORROW', 'NEXT_N_DAYS:90'], NEXT120: ['TOMORROW', 'NEXT_N_DAYS:120'],
  LASTWEEK: ['LAST_WEEK', 'LAST_WEEK'], THISWEEK: ['THIS_WEEK', 'THIS_WEEK'], NEXTWEEK: ['NEXT_WEEK', 'NEXT_WEEK'],
  LASTMONTH: ['LAST_MONTH', 'LAST_MONTH'], THISMONTH: ['THIS_MONTH', 'THIS_MONTH'], NEXTMONTH: ['NEXT_MONTH', 'NEXT_MONTH'],
  LASTTHISMONTH: ['LAST_MONTH', 'THIS_MONTH'], THISNEXTMONTH: ['THIS_MONTH', 'NEXT_MONTH'],
  CURRENTQ: ['THIS_QUARTER', 'THIS_QUARTER'], CURNEXTQ: ['THIS_QUARTER', 'NEXT_QUARTER'], CURPREVQ: ['LAST_QUARTER', 'THIS_QUARTER'], NEXTQ: ['NEXT_QUARTER', 'NEXT_QUARTER'],
  PREVQ: ['LAST_QUARTER', 'LAST_QUARTER'], CURNEXT3Q: ['THIS_QUARTER', 'NEXT_N_QUARTERS:3'],
  CURY: ['THIS_YEAR', 'THIS_YEAR'], PREVY: ['LAST_YEAR', 'LAST_YEAR'], PREV2Y: ['LAST_N_YEARS:2', 'LAST_YEAR'], AGO2Y: ['N_YEARS_AGO:2', 'N_YEARS_AGO:2'], NEXTY: ['NEXT_YEAR', 'NEXT_YEAR'],
  PREVCURY: ['LAST_YEAR', 'THIS_YEAR'], PREVCUR2Y: ['LAST_N_YEARS:2', 'THIS_YEAR'], CURNEXTY: ['THIS_YEAR', 'NEXT_YEAR'],
  // Fiscal quarters and years are calendar ones.
  CURRENT: ['THIS_QUARTER', 'THIS_QUARTER'], CURNEXT1: ['THIS_QUARTER', 'NEXT_QUARTER'], CURPREV1: ['LAST_QUARTER', 'THIS_QUARTER'], NEXT1: ['NEXT_QUARTER', 'NEXT_QUARTER'],
  PREV1: ['LAST_QUARTER', 'LAST_QUARTER'], CURNEXT3: ['THIS_QUARTER', 'NEXT_N_QUARTERS:3'],
  CURFY: ['THIS_YEAR', 'THIS_YEAR'], PREVFY: ['LAST_YEAR', 'LAST_YEAR'], PREV2FY: ['LAST_N_YEARS:2', 'LAST_YEAR'], AGO2FY: ['N_YEARS_AGO:2', 'N_YEARS_AGO:2'], NEXTFY: ['NEXT_YEAR', 'NEXT_YEAR'],
  PREVCURFY: ['LAST_YEAR', 'THIS_YEAR'], PREVCUR2FY: ['LAST_N_YEARS:2', 'THIS_YEAR'], CURNEXTFY: ['THIS_YEAR', 'NEXT_YEAR'],
};
export const TIME_INTERVALS: readonly string[] = ['INTERVAL_CUSTOM', ...Object.keys(INTERVALS).map((k) => `INTERVAL_${k}`)];

/** The days of the standard date filter; an open end is null, "All Time" is null altogether. */
export function timeRange(frame: NonNullable<ReportBody['timeFrame']>, today: string): { readonly from: string | null; readonly to: string | null } | null {
  const name = frame.interval.toUpperCase().replace(/^INTERVAL_/, '');
  if (name === 'CUSTOM') {
    const edge = (value: string | null): string | null => {
      if (value === null) return null;
      const day = parseDay(value) ?? relativeRange(value, today)?.from;
      if (!day) throw new ReportError('INVALID', `"${value}" is not a date. Check the date filter.`);
      return day;
    };
    const [from, last] = [edge(frame.start), edge(frame.end)];
    return from === null && last === null ? null : { from, to: last === null ? null : relativeRange('TOMORROW', last)!.from };
  }
  const known = INTERVALS[name];
  const range = (relative: string): DayRange | null => relativeRange(relative, today);
  const [first, last] = known ? [range(known[0]), range(known[1])] : [range(frame.interval), range(frame.interval)];
  if (!first || !last) throw new ReportError('INVALID', `"${frame.interval}" is not a date range.`);
  return { from: first.from, to: last.to };
}

export function timeClause(fields: ReportFields, frame: ReportBody['timeFrame']): Clause | null {
  if (!frame) return null;
  const field = fields.find(frame.column);
  if (!isDate(field.def)) throw new ReportError('INVALID', `${field.label} is not a date, so it can't be the date filter.`);
  const range = timeRange(frame, dayIn(fields.ctx.now, fields.ctx.user.timeZone));
  if (!range) return null;
  return {
    fields: [field],
    sql: (source) => {
      const ctx = conditionsOf({ fields }, source);
      const edge = (operator: FilterOperator, value: string | null): string[] => (value === null ? [] : [condition(source.operand(field), { field: '', operator, value }, ctx)]);
      return [...edge('greaterOrEqual', range.from), ...edge('lessThan', range.to)].join(' AND ');
    },
  };
}

/** "Leads with (or without) tasks whose …". */
export function crossClause(fields: ReportFields, item: CrossFilterItem, index: number): Clause {
  const { model, base } = { model: fields.schema.model, base: fields.schema.base };
  const parent = fields.find(item.parent ?? `${base.name}$Id`);
  const child = model.find(item.object);
  const lookup = child?.byName.get(item.lookup.toLowerCase());
  if (child && !fields.schema.mayShow(child)) throw new ReportError('INVALID', `There are no reports about ${child.def.labelPlural}.`);
  if (!child || lookup?.type !== 'reference' || !mayRead(fields.ctx, lookup)) throw new ReportError('INVALID', `The cross filter needs an object and its lookup; "${item.object}.${item.lookup}" is not one.`);
  return {
    fields: [parent],
    sql: (source) => {
      const select = new Select(model, child, fields.ctx, fields.options, source.params, `x${index}`);
      const columns = item.criteria.map(({ column, value }): { readonly path: string; readonly byName: boolean } => {
        const def = select.use(column);
        if (!mayReadPath(model, child, fields.ctx, column, def)) throw new UnknownNameError('INVALID_FIELD', `There is no field "${column}" on ${child.def.label}.`);
        const name = valueType(def) === 'reference' && !isId(fields, def, value) ? fields.namePath(child, column, def) : null;
        if (name !== null) select.use(name);
        return { path: name ?? column, byName: name !== null };
      });
      const ctx = conditionsOf({ fields }, source);
      const operandOf = ({ path, byName }: (typeof columns)[number]): Operand => {
        const operand = select.operand(path);
        return byName ? { ...operand, field: asName(operand.field) } : operand;
      };
      const own = item.criteria.map((c, i) => ` AND COALESCE((${compare(operandOf(columns[i]!), c, ctx)}), false)`).join('');
      const link = select.operand(lookup.name).sql;
      return `${item.without ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${select.from()} WHERE ${link} = ${source.operand(parent).sql} AND NOT ${select.alias}.isdeleted${own})`;
    },
  };
}
