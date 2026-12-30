import type { FieldDef, FieldType, FieldValue } from '@sales-suite/platform';
import { moneyPlaces, moneySign } from '@sales-suite/platform/money';

export const typeOf = (field: Pick<FieldDef, 'type' | 'resultType'>): FieldType => field.resultType ?? field.type;

const PLAIN_SPACE = /[\u202f\u00a0]/g;

/** `12/21/2026`, without leading zeros. */
export function dayText(day: string): string {
  const [year, month, date] = day.slice(0, 10).split('-').map(Number);
  return year && month && date ? `${month}/${date}/${year}` : day;
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** `12/21/2026, 11:00 AM`, on the person's own clock. */
export function momentText(at: string, timeZone: string): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return at;
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    clocks.set(timeZone, clock);
  }
  return clock.format(when).replace(PLAIN_SPACE, ' ');
}

export function numberText(value: number, scale: number): string {
  return Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: scale, maximumFractionDigits: scale });
}

function timeText(value: FieldValue): string {
  const match = /^(\d{1,2}):(\d\d)/.exec(String(value));
  const minutes = match ? Number(match[1]) * 60 + Number(match[2]) : typeof value === 'number' ? Math.floor(value / 60_000) : null;
  if (minutes === null) return String(value);
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** A value as the screens show it. A lookup's name is not known here: see `views.ts`. */
export function displayText(field: FieldDef, value: FieldValue, timeZone: string): string {
  if (value === null || value === '') return '';
  const label = (v: string): string => field.picklist?.find((p) => p.value === v)?.label ?? v;
  switch (typeOf(field)) {
    case 'boolean': return value === true ? 'True' : 'False';
    case 'currency': {
      const sum = Number(value);
      return `${sum < 0 ? '-' : ''}${moneySign()}${numberText(sum, moneyPlaces(sum, field.scale ?? 2))}`;
    }
    case 'percent': return `${Number(value) < 0 ? '-' : ''}${numberText(Number(value), field.scale ?? 0)}%`;
    case 'double': case 'int': return `${Number(value) < 0 ? '-' : ''}${numberText(Number(value), field.scale ?? 0)}`;
    case 'date': return dayText(String(value));
    case 'datetime': return momentText(String(value), timeZone);
    case 'time': return timeText(value);
    case 'picklist': return label(String(value));
    case 'multipicklist': return String(value).split(';').map((v) => label(v.trim())).join('; ');
    default: return String(value);
  }
}
