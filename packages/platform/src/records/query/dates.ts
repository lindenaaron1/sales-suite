/** Calendar work: days as `YYYY-MM-DD`, and the instant a day starts in a person's time zone. */

const DAY = 86_400_000;

export interface DayRange {
  /** First day, included. */
  readonly from: string;
  /** The day after the last one. */
  readonly to: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let made = formatters.get(timeZone);
  if (!made) {
    made = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, made);
  }
  return made;
}

/** What a clock in the zone shows at an instant, as if it were UTC. */
export function wallClock(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(instant)).map((p) => [p.type, Number(p.value)]));
  return Date.UTC(parts['year']!, parts['month']! - 1, parts['day'], parts['hour'], parts['minute'], parts['second']);
}

/** What a clock in the zone shows at an instant, in milliseconds as if it were UTC; `instantOf` is the way back. */
export function wallOf(instant: Date, timeZone: string): number {
  const parts = ((instant.getTime() % 1000) + 1000) % 1000;
  return wallClock(instant.getTime() - parts, timeZone) + parts;
}

export function dayIn(instant: Date, timeZone: string): string {
  return new Date(wallClock(instant.getTime(), timeZone)).toISOString().slice(0, 10);
}

/**
 * The instant a wall-clock time happens in a zone. The first one when autumn shows it twice; a time that daylight saving
 * skips in spring moves on, as clocks do.
 */
export function instantOf(wall: number, timeZone: string): Date {
  // The clock shows whole seconds: their parts are put aside and added at the end.
  const parts = ((wall % 1000) + 1000) % 1000;
  const wanted = wall - parts;
  const offset = (at: number): number => wallClock(at, timeZone) - at;
  const first = wanted - offset(wanted - DAY);
  const second = wanted - offset(wanted + DAY);
  const shows = (at: number): boolean => wallClock(at, timeZone) === wanted;
  return new Date((shows(first) || !shows(second) ? first : second) + parts);
}

const nameFormatters = new Map<string, Intl.DateTimeFormat>();

/** What the time in a zone is called at an instant: `CST` in winter and `CDT` in summer, or `GMT+1`. The second form is the same everywhere. */
function zoneNames(instant: number, timeZone: string): readonly [short: string, offset: string] {
  const named = (timeZoneName: 'short' | 'shortOffset'): string => {
    const key = `${timeZoneName} ${timeZone}`;
    const format = nameFormatters.get(key) ?? new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName });
    nameFormatters.set(key, format);
    return format.formatToParts(instant).find((p) => p.type === 'timeZoneName')?.value ?? '';
  };
  return [named('short'), named('shortOffset')];
}

/**
 * The name to write behind the second of two equal times in autumn, "1:30 AM CST": without one the first is meant.
 * `first` is the instant at which the clock showed the same.
 */
export function secondTimeName(second: number, first: number, timeZone: string): string {
  const [name, offset] = zoneNames(second, timeZone);
  return name === zoneNames(first, timeZone)[0] ? offset : name;
}

/** The instant a clock shows a time that is called `name`; null when it is called otherwise then. */
function namedInstant(wall: number, name: string, timeZone: string): Date | null {
  const parts = ((wall % 1000) + 1000) % 1000;
  const wanted = wall - parts;
  for (const around of [wanted - DAY, wanted + DAY]) {
    const at = wanted - (wallClock(around, timeZone) - around);
    if (wallClock(at, timeZone) === wanted && zoneNames(at, timeZone).includes(name)) return new Date(at + parts);
  }
  return null;
}

export function startOfDay(day: string, timeZone: string): Date {
  return instantOf(Date.parse(`${day}T00:00:00Z`), timeZone);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** The first day of a month; months outside 1 to 12 run into the next or last year. */
function monthStart(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`;
}

type Unit = 'DAY' | 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR';
/** A hundred years of each. */
const MOST: Readonly<Record<Unit, number>> = { DAY: 36_525, WEEK: 5_218, MONTH: 1_200, QUARTER: 400, YEAR: 100 };

/** `count` whole units starting `offset` units from the one that holds `today`. Weeks start on Sunday. */
function units(today: string, unit: Unit, offset: number, count: number): DayRange {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  if (unit === 'DAY') return { from: addDays(today, offset), to: addDays(today, offset + count) };
  if (unit === 'WEEK') {
    const sunday = addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay());
    return { from: addDays(sunday, offset * 7), to: addDays(sunday, (offset + count) * 7) };
  }
  const months = unit === 'MONTH' ? 1 : unit === 'QUARTER' ? 3 : 12;
  const first = unit === 'MONTH' ? month : unit === 'QUARTER' ? month - ((month - 1) % 3) : 1;
  return { from: monthStart(year, first + offset * months), to: monthStart(year, first + (offset + count) * months) };
}

/**
 * Relative dates, in either spelling: `LAST_N_DAYS:7` or `LAST 7 DAYS`.
 * The fiscal year is the calendar year. More than a hundred years back or ahead is no date that anybody means.
 */
export function relativeRange(text: string, today: string): DayRange | null {
  const key = text.trim().toUpperCase().replace(/[\s_]+/g, '_').replace('FISCAL_', '');
  if (key === 'TODAY') return units(today, 'DAY', 0, 1);
  if (key === 'YESTERDAY') return units(today, 'DAY', -1, 1);
  if (key === 'TOMORROW') return units(today, 'DAY', 1, 1);

  const single = /^(LAST|THIS|NEXT)_(WEEK|MONTH|QUARTER|YEAR)$/.exec(key);
  if (single) return units(today, single[2] as Unit, single[1] === 'LAST' ? -1 : single[1] === 'NEXT' ? 1 : 0, 1);

  const ago = /^N_(DAY|WEEK|MONTH|QUARTER|YEAR)S?_AGO:(\d+)$/.exec(key) ?? swap(/^(\d+)_(DAY|WEEK|MONTH|QUARTER|YEAR)S?_AGO$/.exec(key));
  if (ago) return Number(ago[2]) > MOST[ago[1] as Unit] ? null : units(today, ago[1] as Unit, -Number(ago[2]), 1);

  const several = /^(LAST|NEXT)_N_(DAY|WEEK|MONTH|QUARTER|YEAR)S:(\d+)$/.exec(key)
    ?? swapLast(/^(LAST|NEXT)_(\d+)_(DAY|WEEK|MONTH|QUARTER|YEAR)S?$/.exec(key));
  if (!several) return null;
  const [unit, n] = [several[2] as Unit, Number(several[3])];
  if (n > MOST[unit]) return null;
  if (several[1] === 'NEXT') return units(today, unit, 1, n);
  // The last N days end with today; the last N weeks, months and so on end before the current one.
  return unit === 'DAY' ? { from: addDays(today, -n), to: addDays(today, 1) } : units(today, unit, -n, n);
}

const swap = (m: RegExpExecArray | null): string[] | null => (m ? [m[0], m[2]!, m[1]!] : null);
const swapLast = (m: RegExpExecArray | null): string[] | null => (m ? [m[0], m[1]!, m[3]!, m[2]!] : null);

/** No date is longer. A longer text is refused before any pattern looks at it. */
const LONGEST = 64;

/** `2026-12-18` or `12/18/2026` (also `12/18/26`) as `YYYY-MM-DD`; null when it is not a real date. */
export function parseDay(text: string): string | null {
  const value = text.trim();
  if (value.length > LONGEST) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(value);
  const [year, month, day] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : us ? [Number(us[3]) + (us[3]!.length === 2 ? 2000 : 0), Number(us[1]), Number(us[2])] : [0, 0, 0];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year >= 1700 && year <= 4000;
  return real ? date.toISOString().slice(0, 10) : null;
}

/**
 * An instant: ISO text with a zone, or a date and time as a person types it, taken in their own time zone. The name of the
 * time may follow, as an export writes it where autumn shows a time twice: "11/1/2026 1:30 AM CST".
 */
export function parseInstant(text: string, timeZone: string): Date | null {
  const value = text.trim();
  if (value.length > LONGEST) return null;
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/.test(value)) {
    const date = new Date(value.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
    return Number.isNaN(date.getTime()) || !parseDay(value.slice(0, 10)) ? null : date;
  }
  const [last, name] = /\s((?!AM$|PM$)[A-Z]{2,5}(?:[+-]\d{1,2}(?::\d\d)?)?)$/.exec(value) ?? [];
  const match = /^([\d/-]+)(?:(?:T\s*|,?\s+)(\S.*))?$/.exec(last === undefined ? value : value.slice(0, -last.length).trimEnd());
  const day = match ? parseDay(match[1]!) : null;
  if (!day || (name && match![2] === undefined)) return null;
  const time = match![2] === undefined ? 0 : parseClock(match![2]);
  if (time === null) return null;
  const wall = Date.parse(`${day}T00:00:00Z`) + time;
  return name ? namedInstant(wall, name, timeZone) : instantOf(wall, timeZone);
}

/** `2:40 PM`, `14:40`, `14:40:50.600` as milliseconds after midnight. */
export function parseClock(text: string): number | null {
  if (text.length > LONGEST) return null;
  const match = /^(\d{1,2}):(\d\d)(?::(\d\d)(?:\.(\d{1,3})\d*)?)?\s*(am|pm)?Z?$/i.exec(text.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const half = match[5]?.toLowerCase();
  if (half && (hour < 1 || hour > 12)) return null;
  if (half) hour = (hour % 12) + (half === 'pm' ? 12 : 0);
  const [minute, second, milli] = [Number(match[2]), Number(match[3] ?? 0), Number((match[4] ?? '0').padEnd(3, '0'))];
  return hour > 23 || minute > 59 || second > 59 ? null : ((hour * 60 + minute) * 60 + second) * 1000 + milli;
}
