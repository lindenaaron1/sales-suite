import type { FieldValue } from '../contracts.js';
import { numberHint, readNumber } from '../numbers.js';
import { instantOf as instantIn } from '../records/query/dates.js';
import type { AssignmentOperator, FlowOperator } from './metadata.js';
import { isCounted, isRecord, type FlowRecord, type FlowValue, type ScalarType, type ValueType } from './types.js';

const NUMBERS = new Set<string>(['double', 'int', 'currency', 'percent']);

export function isNumberType(type: string): boolean {
  return NUMBERS.has(type);
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** The calendar day of an instant in a time zone, `YYYY-MM-DD`. */
export function dayIn(instant: Date, timeZone: string): string {
  let format = dayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormats.set(timeZone, format);
  }
  return format.format(instant);
}

/** The instant a day starts in a time zone. */
export const startOfDay = (day: string, timeZone: string): Date => instantIn(Date.parse(`${day}T00:00:00Z`), timeZone);

const US_TIME = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?)?$/i;
const PLAIN_TIME = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?))?$/;
/**
 * A date or time written without a time zone, as a text shows it (12/31/2026 9:00 AM), in milliseconds as if it were UTC.
 * Null when it names its zone or is none of these: `new Date` would read it by the clock of the server, not of the person.
 * A day or a time that no calendar and no clock has, such as February 30, is refused: it must not become another one.
 */
function wallTime(text: string): number | null {
  const plain = PLAIN_TIME.exec(text);
  if (plain) {
    const at = Date.parse(`${plain[1]}T${plain[2] ?? '00:00'}Z`);
    if (Number.isNaN(at) || !isRealDay(plain[1]!)) throw new NotADate(text);
    return at;
  }
  const us = US_TIME.exec(text);
  if (!us) return null;
  const [hours, minute, second] = [us[4] ?? 0, us[5] ?? 0, us[6] ?? 0].map(Number) as [number, number, number];
  const half = us[7]?.toUpperCase();
  const hour = half ? (hours % 12) + (half === 'PM' ? 12 : 0) : hours;
  const day = `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  if (!isRealDay(day) || minute > 59 || second > 59 || (half ? hours < 1 || hours > 12 : hours > 23)) throw new NotADate(text);
  return Date.parse(`${day}T00:00:00Z`) + ((hour * 60 + minute) * 60 + second) * 1000;
}
/** `Date.parse` lets February 30 run on into March. */
const isRealDay = (day: string): boolean => {
  const at = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === day;
};

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) + Math.trunc(days) * 86_400_000).toISOString().slice(0, 10);
}

export function roundTo(value: number, scale: number | undefined): number {
  if (scale === undefined || Number.isInteger(value)) return value;
  const text = `${Math.abs(value)}e${scale}`;
  const rounded = Number(`${Math.round(Number(text))}e-${scale}`);
  return Number.isNaN(rounded) ? value : value < 0 ? -rounded : rounded;
}

/** A text that was to become a date or a time and is none. */
export class NotADate extends Error {
  constructor(text: string) {
    super(`"${text}" is not a date.`);
    this.name = 'NotADate';
  }
}

/** A text that was to become a number and is written so that the program would read another one. */
export class NotANumber extends Error {
  constructor(text: string, readonly hint: string) {
    super(`"${text}" is not a number. ${hint}.`);
    this.name = 'NotANumber';
  }
}

function numberOf(text: string): number | null {
  const number = readNumber(text, { percent: true });
  // Only a comma can turn a number into another one. Every other text that is no number leaves the value blank.
  const hint = number === null && text.includes(',') ? numberHint(text, { percent: true }) : null;
  if (hint) throw new NotANumber(text, hint);
  return number;
}

function instantOf(text: string): Date {
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) throw new NotADate(text);
  return at;
}

/** A single value in the form its type has in a record. Blank text stays '' here: only a record turns it into null. */
export function toScalar(value: FieldValue, type: ScalarType | 'any' | 'record', timeZone: string, scale?: number): FieldValue {
  if (value === null || type === 'any' || type === 'record') return value;
  if (NUMBERS.has(type)) {
    if (value === '') return null;
    const number = typeof value === 'number' ? value : numberOf(String(value));
    return number === null || Number.isNaN(number) ? null : roundTo(number, type === 'int' ? 0 : scale);
  }
  if (type === 'boolean') return typeof value === 'boolean' ? value : String(value).toLowerCase() === 'true';
  if (type === 'date') {
    if (value === '') return null;
    const text = String(value).trim();
    const wall = wallTime(text);
    return wall === null ? dayIn(instantOf(text), timeZone) : new Date(wall).toISOString().slice(0, 10);
  }
  if (type === 'datetime') {
    if (value === '') return null;
    const text = String(value).trim();
    const wall = wallTime(text);
    return (wall === null ? instantOf(text) : instantIn(wall, timeZone)).toISOString();
  }
  return String(value);
}

export function convert(value: FlowValue, to: ValueType, timeZone: string): FlowValue {
  if (value === null) return null;
  if (to.collection) return Array.isArray(value) ? value.map((v) => copy(v)) : isCounted(value) ? value : [convertItem(value, to, timeZone)];
  if (Array.isArray(value)) return value.length > 0 ? convertItem(value[0]!, to, timeZone) : null;
  return convertItem(value, to, timeZone);
}

function convertItem(value: FlowValue, to: ValueType, timeZone: string): FlowValue {
  if (typeof value === 'object' && value !== null) {
    if (isRecord(value) && to.type !== 'record' && to.type !== 'any') return value.values['Id'] ?? null;
    return copy(value);
  }
  return toScalar(value, to.type, timeZone, to.scale);
}

/** Assigning a record gives a copy: later changes to one do not reach the other. */
export function copy(value: FlowValue): FlowValue {
  if (Array.isArray(value)) return value.map(copy);
  if (isRecord(value)) return { object: value.object, values: { ...value.values } };
  return value;
}

export function sameValue(a: FlowValue, b: FlowValue): boolean {
  if (isRecord(a) && isRecord(b)) {
    if (a.values['Id'] || b.values['Id']) return a.values['Id'] === b.values['Id'];
    const keys = new Set([...Object.keys(a.values), ...Object.keys(b.values)]);
    return [...keys].every((k) => (a.values[k] ?? null) === (b.values[k] ?? null));
  }
  if (isRecord(a)) return (a.values['Id'] ?? null) === b;
  if (isRecord(b)) return sameValue(b, a);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]!));
  return a === b;
}

export function countOf(value: FlowValue): number {
  if (isCounted(value)) return value.count;
  return Array.isArray(value) ? value.length : 0;
}

export function isBlank(value: FlowValue): boolean {
  return value === null || (typeof value === 'string' && value.trim() === '');
}

/** `left` and `right` have been brought to the type of the left side. */
export function compare(operator: FlowOperator, left: FlowValue, right: FlowValue, type: ScalarType | 'record' | 'any'): boolean {
  switch (operator) {
    case 'IsNull': case 'IsEmpty': case 'IsBlank': {
      const empty = operator === 'IsBlank' ? isBlank(left)
        : isCounted(left) ? left.count === 0
        : Array.isArray(left) ? left.length === 0
        : left === null || (operator === 'IsEmpty' && left === '');
      return empty === (right !== false && right !== 'false');
    }
    case 'WasSet': return (left !== null) === (right !== false);
    case 'EqualTo': return type === 'multipicklist' ? picked(left) === picked(right) : sameValue(left, right);
    case 'NotEqualTo': return !compare('EqualTo', left, right, type);
    case 'In': return Array.isArray(right) && right.some((v) => sameValue(left, v));
    case 'NotIn': return !compare('In', left, right, type);
    default: break;
  }
  if (Array.isArray(left)) return operator === 'Contains' && (Array.isArray(right) ? right : [right]).every((r) => left.some((v) => sameValue(v, r)));
  if (left === null || right === null || typeof left === 'object' || typeof right === 'object') return false;
  switch (operator) {
    case 'Contains': return String(left).includes(String(right));
    case 'StartsWith': return String(left).startsWith(String(right));
    case 'EndsWith': return String(left).endsWith(String(right));
    default: break;
  }
  const order = type === 'datetime' ? Date.parse(String(left)) - Date.parse(String(right))
    : typeof left === 'number' && typeof right === 'number' ? left - right
    : left < right ? -1 : left > right ? 1 : 0;
  switch (operator) {
    case 'GreaterThan': return order > 0;
    case 'LessThan': return order < 0;
    case 'GreaterThanOrEqualTo': return order >= 0;
    case 'LessThanOrEqualTo': return order <= 0;
    default: return false;
  }
}

function picked(value: FlowValue): string {
  return typeof value === 'string' ? value.split(';').map((v) => v.trim()).filter(Boolean).sort().join(';') : '';
}

/** The new value of a target. `value` has the target's type (its item type for collections). */
export function assign(operator: AssignmentOperator, current: FlowValue, value: FlowValue, target: ValueType, timeZone: string): FlowValue {
  if (operator === 'AssignCount') return countOf(value);
  if (target.collection) return assignCollection(operator, Array.isArray(current) ? current : [], value, target, timeZone);
  if (operator === 'Assign') return convert(value, target, timeZone);
  const sign = operator === 'Subtract' ? -1 : 1;
  if (operator !== 'Add' && operator !== 'Subtract' && operator !== 'AddItem') return current;
  if (typeof value === 'object') return current;
  if (isNumberType(target.type)) {
    const amount = toScalar(value, 'double', timeZone);
    return amount === null ? current : roundTo(Number(((Number(current ?? 0)) + sign * Number(amount)).toPrecision(15)), target.scale);
  }
  if (target.type === 'date' || target.type === 'datetime') {
    const days = toScalar(value, 'double', timeZone);
    if (current === null || days === null) return current;
    const moved = new Date(Date.parse(String(current)) + sign * (target.type === 'date' ? Math.trunc(Number(days)) : Number(days)) * 86_400_000);
    if (!(moved.getUTCFullYear() >= 1 && moved.getUTCFullYear() <= 9999)) throw new NotADate(`${String(current)} ${sign < 0 ? '-' : '+'} ${String(value)} days`);
    return target.type === 'date' ? moved.toISOString().slice(0, 10) : moved.toISOString();
  }
  if (target.type === 'multipicklist') {
    const values = typeof current === 'string' && current !== '' ? current.split(';') : [];
    return values.includes(String(value)) ? current : [...values, String(value)].join(';');
  }
  return operator === 'Subtract' ? current : `${String(current ?? '')}${String(value)}`;
}

function assignCollection(operator: AssignmentOperator, current: readonly FlowValue[], value: FlowValue, target: ValueType, timeZone: string): FlowValue {
  if (operator === 'Assign') return convert(value, target, timeZone);
  if (operator === 'RemovePosition') {
    const at = Number(value) - 1;
    return current.filter((_, i) => i !== at);
  }
  const items = (Array.isArray(value) ? value : value === null ? [] : [value]).map((v) => convertItem(v, { ...target, collection: false }, timeZone));
  const has = (v: FlowValue): boolean => items.some((i) => sameValue(i, v));
  const first = operator === 'RemoveBeforeFirst' || operator === 'RemoveAfterFirst' ? current.findIndex(has) : -1;
  switch (operator) {
    case 'Add': case 'AddItem': return [...current, ...items];
    case 'AddAtStart': return [...items, ...current];
    case 'RemoveFirst': return items.reduce<FlowValue[]>((left, item) => {
      const at = left.findIndex((v) => sameValue(v, item));
      return at < 0 ? left : left.filter((_, i) => i !== at);
    }, [...current]);
    case 'RemoveAll': return current.filter((v) => !has(v));
    case 'RemoveUncommon': return current.filter(has);
    case 'RemoveBeforeFirst': return first < 0 ? [...current] : current.slice(first);
    case 'RemoveAfterFirst': return first < 0 ? [...current] : current.slice(0, first + 1);
    default: return [...current];
  }
}

export function sortRecords(records: readonly FlowValue[], options: readonly { field: string | null; descending: boolean; blanksFirst: boolean }[]): FlowValue[] {
  const value = (item: FlowValue, field: string | null): FieldValue => {
    const found = field === null ? item : isRecord(item) ? (item as FlowRecord).values[field] ?? null : null;
    return typeof found === 'object' ? null : found;
  };
  return [...records].sort((a, b) => {
    for (const { field, descending, blanksFirst } of options) {
      const [x, y] = [value(a, field), value(b, field)];
      const [blankX, blankY] = [isBlank(x), isBlank(y)];
      if (blankX || blankY) {
        if (blankX === blankY) continue;
        return blankX === blanksFirst ? -1 : 1;
      }
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en');
      if (order !== 0) return descending ? -order : order;
    }
    return 0;
  });
}
