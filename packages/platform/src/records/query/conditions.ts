import type { FieldDef, FieldValue, FilterItem, FilterOperator } from '../../contracts.js';
import { asWords, wordOrder } from '../../db/names.js';
import { numberHint, readNumber } from '../../numbers.js';
import { valueType } from '../model.js';
import { addDays, dayIn, parseClock, parseDay, parseInstant, relativeRange, startOfDay, type DayRange } from './dates.js';

export class FilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FilterError';
  }
}

export interface ConditionContext {
  /** Adds a parameter and gives its placeholder with a cast, such as `$3::numeric`. */
  param(value: unknown, type: string): string;
  readonly now: Date;
  readonly timeZone: string;
}

export interface Operand {
  readonly sql: string;
  readonly field: FieldDef;
}

const COMPARE: Partial<Record<FilterOperator, string>> = { lessThan: '<', greaterThan: '>', lessOrEqual: '<=', greaterOrEqual: '>=' };
/** These are the same question with the answer turned round; a blank value counts as "not equal". */
const OPPOSITE: Partial<Record<FilterOperator, FilterOperator>> = { notEqual: 'equals', notContain: 'contains', excludes: 'includes', notIn: 'in' };

/** One filter as SQL. The result may be unknown (null) for a blank value, which a WHERE treats as false. */
export function condition(operand: Operand, filter: FilterItem, ctx: ConditionContext): string {
  const { operator } = filter;
  const type = valueType(operand.field);
  const values = listed(filter, operand.field);
  if (type === 'encryptedstring') throw new FilterError(`"${operand.field.label}" is encrypted and can't be filtered.`);
  if (operator === 'isNull') {
    const wantsBlank = filter.value !== false && String(filter.value).toLowerCase() !== 'false';
    return `${blankable(operand, type)} IS ${wantsBlank ? '' : 'NOT '}NULL`;
  }
  const opposite = OPPOSITE[operator];
  if (opposite) return `NOT COALESCE((${condition(operand, { ...filter, operator: opposite }, ctx)}), false)`;

  const blank = values.length === 0 || values.every((v) => v === null || v === '');
  if (blank) {
    if (type === 'boolean') return `${operand.sql} IS NOT TRUE`;
    return ['equals', 'in', 'includes', 'within'].includes(operator) ? `${blankable(operand, type)} IS NULL` : 'false';
  }
  if (operator === 'in' && values.length > 1 && isText(type) && type !== 'multipicklist' && !values.some((v) => v === null || v === '')) {
    const exact = type === 'reference' || type === 'id';
    const wanted = values.map((v) => (exact ? String(v) : String(v).toLowerCase()));
    return `${exact ? operand.sql : wordOrder(operand.sql)} = ANY(${ctx.param(wanted, 'text[]')})`;
  }
  const parts = values.map((v) => (v === null || v === '' ? `${blankable(operand, type)} IS NULL` : single(operand, type, operator, v, ctx)));
  return parts.length === 1 ? parts[0]! : parts.map((p) => `(${p})`).join(' OR ');
}

function blankable(operand: Operand, type: string): string {
  // Formula text may be '' where the page shows a blank.
  return operand.field.type === 'formula' && isText(type) ? `NULLIF(${operand.sql}, '')` : operand.sql;
}

function isText(type: string): boolean {
  return !['boolean', 'currency', 'double', 'int', 'percent', 'date', 'datetime', 'time', 'location'].includes(type);
}

/**
 * The values of a filter. In a list view a comma separates several values ("Paris, Berlin"), quotes keep one
 * together, and a picklist value that has a comma itself is recognised. Numbers need a space after such a comma. `literal` filters and lists are taken as they are.
 */
function listed(filter: FilterItem, field: FieldDef): readonly FieldValue[] {
  const values = splitValues(filter, field);
  // The whole text, which stands in front of its pieces, is no value that anybody counts.
  const pieces = values.length - (values.length > 1 && values[0] === String(filter.value).trim() ? 1 : 0);
  if (values !== filter.value && pieces > MOST_VALUES) throw new FilterError(`The filter on ${field.label} has too many values: at most ${MOST_VALUES.toLocaleString('en-US')}, with a comma between them.`);
  return values;
}

/** More than anybody types into a filter. Each is a condition of its own in the query. */
const MOST_VALUES = 1000;

function splitValues(filter: FilterItem, field: FieldDef): readonly FieldValue[] {
  const { value } = filter;
  if (Array.isArray(value)) return value as readonly FieldValue[];
  const one = value as FieldValue;
  if (typeof one !== 'string' || !one.includes(',') || filter.literal || ['in', 'notIn'].includes(filter.operator)) return [one];
  const type = valueType(field);
  if (['date', 'datetime', 'time', 'boolean'].includes(type)) return splitList(one);
  if (['currency', 'double', 'int', 'percent'].includes(type)) {
    // Between two digits a comma belongs to the number. One that separates two numbers has a space behind it.
    return one.includes('"') ? splitList(one) : one.split(/,(?!\d)/).map((part) => part.trim()).filter((part) => part !== '');
  }
  const known = new Set(field.picklist?.flatMap((p) => [p.value.toLowerCase(), p.label.toLowerCase()]));
  if (known.has(one.trim().toLowerCase())) return [one.trim()];
  const parts = splitList(one);
  if (known.size === 0) {
    // "Example & Sons, Inc." may also be meant whole, by a caller that knows nothing of lists.
    return filter.operator === 'equals' || filter.operator === 'notEqual' ? [one.trim(), ...parts] : parts;
  }
  return joinKnown(parts, known);
}

function splitList(text: string): string[] {
  const parts: string[] = [];
  for (const match of text.matchAll(/\s*(?:"((?:[^"]|"")*)"|([^,]*))\s*(?:,|$)/g)) {
    const part = match[1] !== undefined ? match[1].replaceAll('""', '"') : (match[2] ?? '').trim();
    if (part !== '') parts.push(part);
  }
  return parts;
}

/** Puts pieces back together that a comma inside a picklist value split: `Reached`, `call again`. */
function joinKnown(parts: readonly string[], known: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const most = Math.max(...[...known].map((value) => value.split(',').length));
  for (let i = 0; i < parts.length;) {
    let end = Math.min(parts.length, i + most);
    while (end > i + 1 && !known.has(parts.slice(i, end).join(', ').toLowerCase())) end--;
    out.push(parts.slice(i, end).join(', '));
    i = end;
  }
  return out;
}

export function likeText(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

function single(operand: Operand, type: string, operator: FilterOperator, value: Exclude<FieldValue, null>, ctx: ConditionContext): string {
  const { sql, field } = operand;
  const refuse = (): never => { throw new FilterError(`"${field.label}" can't be filtered with this operator.`); };
  if (type === 'boolean') {
    const truth = ['true', '1', 'yes'].includes(String(value).toLowerCase());
    return operator === 'equals' || operator === 'in' ? `${sql} IS ${truth ? '' : 'NOT '}TRUE` : refuse();
  }
  if (type === 'multipicklist') return multi(operand, operator, String(value), ctx) ?? refuse();
  if (type === 'date' || type === 'datetime') return dateCondition(operand, type, operator, String(value), ctx) ?? refuse();

  if (operator === 'contains' || operator === 'startsWith' || operator === 'endsWith') {
    const pattern = `${operator === 'startsWith' ? '' : '%'}${likeText(String(value))}${operator === 'endsWith' ? '' : '%'}`;
    return `${asWords(isText(type) ? sql : `(${sql})::text`)} ILIKE ${ctx.param(pattern, 'text')}`;
  }
  const compare = COMPARE[operator] ?? (['equals', 'in', 'includes', 'within'].includes(operator) ? '=' : refuse());
  if (['currency', 'double', 'int', 'percent'].includes(type)) {
    const number = typeof value === 'number' ? value : readNumber(String(value), { percent: true });
    if (number === null) {
      const hint = numberHint(String(value), { percent: true });
      throw new FilterError(`"${value}" is not a number. ${hint ? `${hint}. ` : ''}Check the filter on ${field.label}.`);
    }
    return `${sql} ${compare} ${ctx.param(number, 'numeric')}`;
  }
  if (type === 'time') {
    const clock = parseClock(String(value));
    if (clock === null) throw new FilterError(`"${value}" is not a time. Check the filter on ${field.label}.`);
    return `${sql} ${compare} ${ctx.param(new Date(clock).toISOString().slice(11, 23), 'time')}`;
  }
  if (type === 'reference' || type === 'id') return `${sql} ${compare} ${ctx.param(String(value), 'text')}`;
  return `${wordOrder(sql)} ${compare} ${wordOrder(ctx.param(String(value), 'text'))}`;
}

/** `A;B` asks for both at once; a comma or a list gives alternatives. */
function multi(operand: Operand, operator: FilterOperator, value: string, ctx: ConditionContext): string | null {
  const parts = value.split(';').map((p) => p.trim()).filter((p) => p !== '');
  const has = (part: string): string => `strpos(';' || ${wordOrder(operand.sql)} || ';', ${wordOrder(ctx.param(`;${part};`, 'text'))}) > 0`;
  if (operator === 'includes' || operator === 'in') return parts.map(has).join(' AND ');
  if (operator === 'contains') return `${asWords(operand.sql)} ILIKE ${ctx.param(`%${likeText(value)}%`, 'text')}`;
  if (operator === 'startsWith') return `${asWords(operand.sql)} ILIKE ${ctx.param(`${likeText(value)}%`, 'text')}`;
  if (operator !== 'equals') return null;
  const wanted = operand.field.picklist ? [...parts].sort((a, b) => place(operand.field, a) - place(operand.field, b)) : parts;
  return `${wordOrder(operand.sql)} = ${wordOrder(ctx.param(wanted.join(';'), 'text'))}`;
}

function place(field: FieldDef, value: string): number {
  return field.picklist!.findIndex((p) => p.value.toLowerCase() === value.toLowerCase());
}

/** A day is a whole day in the person's time zone, so "equals TODAY" on a date/time means "at any time today". */
function dateCondition(operand: Operand, type: 'date' | 'datetime', operator: FilterOperator, value: string, ctx: ConditionContext): string | null {
  const { sql, field } = operand;
  const today = dayIn(ctx.now, ctx.timeZone);
  const day = parseDay(value);
  const range: DayRange | null = day ? { from: day, to: addDays(day, 1) } : relativeRange(value, today);
  if (!range) {
    const instant = parseInstant(value, ctx.timeZone);
    if (!instant) throw new FilterError(`"${value}" is not a date. Check the filter on ${field.label}.`);
    if (type === 'date') return dateCondition(operand, type, operator, dayIn(instant, ctx.timeZone), ctx);
    const compare = COMPARE[operator] ?? (['equals', 'in', 'within'].includes(operator) ? '=' : null);
    return compare && `${sql} ${compare} ${ctx.param(instant.toISOString(), 'timestamptz')}`;
  }
  const edge = (at: string): string => type === 'date' ? ctx.param(at, 'date') : ctx.param(startOfDay(at, ctx.timeZone).toISOString(), 'timestamptz');
  switch (operator) {
    case 'equals': case 'within': case 'in': return `${sql} >= ${edge(range.from)} AND ${sql} < ${edge(range.to)}`;
    case 'lessThan': return `${sql} < ${edge(range.from)}`;
    case 'lessOrEqual': return `${sql} < ${edge(range.to)}`;
    case 'greaterThan': return `${sql} >= ${edge(range.to)}`;
    case 'greaterOrEqual': return `${sql} >= ${edge(range.from)}`;
    default: return null;
  }
}
