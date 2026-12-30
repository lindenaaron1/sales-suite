import { MY_EVENTS, type CalendarItem, type CalendarRecord, type ObjectCalendar } from '@sales-suite/platform/calendar-api';
import type { RecordView } from '@sales-suite/platform/api';
import type { FilterItem, QuerySpec } from '@sales-suite/platform';
import { dayIn, UnknownNameError } from '@sales-suite/platform/records';
import { isDay } from '@sales-suite/app-builder';
import type { SalesCall } from '../http/route.js';
import { findList, listSpec } from '../lists/list-query.js';
import { typeOf } from '../records/display.js';

const MOST_EVENTS = 1000;
const MOST_RECORDS = 500;
const HOUR = 3_600_000;
const EVENT_FIELDS = ['StartDateTime', 'EndDateTime', 'IsAllDayEvent', 'Subject', 'WhoId', 'WhatId', 'Location', 'LastModifiedDate'];

/** Days of the person's own clock; `to` is the day after the last one. */
export interface Days { readonly from: string; readonly to: string }
export interface Found { readonly items: readonly CalendarItem[]; readonly more: boolean }

export const shifted = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Everything that touches these days: it starts before their end, and it starts or ends after their beginning. */
function within(spec: QuerySpec, start: string, end: string | null, { from, to }: Days): QuerySpec {
  const filters: FilterItem[] = [...spec.filters ?? []];
  const add = (item: FilterItem): number => filters.push(item);
  const before = spec.logic?.trim() || filters.map((_, i) => i + 1).join(' AND ');
  const starts = add({ field: start, operator: 'lessThan', value: to });
  const later = [start, ...(end ? [end] : [])].map((field) => add({ field, operator: 'greaterOrEqual', value: from }));
  return { ...spec, filters, logic: `${before ? `(${before}) AND ` : ''}${starts} AND (${later.join(' OR ')})` };
}

const MIDNIGHT = /T00:00:00(\.0+)?Z$/;
/** The days of an all-day event. One that was imported may keep them as midnight in UTC, whatever the time zone; the event window keeps the moment that was typed. */
export function daysOf(start: string, end: string, timeZone: string): Days {
  const inUtc = MIDNIGHT.test(start) && MIDNIGHT.test(end);
  const [first, last] = [start, end].map((at) => (inUtc ? at.slice(0, 10) : dayIn(new Date(at), timeZone))) as [string, string];
  return { from: first, to: last < first ? first : last };
}

export async function events({ views, user }: SalesCall, days: Days): Promise<Found> {
  // A day more on each side: an all-day event kept in UTC can lie just outside in the person's time zone.
  const wide = { from: shifted(days.from, -1), to: shifted(days.to, 1) };
  const { records } = await views.query({ ...within({ object: 'Event', fields: EVENT_FIELDS }, 'StartDateTime', 'EndDateTime', wide), sort: [{ field: 'StartDateTime', direction: 'asc' }], limit: MOST_EVENTS + 1 });
  const items = records.slice(0, MOST_EVENTS).flatMap((view): CalendarItem[] => {
    const start = text(view.values['StartDateTime']);
    if (!start) return [];
    const end = text(view.values['EndDateTime']) ?? start;
    const allDay = view.values['IsAllDayEvent'] === true;
    const place = allDay ? daysOf(start, end, user.timeZone) : null;
    // One that ends at midnight is not on the day that begins then.
    const last = new Date(Math.max(Date.parse(start), Date.parse(end) - 1));
    const on = place ?? { from: dayIn(new Date(start), user.timeZone), to: dayIn(last, user.timeZone) };
    if (on.from >= days.to || on.to < days.from) return [];
    return [{ calendar: MY_EVENTS, allDay, start: place?.from ?? start, end: place?.to ?? end, record: recordOf(view, 'Subject') }];
  });
  return { items, more: records.length > MOST_EVENTS };
}

function recordOf({ object, id, values, display, access }: RecordView, nameField: string): CalendarRecord {
  const other = (field: string): CalendarRecord['who'] => ((to) => (to ? { id: to, name: display[field] ?? '' } : null))(object === 'Event' ? text(values[field]) : null);
  return {
    object, id, title: display[nameField] ?? '', lastModified: text(values['LastModifiedDate']), who: other('WhoId'), what: other('WhatId'), location: object === 'Event' ? text(values['Location']) : null,
    mayEdit: access.edit, mayDelete: access.delete,
  };
}

/** The records of an object as a calendar. A record without an end field takes its day, or one hour. */
export async function objectItems(call: SalesCall, { id, object, startField, endField, list: listName, nameField }: ObjectCalendar, days: Days, most = MOST_RECORDS): Promise<Found> {
  const { views } = call;
  const start = await views.schemas.mustField(object, startField);
  for (const field of [endField, nameField]) if (field) await views.schemas.mustField(object, field);
  const list = listName ? await findList(call, object, listName) : null;
  if (listName && !list) throw new UnknownNameError('INVALID_FIELD', 'The list view of this calendar is gone.');
  const fields = [...new Set([nameField, startField, ...(endField ? [endField] : []), 'LastModifiedDate'])];
  const spec = within(listSpec(object, list?.body ?? {}, fields, {}), startField, endField, days);
  const { records } = await views.query({ ...spec, sort: [{ field: startField, direction: 'asc' }], limit: most + 1, withTotal: false });
  const allDay = typeOf(start) === 'date';
  const items = records.slice(0, most).flatMap((record): CalendarItem[] => {
    const from = text(record.values[startField]);
    if (!from || (allDay && !isDay(from))) return [];
    const to = (endField && text(record.values[endField])) || (allDay ? from : new Date(Date.parse(from) + HOUR).toISOString());
    return [{ calendar: id, allDay, start: from, end: to < from ? from : to, record: recordOf(record, nameField) }];
  });
  return { items, more: records.length > most };
}
