// Dates and times as the program shows and accepts them (United States).
// A date is "2026-12-31" (no time zone). A date with a time is a moment in ISO form, shown in the person's time zone.

export interface YMD { readonly y: number; readonly m: number; readonly d: number }
export interface HM { readonly h: number; readonly min: number }

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const two = (n: number): string => String(n).padStart(2, '0');

export const daysIn = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isRealDate = ({ y, m, d }: YMD): boolean => y >= 1700 && y <= 4000 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
export const toIsoDate = ({ y, m, d }: YMD): string => `${String(y).padStart(4, '0')}-${two(m)}-${two(d)}`;

export function parseIsoDate(iso: string | null | undefined): YMD | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(iso ?? '');
  if (!m) return null;
  const date = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  return isRealDate(date) ? date : null;
}

export function addDays(date: YMD, days: number): YMD {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** Same day of another month; the 31st becomes the last day of a shorter month. */
export function addMonths(date: YMD, months: number): YMD {
  const n = date.y * 12 + (date.m - 1) + months;
  const y = Math.floor(n / 12);
  const m = (n % 12) + 1;
  return { y, m, d: Math.min(date.d, daysIn(y, m)) };
}

export const weekday = ({ y, m, d }: YMD): number => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
export const compareDates = (a: YMD, b: YMD): number => a.y - b.y || a.m - b.m || a.d - b.d;

/** The rows of a month's calendar, weeks starting on Sunday, filled with the days around it. */
export function monthGrid(y: number, m: number): YMD[][] {
  const first = { y, m, d: 1 };
  const start = addDays(first, -weekday(first));
  const weeks = Math.ceil((weekday(first) + daysIn(y, m)) / 7);
  return Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, i) => addDays(start, w * 7 + i)));
}

/** "12/31/2026", as fields show a date. */
export function formatDate(iso: string | null | undefined): string {
  const p = parseIsoDate(iso);
  return p ? `${p.m}/${p.d}/${p.y}` : '';
}

/** "Dec 31, 2026", as date boxes show it. */
export function formatDateInput(iso: string | null | undefined): string {
  const p = parseIsoDate(iso);
  return p ? `${MONTHS[p.m - 1]!.slice(0, 3)} ${p.d}, ${p.y}` : '';
}

export function formatClock({ h, min }: HM): string {
  return `${h % 12 === 0 ? 12 : h % 12}:${two(min)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "14:30" or "14:30:00.000Z" (a time field) as "2:30 PM". */
export function formatTime(value: string | null | undefined): string {
  const t = parseIsoTime(value);
  return t ? formatClock(t) : '';
}

export function parseIsoTime(value: string | null | undefined): HM | null {
  const m = /^(\d{2}):(\d{2})/.exec(value ?? '');
  if (!m) return null;
  const t = { h: Number(m[1]), min: Number(m[2]) };
  return t.h < 24 && t.min < 60 ? t : null;
}
export const toIsoTime = ({ h, min }: HM): string => `${two(h)}:${two(min)}`;

const zones = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(timeZone: string): Intl.DateTimeFormat {
  let f = zones.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    zones.set(timeZone, f);
  }
  return f;
}

export interface Wall { readonly date: YMD; readonly time: HM }

/** What a clock in `timeZone` shows at a moment. */
export function wallClock(moment: string | number | Date | null | undefined, timeZone: string): Wall | null {
  if (moment === null || moment === undefined || moment === '') return null;
  const t = new Date(moment);
  if (Number.isNaN(t.getTime())) return null;
  const p: Record<string, number> = {};
  for (const part of zoneFormat(timeZone).formatToParts(t)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return { date: { y: p.year!, m: p.month!, d: p.day! }, time: { h: p.hour!, min: p.minute! } };
}

/** The moment at which a clock in `timeZone` shows this. A time skipped in spring moves on by the skipped hour. */
export function momentAt({ date, time }: Wall, timeZone: string): string {
  const wanted = Date.UTC(date.y, date.m - 1, date.d, time.h, time.min);
  const offset = (utc: number): number => {
    const w = wallClock(utc, timeZone)!;
    return Date.UTC(w.date.y, w.date.m - 1, w.date.d, w.time.h, w.time.min) - utc;
  };
  const shows = (utc: number): boolean => utc + offset(utc) === wanted;
  // Autumn has two 1:30s: the first one is used. Spring has no 2:30: it becomes 3:30.
  const first = wanted - offset(wanted - 86_400_000);
  const second = wanted - offset(wanted + 86_400_000);
  return new Date(shows(first) || !shows(second) ? first : second).toISOString();
}

/** "12/31/2026, 2:30 PM" in the person's time zone. */
export function formatDateTime(moment: string | number | Date | null | undefined, timeZone: string): string {
  const w = wallClock(moment, timeZone);
  return w ? `${w.date.m}/${w.date.d}/${w.date.y}, ${formatClock(w.time)}` : '';
}

export function todayIn(timeZone: string, now: number = Date.now()): YMD {
  return wallClock(now, timeZone)!.date;
}

const DATE_FORMS = 'Enter a date like Dec 31, 2026 or 12/31/2026.';
/** Why the text in a date box is no date; null when it is one, or empty. */
export function dateProblem(text: string, today: YMD): string | null {
  if (parseDate(text, today) !== undefined) return null;
  const date = typedDate(text.trim().replace(/\s+/g, ' '), today);
  if (!date) return DATE_FORMS;
  return date.m > 12 && date.d <= 12 ? 'The month comes first, as in 12/31/2026.' : "This date doesn't exist.";
}

/** What a person typed in a date box: "Dec 31, 2026", "12/31/2026", "12/31/26", "12/31" (this year), "today". Dates with points are refused: 3.4.2026 is March to some people and April to others. */
export function parseDate(text: string, today: YMD): string | null | undefined {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t === '') return null;
  const word = t.toLowerCase();
  if (word === 'today') return toIsoDate(today);
  if (word === 'tomorrow') return toIsoDate(addDays(today, 1));
  if (word === 'yesterday') return toIsoDate(addDays(today, -1));
  const iso = parseIsoDate(t);
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(t)) return toIsoDate(iso);
  const date = typedDate(t, today);
  return date && isRealDate(date) ? toIsoDate(date) : undefined;
}

/** The numbers of a typed date, also of a day that is not in the calendar. */
function typedDate(t: string, today: YMD): YMD | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
  const numbers = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/.exec(t);
  const words = /^([a-z]{3,9})\.? (\d{1,2})(?:,? (\d{4}))?$/i.exec(t);
  if (numbers) return { m: Number(numbers[1]), d: Number(numbers[2]), y: fullYear(numbers[3], today.y) };
  if (words) {
    const m = MONTHS.findIndex((name) => name.toLowerCase().startsWith(words[1]!.toLowerCase())) + 1;
    return m === 0 ? null : { m, d: Number(words[2]), y: fullYear(words[3], today.y) };
  }
  return null;
}

const fullYear = (text: string | undefined, now: number): number => {
  if (!text) return now;
  const n = Number(text);
  return text.length === 4 ? n : n <= 59 ? 2000 + n : 1900 + n;
};

/** What a person typed in a time box: "2:30 PM", "2:30p", "2pm", "14:30". */
export function parseTime(text: string): string | null | undefined {
  const t = text.trim().toLowerCase().replace(/\./g, '');
  if (t === '') return null;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(t);
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3]) {
    if (h < 1 || h > 12) return undefined;
    h = (h % 12) + (m[3].startsWith('p') ? 12 : 0);
  } else if (m[2] === undefined) return undefined;
  return h < 24 && min < 60 ? toIsoTime({ h, min }) : undefined;
}
