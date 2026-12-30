import type { CalendarItem } from '../../../../packages/platform/src/calendar-api.js';
import { MONTHS, WEEKDAYS, addDays, addMonths, compareDates, formatClock, momentAt, monthGrid, parseIsoDate, toIsoDate, wallClock, weekday, type HM, type YMD } from '../../ui/format';

export const VIEWS = ['day', 'week', 'month'] as const;
export type CalendarView = (typeof VIEWS)[number];
export const VIEW_NAMES: Readonly<Record<CalendarView, string>> = { day: 'Day', week: 'Week', month: 'Month' };

const DAY_MINUTES = 24 * 60;
const HOUR = 3_600_000;
/** So short an event still has room for its words. */
const LEAST_MINUTES = 30;

export function placeIn(search: string, today: YMD, usual: CalendarView = 'week'): { readonly view: CalendarView; readonly date: YMD } {
  const query = new URLSearchParams(search);
  return { view: VIEWS.find((v) => v === query.get('view')) ?? VIEWS.find((v) => v === usual) ?? 'week', date: parseIsoDate(query.get('startDate')) ?? today };
}

export function daysShown(view: CalendarView, date: YMD): readonly YMD[] {
  if (view === 'month') return monthGrid(date.y, date.m).flat();
  if (view !== 'week') return [date];
  const sunday = addDays(date, -weekday(date));
  return Array.from({ length: 7 }, (_, i) => addDays(sunday, i));
}

/** The same place one week, month or day on. A month's address is its first day, so that the 31st leads to every month. */
export function stepped(view: CalendarView, date: YMD, by: 1 | -1): YMD {
  return view === 'month' ? addMonths({ ...date, d: 1 }, by) : addDays(date, view === 'week' ? 7 * by : by);
}

export const longDay = ({ y, m, d }: YMD): string => `${MONTHS[m - 1]} ${d}, ${y}`;
export const fullDay = (date: YMD): string => `${WEEKDAYS[weekday(date)]}, ${longDay(date)}`;

export function titleOf(view: CalendarView, date: YMD): string {
  const days = daysShown(view, date);
  switch (view) {
    case 'week': return `${longDay(days[0]!)}–${longDay(days.at(-1)!)}`;
    case 'month': return `${MONTHS[date.m - 1]} ${date.y}`;
    case 'day': return longDay(date);
  }
}

/** "GMT −6" at noon of that day: the clock may change in the night. */
export function zoneText(timeZone: string, date: YMD): string {
  const noon = Date.UTC(date.y, date.m - 1, date.d, 12);
  const { date: d, time } = wallClock(noon, timeZone)!;
  const minutes = Math.round((Date.UTC(d.y, d.m - 1, d.d, time.h, time.min) - noon) / 60_000);
  const size = Math.abs(minutes);
  return `GMT ${minutes < 0 ? '−' : '+'}${Math.floor(size / 60)}${size % 60 ? `:${String(size % 60).padStart(2, '0')}` : ''}`;
}

const minutesOf = ({ h, min }: HM): number => h * 60 + min;
export const timeAt = (minutes: number): HM => ({ h: Math.floor(minutes / 60), min: minutes % 60 });

/** Where an item stands on the days: its first and last day, and the minutes of the clock on them. */
export interface Stay { readonly item: CalendarItem; readonly first: YMD; readonly last: YMD; readonly from: number; readonly to: number; readonly long: boolean }

export function stayOf(item: CalendarItem, timeZone: string): Stay | null {
  if (item.allDay) {
    const [first, last] = [parseIsoDate(item.start), parseIsoDate(item.end)];
    return first && last ? { item, first, last, from: 0, to: DAY_MINUTES, long: true } : null;
  }
  const [start, end] = [wallClock(item.start, timeZone), wallClock(item.end, timeZone)];
  if (!start || !end) return null;
  const from = minutesOf(start.time);
  let last = end.date;
  let to = minutesOf(end.time);
  // Midnight belongs to the day that ends with it.
  if (to === 0 && compareDates(end.date, start.date) > 0) { last = addDays(end.date, -1); to = DAY_MINUTES; }
  return { item, first: start.date, last, from, to, long: Date.parse(item.end) - Date.parse(item.start) >= 24 * HOUR };
}

/** One day's part of an item on the grid of hours. */
export interface Piece { readonly stay: Stay; readonly top: number; readonly bottom: number; readonly isLast: boolean; readonly column: number; readonly columns: number }

/** The items of one day: those that overlap stand side by side, each in the first column that is free. */
export function piecesOn(day: YMD, stays: readonly Stay[]): Piece[] {
  const parts = stays.filter((s) => !s.long && compareDates(s.first, day) <= 0 && compareDates(s.last, day) >= 0).map((stay) => {
    const isLast = compareDates(stay.last, day) === 0;
    const top = Math.min(compareDates(stay.first, day) === 0 ? stay.from : 0, DAY_MINUTES - LEAST_MINUTES);
    return { stay, top, bottom: Math.max(isLast ? stay.to : DAY_MINUTES, top + LEAST_MINUTES), isLast };
  }).sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const out: Piece[] = [];
  let group: Omit<Piece, 'columns'>[] = [];
  let ends: number[] = [];
  const close = (): void => {
    out.push(...group.map((p) => ({ ...p, columns: ends.length })));
    group = [];
    ends = [];
  };
  for (const part of parts) {
    if (ends.every((end) => end <= part.top)) close();
    const free = ends.findIndex((end) => end <= part.top);
    const column = free < 0 ? ends.length : free;
    ends[column] = part.bottom;
    group.push({ ...part, column });
  }
  close();
  return out;
}

/** How far the end of a piece can be pulled: from its real end, which a short event is drawn longer than. */
export const stretchOf = ({ stay, top }: Piece): readonly [least: number, most: number] => [Math.min(top + 15 - stay.to, 0), DAY_MINUTES - stay.to];

/** The bottom of a piece while its end is pulled by `minutes`. */
export const stretchedTo = ({ stay, top, bottom }: Piece, minutes: number): number => (minutes === 0 ? bottom : Math.max(stay.to + minutes, top + LEAST_MINUTES));

/** An item as a bar across the columns `from` to `to` of a row of days, in the lane `lane`. */
export interface Bar { readonly stay: Stay; readonly from: number; readonly to: number; readonly lane: number }

/** The longest stand on top; after them by the clock. */
export function barsOn(days: readonly YMD[], stays: readonly Stay[]): Bar[] {
  const found = stays.flatMap((stay) => {
    const on = days.map((d) => compareDates(d, stay.first) >= 0 && compareDates(d, stay.last) <= 0);
    return on.includes(true) ? [{ stay, from: on.indexOf(true), to: on.lastIndexOf(true) }] : [];
  });
  const timed = (s: Stay): number => (s.long ? 0 : 1);
  found.sort((a, b) => a.from - b.from || timed(a.stay) - timed(b.stay) || b.to - a.to || a.stay.from - b.stay.from);
  const lanes: number[] = [];
  return found.map((bar) => {
    const free = lanes.findIndex((end) => end < bar.from);
    const lane = free < 0 ? lanes.length : free;
    lanes[lane] = bar.to;
    return { ...bar, lane };
  });
}

/** How much of a week's bars fits in `room` lanes: when it is too much, the last lane says how many more there are. */
export function fitted(bars: readonly Bar[], days: number, room: number): { readonly shown: readonly Bar[]; readonly more: readonly number[] } {
  const all = bars.reduce((most, b) => Math.max(most, b.lane + 1), 0);
  const shown = all <= room ? bars : bars.filter((b) => b.lane < room - 1);
  const left = bars.filter((b) => !shown.includes(b));
  return { shown, more: Array.from({ length: days }, (_, i) => left.filter((b) => b.from <= i && b.to >= i).length) };
}

/** What an event gets when its block is let go `days` and `minutes` further on. It lasts as long as before. */
export function movedBy(item: CalendarItem, days: number, minutes: number, timeZone: string): { readonly start: string; readonly end: string } {
  const at = wallClock(item.start, timeZone)!;
  const whole = minutesOf(at.time) + minutes;
  const over = Math.floor(whole / DAY_MINUTES);
  const start = momentAt({ date: addDays(at.date, days + over), time: timeAt(whole - over * DAY_MINUTES) }, timeZone);
  return { start, end: new Date(Date.parse(start) + Date.parse(item.end) - Date.parse(item.start)).toISOString() };
}

/** The new end, at least a quarter of an hour after the start. */
export function endedAt(item: CalendarItem, minutes: number, timeZone: string): string {
  const { last } = stayOf(item, timeZone)!;
  const end = minutes >= DAY_MINUTES ? momentAt({ date: addDays(last, 1), time: { h: 0, min: 0 } }, timeZone) : momentAt({ date: last, time: timeAt(minutes) }, timeZone);
  return new Date(Math.max(Date.parse(end), Date.parse(item.start) + HOUR / 4)).toISOString();
}

export const hourLater = (moment: string): string => new Date(Date.parse(moment) + HOUR).toISOString();

/** That day with the hour that comes next on the clock. */
export function nextHourOn(day: YMD, now: number, timeZone: string): string {
  return momentAt({ date: day, time: { h: Math.min(wallClock(now, timeZone)!.time.h + 1, 23), min: 0 } }, timeZone);
}

/** "9:00 AM", as short as it can be: "9am", "9:30am". */
export function shortTime(minutes: number): string {
  const { h, min } = timeAt(minutes % DAY_MINUTES);
  return `${h % 12 || 12}${min ? `:${String(min).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

const MINUTE_MS = 60_000;
/** How long it is, for the one night a year when the clock can't tell: "1:30 AM – 1:30 AM" may be a whole hour. */
function realLength(from: string, to: string, shown: number): string {
  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / MINUTE_MS);
  if (minutes === shown) return '';
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return ` (${[hours && `${hours} ${hours === 1 ? 'hour' : 'hours'}`, rest && `${rest} minutes`].filter(Boolean).join(' ')})`;
}

/** "Tuesday, December 22, 2026, 9:00 AM – 10:00 AM" */
export function whenText({ item, first, last }: Stay, timeZone: string): string {
  const same = compareDates(first, last) === 0;
  if (item.allDay) return same ? `${fullDay(first)}, All Day` : `${fullDay(first)} – ${fullDay(last)}, All Day`;
  const [start, end] = [wallClock(item.start, timeZone)!, wallClock(item.end, timeZone)!];
  const minutes = (end.time.h - start.time.h) * 60 + end.time.min - start.time.min;
  return same ? `${fullDay(first)}, ${formatClock(start.time)} – ${formatClock(end.time)}${realLength(item.start, item.end, minutes)}` : `${fullDay(start.date)}, ${formatClock(start.time)} – ${fullDay(end.date)}, ${formatClock(end.time)}`;
}

export const sameDay = (a: YMD, b: YMD): boolean => compareDates(a, b) === 0;
export const isoOf = toIsoDate;
