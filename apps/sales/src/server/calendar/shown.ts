import { MOST_CALENDAR_DAYS, MY_EVENTS, type CalendarItems } from '@sales-suite/platform/calendar-api';
import { FilterError, LogicError, UnknownNameError } from '@sales-suite/platform/records';
import { BadInput } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { calendarsOf } from './calendars.js';
import { events, objectItems, shifted, type Days, type Found } from './items.js';

/** What the calendars that are switched on hold in these days. */
export async function calendarItems(call: SalesCall): Promise<CalendarItems> {
  const days: Days = { from: call.query.day('from'), to: call.query.day('to') };
  if (days.to <= days.from || shifted(days.from, MOST_CALENDAR_DAYS) < days.to) throw new BadInput(`A calendar shows 1 to ${MOST_CALENDAR_DAYS} days.`);
  const { own, hidden } = await calendarsOf(call);
  const isShown = (key: string): boolean => !hidden.includes(key);

  const found: Found[] = [];
  const broken: string[] = [];
  if (isShown(MY_EVENTS)) found.push(await events(call, days));
  for (const calendar of own.filter((c) => isShown(c.id))) {
    try {
      found.push(await objectItems(call, calendar, days));
    } catch (error) {
      if (!(error instanceof UnknownNameError || error instanceof FilterError || error instanceof LogicError)) throw error;
      broken.push(calendar.id);
    }
  }
  return { items: found.flatMap((f) => f.items), more: found.some((f) => f.more), broken };
}
