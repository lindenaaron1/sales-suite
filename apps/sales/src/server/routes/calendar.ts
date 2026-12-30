import { calendarsOf, changeCalendar, deleteCalendar, makeCalendar, saveSettings } from '../calendar/calendars.js';
import { calendarItems } from '../calendar/shown.js';
import { routesFor } from '../http/route.js';

/** The shapes are in the platform's `calendar-api.ts`. */
export const calendarRoutes = routesFor('page', [
  { method: 'GET', path: '/calendars', need: 'in', run: calendarsOf },
  { method: 'GET', path: '/calendars/items', need: 'in', run: calendarItems },
  { method: 'PUT', path: '/calendars/settings', need: 'in', run: saveSettings },
  { method: 'POST', path: '/calendars', need: 'in', run: makeCalendar },
  { method: 'PUT', path: '/calendars/:id', need: 'in', run: changeCalendar },
  { method: 'DELETE', path: '/calendars/:id', need: 'in', run: deleteCalendar },
]);
