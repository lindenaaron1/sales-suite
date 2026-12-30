/**
 * The Calendar tab. Events are saved through `/records/Event`, as everywhere; the calendars around them have these routes.
 * Each change answers with the new CalendarsView.
 *
 * GET /calendars -> CalendarsView
 * GET /calendars/items?from=2026-12-20&to=2026-12-27 -> CalendarItems : what the shown calendars hold, `to` left out
 * PUT /calendars/settings { hidden } : which calendars are switched off
 * POST /calendars ObjectCalendarSave, PUT /calendars/:id ObjectCalendarSave, DELETE /calendars/:id
 */
export const MY_EVENTS = 'events';
export const MOST_CALENDARS = 50;
/** The month view shows six weeks. */
export const MOST_CALENDAR_DAYS = 45;

/** Events have a calendar of their own. */
export const WITHOUT_CALENDAR: readonly string[] = ['Event', 'EventRelation'];
/** Types of fields whose value can't stand for an item. */
export const NOT_A_NAME: readonly string[] = ['phone', 'longtextarea', 'richtext', 'encryptedstring', 'address', 'location', 'boolean', 'multipicklist'];

export interface CalendarColor { readonly value: string; readonly label: string }
/** Dark enough for white words on them. The first is that of the person's own events. */
export const CALENDAR_COLORS: readonly CalendarColor[] = [
  { value: '#0176d3', label: 'Blue' }, { value: '#7526e3', label: 'Purple' }, { value: '#0b827c', label: 'Teal' }, { value: '#ba0517', label: 'Red' }, { value: '#2e844a', label: 'Green' }, { value: '#a96404', label: 'Orange' },
  { value: '#b60554', label: 'Pink' }, { value: '#3a49da', label: 'Indigo' }, { value: '#8c4b02', label: 'Brown' }, { value: '#032d60', label: 'Navy' }, { value: '#5c5c5c', label: 'Gray' }, { value: '#6b6d00', label: 'Olive' },
];

/** A calendar made from the dates of an object. */
export interface ObjectCalendarSave {
  readonly name: string;
  readonly object: string;
  readonly startField: string;
  readonly endField: string | null;
  /** A list view of the object: only its records are shown. */
  readonly list: string | null;
  readonly nameField: string;
  /** Left out for a new one: the server takes a colour that is free. */
  readonly color?: string;
}
export interface ObjectCalendar extends ObjectCalendarSave { readonly id: string; readonly color: string }

export interface CalendarsView {
  readonly own: readonly ObjectCalendar[];
  /** Keys of the calendars that are switched off: `events`, or the id of an object's calendar. */
  readonly hidden: readonly string[];
}

/** The record behind an item. */
export interface CalendarRecord {
  readonly object: string;
  readonly id: string;
  readonly title: string;
  readonly lastModified: string | null;
  readonly who: { readonly id: string; readonly name: string } | null;
  readonly what: { readonly id: string; readonly name: string } | null;
  readonly location: string | null;
  readonly mayEdit: boolean;
  readonly mayDelete: boolean;
}
export interface CalendarItem {
  /** The key of its calendar. */
  readonly calendar: string;
  readonly allDay: boolean;
  /** Moments, or for `allDay` the first and the last day, `2026-12-22`. */
  readonly start: string;
  readonly end: string;
  readonly record: CalendarRecord;
}
export interface CalendarItems {
  readonly items: readonly CalendarItem[];
  /** There are more in these days than are given. */
  readonly more: boolean;
  /** Calendars that can't be read any more, such as one whose field or list view was deleted. */
  readonly broken: readonly string[];
}
