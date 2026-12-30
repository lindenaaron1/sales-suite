import type { FieldError, FieldValue } from '../../contracts.js';
import { numberHint, readNumber } from '../../numbers.js';
import { valueType, type FieldModel } from '../model.js';
import { dayIn, parseClock, parseDay, parseInstant } from '../query/dates.js';

export type Coerced = { readonly value: FieldValue; readonly error?: undefined } | { readonly error: FieldError; readonly value?: undefined };

export function fieldError(field: FieldModel, code: string, message: string): FieldError {
  return { field: field.name, code, message };
}

const refuse = (field: FieldModel, code: string, message: string): Coerced => ({ error: fieldError(field, code, `${field.label}: ${message}`) });
const wrongType = (field: FieldModel, raw: unknown): Coerced => refuse(field, 'INVALID_TYPE_ON_FIELD_IN_RECORD', `"${String(raw)}" does not fit this field`);

/** The rule for an address: something, an @, a domain with a dot, and no spaces or odd dots. */
export const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export interface CoerceOptions {
  /**
   * The value was typed or stands in a file: a number with more decimal places than the field holds is refused, so that
   * no cents get lost without a word. What the program worked out itself is rounded.
   */
  readonly exact?: boolean;
}

/** A value as the field keeps it, with a message when it cannot. Blank text is always null. */
export function coerce(field: FieldModel, raw: unknown, timeZone: string, { exact = false }: CoerceOptions = {}): Coerced {
  const type = valueType(field);
  if (type === 'boolean') return toBoolean(field, raw);
  const value = typeof raw === 'string' ? raw.replaceAll('\0', '').trim() : raw;
  if (value === null || value === undefined || value === '') return { value: null };
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return wrongType(field, JSON.stringify(value));
  const text = String(value);

  switch (type) {
    case 'currency': case 'double': case 'int': case 'percent': return toNumber(field, value, exact);
    case 'date': {
      const day = parseDay(text) ?? parseIsoDay(text, timeZone);
      return day ? { value: day } : refuse(field, 'INVALID_TYPE_ON_FIELD_IN_RECORD', `"${text}" is not a date`);
    }
    case 'datetime': {
      const instant = parseInstant(text, timeZone);
      return instant ? { value: instant.toISOString() } : refuse(field, 'INVALID_TYPE_ON_FIELD_IN_RECORD', `"${text}" is not a date and time`);
    }
    case 'time': {
      const clock = parseClock(text);
      return clock === null ? refuse(field, 'INVALID_TYPE_ON_FIELD_IN_RECORD', `"${text}" is not a time`) : { value: new Date(clock).toISOString().slice(11, 23) };
    }
    case 'picklist': return toPicklist(field, [text]);
    case 'multipicklist': return toPicklist(field, text.split(';').map((v) => v.trim()).filter((v) => v !== ''));
    case 'reference': case 'id':
      if (/^[A-Za-z0-9]{15}$/.test(text)) return { value: longId(text) };
      return /^[A-Za-z0-9]{18}$/.test(text) ? { value: text } : refuse(field, 'MALFORMED_ID', `"${text}" is not the ID of a record`);
    case 'email':
      if (text.length <= (field.length ?? 80) && !EMAIL.test(text)) return refuse(field, 'INVALID_EMAIL_ADDRESS', `"${text}" is not an e-mail address`);
      return checkLength(field, text);
    default: return checkLength(field, text);
  }
}

function parseIsoDay(text: string, timeZone: string): string | null {
  const instant = text.length > 10 ? parseInstant(text, timeZone) : null;
  return instant && dayIn(instant, timeZone);
}

function toBoolean(field: FieldModel, raw: unknown): Coerced {
  if (raw === null || raw === undefined || raw === '') return { value: false };
  const word = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'checked'].includes(word)) return { value: true };
  if (['false', '0', 'no', 'n', 'unchecked', ''].includes(word)) return { value: false };
  return wrongType(field, raw);
}

const DEFAULT_LENGTH: Partial<Record<string, number>> = { string: 255, textarea: 255, phone: 40, email: 80, url: 255, longtextarea: 32_768, richtext: 32_768, encryptedstring: 175 };

function checkLength(field: FieldModel, text: string): Coerced {
  const limit = field.length ?? DEFAULT_LENGTH[valueType(field)] ?? 255;
  if (text.length <= limit) return { value: text };
  return refuse(field, 'STRING_TOO_LONG', `the text is too long (at most ${limit} characters)`);
}

function toNumber(field: FieldModel, value: string | number | boolean, exact: boolean): Coerced {
  if (typeof value === 'boolean') return wrongType(field, value);
  const percent = valueType(field) === 'percent';
  const number = typeof value === 'number' ? value : readNumber(value, { percent });
  if (number === null || !Number.isFinite(number)) {
    const hint = typeof value === 'string' ? numberHint(value, { percent }) : null;
    return hint ? refuse(field, 'NUMBER_WRITTEN_WRONG', hint) : wrongType(field, value);
  }
  const scale = field.scale ?? 0;
  const rounded = roundHalfUp(number, scale);
  const isPart = field.name.endsWith('__Latitude__s') ? 90 : field.name.endsWith('__Longitude__s') ? 180 : null;
  const limit = isPart ?? 10 ** ((field.precision || 18) - scale);
  const tooBig = isPart ? Math.abs(rounded) > limit : Math.abs(rounded) >= limit;
  if (tooBig) return refuse(field, 'NUMBER_OUTSIDE_VALID_RANGE', `${asGiven(value)} is too large for this field`);
  if (typeof value === 'string' && losesDigits(value, rounded, scale)) return refuse(field, 'NUMBER_OUTSIDE_VALID_RANGE', `${value} has more digits than can be kept exactly (at most 15)`);
  // A place on the map is rounded: six decimal places are a hand's width, and maps give more.
  if (exact && isPart === null && hasMoreDecimals(value, number, rounded, scale)) return refuse(field, 'NUMBER_TOO_MANY_DECIMALS', `${decimalWords(scale)}, so ${value} can't be saved`);
  return { value: rounded };
}

/** The number as it was typed. One that came as a number and has more digits than those can hold is no longer the one typed. */
const asGiven = (value: string | number): string => (typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER ? 'this number' : String(value));

/** A number is kept with 15 digits for certain. A typed one with more is refused when it would come back as another number. */
function losesDigits(typed: string, kept: number, scale: number): boolean {
  const parts = /^[^\d.]*([\d,]*)\.?(\d*)\s*%?$/.exec(typed);
  if (!parts) return false;
  const whole = parts[1]!.replaceAll(',', '').replace(/^0+(?=\d)/, '');
  const rest = parts[2]!.slice(0, scale).replace(/0+$/, '');
  if (`${whole}${rest}`.replace(/^0+/, '').length <= 15) return false;
  return `${whole || '0'}${rest && '.'}${rest}` !== String(Math.abs(kept));
}

/**
 * A program that works with binary numbers writes 0.3 as 0.30000000000000004: those are no decimal places that anybody
 * typed. They come after many digits and begin with zeros or nines.
 */
function hasMoreDecimals(given: string | number, number: number, rounded: number, scale: number): boolean {
  const [, whole = '', places = ''] = /^[^\d.]*([\d,]*)\.(\d*)\s*%?$/.exec(String(given)) ?? [];
  const more = places.replace(/0+$/, '').slice(scale);
  if (more === '') return rounded !== number && Number(number.toPrecision(15)) !== rounded;
  const digits = `${whole}${places}`.replace(/\D/g, '').replace(/^0+/, '').length;
  return !(digits > 15 && /^(?:00|99)/.test(more) && Number(number.toPrecision(15)) === rounded);
}

/** Said to the person who typed the number, for the field's own number of decimal places. */
export const decimalWords = (scale: number): string =>
  (scale === 0 ? 'This field holds whole numbers only' : `This field holds ${scale} decimal ${scale === 1 ? 'place' : 'places'}`);

/**
 * The short, 15-character form of an id (some reports export it) as the 18-character one. Each added character says
 * which of five characters are capitals.
 */
export function longId(id: string): string {
  let suffix = '';
  for (let start = 0; start < 15; start += 5) {
    let capitals = 0;
    for (let i = 0; i < 5; i++) if (/[A-Z]/.test(id[start + i]!)) capitals |= 1 << i;
    suffix += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'[capitals];
  }
  return id + suffix;
}

/** Half away from zero, on the number as it is written: 1.005 becomes 1.01, not 1. */
export function roundHalfUp(value: number, scale: number): number {
  const [digits, exponent = '0'] = String(Math.abs(value)).split('e');
  const shifted = Math.round(Number(`${digits}e${Number(exponent) + scale}`));
  const [whole, e = '0'] = String(shifted).split('e');
  const rounded = Number(`${whole}e${Number(e) - scale}`);
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

/** Values are kept as the list writes them and, for a multi-select, in the list's order. */
function toPicklist(field: FieldModel, chosen: readonly string[]): Coerced {
  const defined = field.picklist ?? [];
  const found = chosen.map((text) => {
    const word = text.toLowerCase();
    return defined.find((p) => p.value.toLowerCase() === word) ?? defined.find((p) => p.label.toLowerCase() === word) ?? text;
  });
  const unknown = found.find((f): f is string => typeof f === 'string');
  if (unknown !== undefined && field.restrictedPicklist) {
    return refuse(field, 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST', `"${unknown}" is not one of the choices`);
  }
  const place = (v: string): number => { const i = defined.findIndex((p) => p.value === v); return i < 0 ? defined.length : i; };
  const values = [...new Set(found.map((f) => (typeof f === 'string' ? f : f.value)))].sort((a, b) => place(a) - place(b));
  if (values.length === 0) return { value: null };
  const text = values.join(';');
  return text.length <= 4099 && values.every((v) => v.length <= 255) ? { value: text } : refuse(field, 'STRING_TOO_LONG', `one of the choices is too long (at most 255 characters)`);
}

/** How a number typed on a page is saved: ten digits, or eleven that start with 1, become (555) 555-0100. */
export function formatTypedPhone(text: string): string {
  const digits = /^[\d\s().-]+$/.test(text) ? text.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '') : '';
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : text;
}
