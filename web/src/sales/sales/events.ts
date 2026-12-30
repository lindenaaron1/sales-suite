import type { RecordView } from '../../../../packages/platform/src/api.js';
import type { FilterItem } from '../../../../packages/platform/src/contracts.js';
import { addDays, momentAt, todayIn, toIsoDate } from '../../ui';
import type { Crm } from '../api/client';

const midnight = { h: 0, min: 0 };
/**
 * The person's events of today that are not over, the first `limit` of them. An all-day event lasts the whole day,
 * though it ends at the midnight its last day begins with: here, or in UTC when it was imported.
 */
export async function eventsOfToday(crm: Pick<Crm, 'query'>, userId: string, timeZone: string, limit: number, now = new Date()): Promise<readonly RecordView[]> {
  const today = todayIn(timeZone, now.getTime());
  const tomorrow = addDays(today, 1);
  const filters: readonly FilterItem[] = [
    { field: 'OwnerId', operator: 'equals', value: userId },
    { field: 'EndDateTime', operator: 'greaterOrEqual', value: now.toISOString() },
    { field: 'StartDateTime', operator: 'lessThan', value: momentAt({ date: tomorrow, time: midnight }, timeZone) },
    { field: 'IsAllDayEvent', operator: 'equals', value: true },
    { field: 'EndDateTime', operator: 'greaterOrEqual', value: momentAt({ date: today, time: midnight }, timeZone) },
    { field: 'EndDateTime', operator: 'greaterOrEqual', value: `${toIsoDate(today)}T00:00:00.000Z` },
    { field: 'StartDateTime', operator: 'lessThan', value: `${toIsoDate(tomorrow)}T00:00:00.000Z` },
  ];
  const { records } = await crm.query({
    object: 'Event', fields: ['Subject', 'StartDateTime', 'EndDateTime', 'IsAllDayEvent', 'WhoId', 'WhatId'], filters, logic: '1 AND ((2 AND 3 AND NOT 4) OR (4 AND 3 AND 7 AND (5 OR 6)))',
    sort: [{ field: 'StartDateTime', direction: 'asc' }], limit,
  });
  return records;
}
