/** Dates as whole days and date/times as milliseconds since 1970-01-01 UTC. Nothing here reads the machine's clock. */

export const DAY_MS = 86_400_000;

/** Date arithmetic stops at these, so that no sum can leave what PostgreSQL and `YYYY-MM-DD` can hold. */
export const MIN_DAY = daysFromCivil(1, 1, 1);
export const MAX_DAY = daysFromCivil(9999, 12, 31);

export function clampDay(day: number): number {
  return Math.min(Math.max(day, MIN_DAY), MAX_DAY);
}

/** A day further in, so that the date stays inside the limits in every time zone. */
export function clampInstant(ms: number): number {
  return Math.min(Math.max(ms, (MIN_DAY + 1) * DAY_MS), MAX_DAY * DAY_MS - 1000);
}

export interface Civil {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export function daysFromCivil(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return Math.round(date.getTime() / 86_400_000);
}

export function civilFromDays(days: number): Civil {
  const date = new Date(days * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function daysInMonth(year: number, month: number): number {
  return civilFromDays(daysFromCivil(year, month + 1, 1) - 1).day;
}

/** Null when there is no such day. */
export function dateFromParts(year: number, month: number, day: number): number | null {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return daysFromCivil(year, month, day);
}

const pad = (value: number, length = 2): string => String(value).padStart(length, '0');

export function formatDate(days: number): string {
  const { year, month, day } = civilFromDays(days);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** `YYYY-MM-DD HH:MM:SSZ`, what TEXT() gives for a date/time. */
export function formatInstant(ms: number): string {
  return `${formatDate(Math.floor(ms / DAY_MS))} ${formatTime(modulo(ms, DAY_MS)).slice(0, 8)}Z`;
}

/** `HH:MM:SS.mmm`. */
export function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}.${pad(Math.floor(ms) % 1000, 3)}`;
}

export function modulo(value: number, by: number): number {
  return ((value % by) + by) % by;
}

const DATE_TEXT = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const INSTANT_TEXT = /^(\d{4}-\d{1,2}-\d{1,2}) (\d{1,2}):(\d{1,2}):(\d{1,2})Z?$/;
const TIME_TEXT = /^(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;

export function parseDateText(text: string): number | null {
  const m = DATE_TEXT.exec(text);
  return m ? dateFromParts(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

export function parseInstantText(text: string): number | null {
  const m = INSTANT_TEXT.exec(text);
  const day = m && parseDateText(m[1]!);
  const time = m && timeFromParts(Number(m[2]), Number(m[3]), Number(m[4]), 0);
  return typeof day === 'number' && typeof time === 'number' ? day * DAY_MS + time : null;
}

export function parseTimeText(text: string): number | null {
  const m = TIME_TEXT.exec(text);
  return m && timeFromParts(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]));
}

function timeFromParts(hour: number, minute: number, second: number, ms: number): number | null {
  if (hour > 23 || minute > 59 || second > 59) return null;
  return ((hour * 60 + minute) * 60 + second) * 1000 + ms;
}

/** January of year 1 and December of year 9999, counted in months. */
export const FIRST_MONTH = 12;
export const LAST_MONTH = 9999 * 12 + 11;

/** Keeps the last day of a month on the last day of the target month, as ADDMONTHS does. */
export function addMonths(day: number, months: number): number {
  const { year, month, day: dayOfMonth } = civilFromDays(day);
  const total = Math.min(Math.max(year * 12 + (month - 1) + months, FIRST_MONTH), LAST_MONTH);
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const last = daysInMonth(targetYear, targetMonth);
  const wasLast = dayOfMonth === daysInMonth(year, month);
  return daysFromCivil(targetYear, targetMonth, wasLast ? last : Math.min(dayOfMonth, last));
}

/** 1 = Sunday to 7 = Saturday. */
export function weekday(day: number): number {
  return modulo(day + 4, 7) + 1;
}

export function dayOfYear(day: number): number {
  return day - daysFromCivil(civilFromDays(day).year, 1, 1) + 1;
}

/** The ISO 8601 week and the year it belongs to: weeks start on Monday, and week 1 holds January 4. */
export function isoWeek(day: number): { week: number; year: number } {
  const thursday = day - modulo(day + 3, 7) + 3;
  const { year } = civilFromDays(thursday);
  return { week: Math.floor((thursday - daysFromCivil(year, 1, 1)) / 7) + 1, year };
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

function zoneFormat(timeZone: string): Intl.DateTimeFormat {
  let format = zoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', calendar: 'gregory' });
    zoneFormats.set(timeZone, format);
  }
  return format;
}

/** Throws a RangeError for a time zone that does not exist, before it can reach the database. */
export function assertTimeZone(timeZone: string): void {
  zoneFormat(timeZone);
}

/** The calendar day of an instant in a time zone. */
export function dayInZone(ms: number, timeZone: string): number {
  const parts = zoneFormat(timeZone).formatToParts(ms);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)!.value);
  return daysFromCivil(part('year'), part('month'), part('day'));
}
