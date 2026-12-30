import type { FlowScheduledPath, FlowStart, FlowWaitEvent } from './metadata.js';
import type { Scope } from './scope.js';
import { instantOf, wallOf } from '../records/query/dates.js';
import { addDays, dayIn, startOfDay } from './values.js';

const MINUTE = 60_000;
export const DAY = 1440 * MINUTE;
const UNITS: Record<string, number> = { minutes: MINUTE, hours: 60 * MINUTE };

/** Days and months are those of the calendar in the time zone: the clock shows the same time, also when daylight saving begins or ends in between. */
function later(from: Date, amount: number, unit: string, timeZone: string): Date {
  const length = UNITS[unit.toLowerCase().replace(/([^s])$/, '$1s')];
  if (length !== undefined) return new Date(from.getTime() + amount * length);
  const at = new Date(wallOf(from, timeZone));
  if (/^month/i.test(unit)) {
    const day = at.getUTCDate();
    at.setUTCDate(1);
    at.setUTCMonth(at.getUTCMonth() + amount);
    at.setUTCDate(Math.min(day, new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate()));
  } else at.setTime(at.getTime() + amount * 1440 * MINUTE);
  return instantOf(at.getTime(), timeZone);
}

/** When a wait element goes on: a fixed time, a time from a field, or an amount of time from now. */
export function waitUntil(scope: Scope, event: FlowWaitEvent): Date | null {
  const input = (name: string): string | null => {
    const value = scope.given(event.inputParameters?.find((p) => p.name.toLowerCase() === name.toLowerCase())?.value);
    return value === null || typeof value === 'object' ? null : String(value);
  };
  const base = event.resumeDateReference ? scope.value(event.resumeDateReference)
    : event.resumeDate ? `${event.resumeDate}${event.resumeTime ? `T${event.resumeTime}` : ''}` : input('AlarmTime') ?? null;
  const offset = event.offset ?? Number(input('TimeOffset') ?? 0);
  const unit = event.offsetUnit ?? input('TimeOffsetUnit') ?? 'Days';
  if (base === null) return event.offset || input('TimeOffset') ? later(scope.run.ctx.now, offset, unit, scope.timeZone) : null;
  const text = String(base);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(text) ? startOfDay(text, scope.timeZone) : new Date(text);
  return Number.isNaN(from.getTime()) ? null : later(from, offset, unit, scope.timeZone);
}

/** When a scheduled path of a record-triggered automation runs; null when its date field is blank. */
export function pathTime(path: FlowScheduledPath, field: string | number | boolean | null, now: Date, timeZone: string): Date | null {
  if (path.pathType === 'AsyncAfterCommit') return now;
  let from = now;
  if (path.timeSource === 'RecordField') {
    if (field === null) return null;
    const text = String(field);
    from = /^\d{4}-\d{2}-\d{2}$/.test(text) ? startOfDay(text, timeZone) : new Date(text);
  }
  return later(from, path.offsetNumber ?? 0, path.offsetUnit ?? 'Days', timeZone);
}

/** Whether the date or time of a record's field is in the past. A day is over when the next one begins. */
export function isOver(field: string | number | boolean | null, now: Date, timeZone: string): boolean {
  const text = String(field);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text < dayIn(now, timeZone) : new Date(text) < now;
}

/** From when on a path that ran for this date is left out because all of it is over: two days after the date or its own time, whichever is later. */
export const overAt = (field: string, runAt: string): string => new Date(Math.max(new Date(field).getTime() + 3 * DAY, new Date(runAt).getTime() + 2 * DAY)).toISOString();

/** The latest time a schedule-triggered automation should have run by now, or null when that is before its start. */
export function lastDue(schedule: NonNullable<FlowStart['schedule']>, now: Date, timeZone: string): Date | null {
  const [hour, minute] = schedule.startTime.split(':').map(Number) as [number, number];
  const at = (day: string): Date => {
    const midnight = startOfDay(day, timeZone).getTime();
    const guess = new Date(midnight + (hour * 60 + minute) * MINUTE);
    // On the days the clocks change, midnight plus the hours is off by one hour.
    const shown = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' }).formatToParts(guess);
    const wall = Number(shown.find((p) => p.type === 'hour')!.value) * 60 + Number(shown.find((p) => p.type === 'minute')!.value);
    return new Date(guess.getTime() - (wall - (hour * 60 + minute)) * MINUTE);
  };
  const first = schedule.startDate.slice(0, 10);
  if (schedule.frequency === 'Once') return at(first) <= now ? at(first) : null;
  const weekday = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
  for (let day = dayIn(now, timeZone), back = 0; back < 9 && day >= first; day = addDays(day, -1), back += 1) {
    const runs = schedule.frequency === 'Daily' || (schedule.frequency === 'Weekdays' && weekday(day) >= 1 && weekday(day) <= 5)
      || (schedule.frequency === 'Weekly' && weekday(day) === weekday(first));
    if (runs && at(day) <= now) return at(day);
  }
  return null;
}
