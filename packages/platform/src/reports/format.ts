/** The texts a report shows for its values, in English as written in the United States. */
import type { FieldDef, FieldValue } from '../contracts.js';
import { withoutTags } from '../formula/markup.js';
import { moneyPlaces, moneySign } from '../money.js';
import { valueType } from '../records/model.js';

/** What stands for a group without a value. */
export const BLANK_GROUP = '-';
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

export type NumberKind = 'currency' | 'percent' | 'number';

export function numberKind(type: string): NumberKind {
  return type === 'currency' || type === 'percent' ? type : 'number';
}

export function formatNumber(value: number, kind: NumberKind, least: number, most = least): string {
  const digits = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: kind === 'currency' ? moneyPlaces(value, least) : least, maximumFractionDigits: Math.max(least, most) });
  // A value that rounds to zero has no sign.
  const sign = value < 0 && /[1-9]/.test(digits) ? '-' : '';
  return `${sign}${kind === 'currency' ? moneySign() : ''}${digits}${kind === 'percent' ? '%' : ''}`;
}

export function formatDay(day: string): string {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}/${day.slice(0, 4)}`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

export function formatInstant(iso: string, timeZone: string): string {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    clocks.set(timeZone, clock);
  }
  // Newer versions of Node put a narrow space before AM and PM.
  return clock.format(new Date(iso)).replace(/\u202f/g, ' ');
}

function formatTime(value: string): string {
  const hour = Number(value.slice(0, 2));
  return `${hour % 12 || 12}:${value.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** `scale` replaces the field's own number of decimal places. */
export function formatValue(value: FieldValue, field: FieldDef, timeZone: string, scale?: { readonly least: number; readonly most: number }): string {
  if (value === null || value === '') return '';
  const type = valueType(field);
  switch (type) {
    case 'boolean': return value === true ? 'true' : 'false';
    case 'currency': case 'percent': case 'double': case 'int': {
      const own = field.scale ?? (type === 'currency' ? 2 : 0);
      return formatNumber(Number(value), numberKind(type), scale?.least ?? own, scale?.most ?? own);
    }
    case 'date': return formatDay(String(value));
    case 'datetime': return formatInstant(String(value), timeZone);
    case 'time': return formatTime(String(value));
    case 'picklist': return field.picklist?.find((p) => p.value === value)?.label ?? String(value);
    case 'multipicklist': return String(value).split(';').map((v) => field.picklist?.find((p) => p.value === v)?.label ?? v).join('; ');
    default: return field.htmlFormatted ? withoutTags(String(value)) : String(value);
  }
}

const UNITS: Readonly<Record<string, readonly [divisor: number, suffix: string]>> = {
  hundreds: [100, 'H'], thousands: [1_000, 'K'], millions: [1_000_000, 'M'], billions: [1_000_000_000, 'B'], trillions: [1_000_000_000_000, 'T'],
};

/**
 * A number on a dashboard in its Display Units: `Auto` shortens it (1.2K), `Integer` writes it in full, the others
 * divide by a fixed amount. `decimals` is null or below zero for "Automatic".
 */
export function formatUnits(value: number, kind: NumberKind, units: string | null, decimals: number | null): string {
  const key = units?.toLowerCase() ?? 'auto';
  const isAuto = key === 'auto' || key === 'shortened';
  const size = Math.abs(value);
  const [divisor, suffix] = kind === 'percent' ? [1, ''] as const
    : UNITS[key] ?? (isAuto ? Object.values(UNITS).slice(1).reverse().find(([d]) => size >= d) : undefined) ?? [1, ''] as const;
  const fixed = decimals !== null && decimals >= 0;
  return `${formatNumber(value / divisor, kind, fixed ? decimals : 0, fixed ? decimals : suffix && isAuto ? 1 : 2)}${suffix}`;
}
