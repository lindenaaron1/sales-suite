import { dayIn, startOfDay } from '@sales-suite/platform/records';
import type { SubscriptionSchedule } from '@sales-suite/platform/subscriptions-api';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Every schedule has a day in here: the longest wait is from one month's day to the next one's. */
const LOOK_AHEAD_DAYS = 62;

export type When = Omit<SubscriptionSchedule, 'email'>;

/** The minutes since midnight that a clock in the zone shows. */
function clockIn(at: Date, timeZone: string): number {
  const [hour = 0, minute = 0] = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at).split(':').map(Number);
  return hour * 60 + minute;
}

/** The instant a clock in the zone shows this hour. An hour that daylight saving skips becomes the next one. */
function hourOf(day: string, hour: number, timeZone: string): Date {
  const guess = new Date(startOfDay(day, timeZone).getTime() + hour * HOUR);
  // On the two days a year the clocks change, midnight plus the hours is an hour off, or half an hour in some places.
  const off = ((hour * 60 - clockIn(guess, timeZone) + 36 * 60) % (24 * 60)) - 12 * 60;
  const moved = new Date(guess.getTime() + off * MINUTE);
  return clockIn(moved, timeZone) === hour * 60 ? moved : guess;
}

const lastDayOfMonth = (day: Date): number => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();

function fits(day: Date, { frequency, weekdays, monthDay }: When): boolean {
  if (frequency === 'daily') return true;
  return frequency === 'weekly' ? weekdays.includes(day.getUTCDay()) : day.getUTCDate() === Math.min(monthDay, lastDayOfMonth(day));
}

/** The first time after `after` that the schedule is due. */
export function nextDue(when: When, after: Date, timeZone: string): Date {
  const today = Date.parse(`${dayIn(after, timeZone)}T00:00:00Z`);
  for (let i = 0; i <= LOOK_AHEAD_DAYS; i++) {
    const day = new Date(today + i * DAY);
    if (!fits(day, when)) continue;
    const at = hourOf(day.toISOString().slice(0, 10), when.hour, timeZone);
    if (at > after) return at;
  }
  throw new Error('This schedule is never due.');
}
