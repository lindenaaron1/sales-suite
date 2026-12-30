import { useMemo } from 'react';
import type { CalendarItems, CalendarsView, ObjectCalendarSave } from '../../../../packages/platform/src/calendar-api.js';
import type { Method } from '../api/client';
import { useFormCrm } from '../api/context';

export interface CalendarCalls {
  readonly view: () => Promise<CalendarsView>;
  /** `to` is the day after the last one. */
  readonly items: (from: string, to: string) => Promise<CalendarItems>;
  readonly settings: (hidden: readonly string[]) => Promise<CalendarsView>;
  /** A new one without an id. */
  readonly save: (id: string | null, calendar: ObjectCalendarSave) => Promise<CalendarsView>;
  readonly remove: (id: string) => Promise<CalendarsView>;
}

export function useCalendarCalls(): CalendarCalls {
  const { send } = useFormCrm();
  return useMemo(() => {
    const ask = async <T,>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path: `/calendars${path}`, ...(body !== undefined && { body }) })).data as T;
    return {
      view: () => ask('GET', ''),
      items: (from, to) => ask('GET', `/items?from=${from}&to=${to}`),
      settings: (hidden) => ask('PUT', '/settings', { hidden }),
      save: (id, calendar) => (id ? ask('PUT', `/${id}`, calendar) : ask('POST', '', calendar)),
      remove: (id) => ask('DELETE', `/${id}`),
    };
  }, [send]);
}
