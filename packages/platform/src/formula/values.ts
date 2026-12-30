import type { FieldDef, FieldValue } from '../contracts.js';
import { DAY_MS, dateFromParts, modulo, formatDate, formatTime } from './datetime.js';
import { Decimal } from './decimal.js';
import { resultFieldType } from './resolve.js';
import type { StaticType, Value } from './types.js';

const HUNDREDTH = Decimal.parse('0.01')!;
const HUNDRED = Decimal.from(100);

/** A record's value as the engine holds it. Text from the database's driver is accepted for every type. */
export function fromFieldValue(value: FieldValue | undefined, type: StaticType, percent = false): Value {
  if (value === null || value === undefined || value === '') return null;
  switch (type) {
    case 'number': {
      const number = typeof value === 'number' ? Decimal.from(value) : Decimal.parse(String(value));
      if (!number) throw new TypeError('A number field holds a value that is not a number');
      return percent ? number.times(HUNDREDTH) : number;
    }
    case 'boolean':
      return value === true || value === 'true' || value === 't';
    case 'date': {
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
      const day = m && dateFromParts(Number(m[1]), Number(m[2]), Number(m[3]));
      if (day === null) throw new TypeError('A date field holds a value that is not a date');
      return day;
    }
    case 'datetime': {
      const text = String(value).replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
      const ms = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : `${text}Z`);
      if (Number.isNaN(ms)) throw new TypeError('A date/time field holds a value that is not a date/time');
      return ms;
    }
    case 'time': {
      const m = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?Z?$/.exec(String(value));
      if (!m) throw new TypeError('A time field holds a value that is not a time');
      const ms = Number((m[4] ?? '').padEnd(3, '0').slice(0, 3));
      return modulo(((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3] ?? 0)) * 1000 + ms, DAY_MS);
    }
    default:
      return String(value);
  }
}

export interface ResultForm {
  /** The number of decimal places to round to, half away from zero. */
  readonly scale?: number;
  readonly percent?: boolean;
}

export function resultForm(def: FieldDef): ResultForm {
  return { scale: def.scale, percent: resultFieldType(def) === 'percent' };
}

/** A finished result as records carry it: numbers as numbers, dates as `YYYY-MM-DD`, date/times as ISO text in UTC. */
export function toFieldValue(value: Value, type: StaticType, form: ResultForm = {}): FieldValue {
  if (type === 'boolean') return value === true;
  if (value === null) return null;
  if (value instanceof Decimal) {
    const shown = form.percent ? value.times(HUNDRED) : value;
    return (form.scale === undefined ? shown : shown.round(form.scale)).toNumber();
  }
  if (type === 'date') return formatDate(value as number);
  if (type === 'datetime') return new Date(value as number).toISOString();
  if (type === 'time') return `${formatTime(value as number)}Z`;
  return value;
}
