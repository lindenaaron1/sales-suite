import type { RecordView } from '../../../../packages/platform/src/api.js';
import { addDays, parseIsoDate, toIsoDate } from '../../ui';
import type { Crm } from '../api/client';

export type TaskChoice = 'today' | 'overdue' | 'all';
/** The person's open tasks, the earliest due date first. "Today" is the day in the time zone of the settings, which the server knows. */
export async function openTasks(crm: Crm, userId: string, which: TaskChoice): Promise<readonly RecordView[]> {
  const { records, today = '' } = await crm.query({
    object: 'Task', fields: ['Subject', 'ActivityDate', 'WhoId', 'WhatId'],
    filters: [{ field: 'IsClosed', operator: 'equals', value: false }, { field: 'OwnerId', operator: 'equals', value: userId }],
    sort: [{ field: 'ActivityDate', direction: 'asc' }], limit: 2000,
  });
  const due = (r: RecordView): string => String(r.values['ActivityDate'] ?? '');
  return records.filter((r) => which === 'all' || (which === 'today' ? due(r) === today : due(r) !== '' && due(r) < today));
}

export interface DueTask { readonly id: string; readonly opportunityId: string; readonly opportunity: string; readonly subject: string; readonly due: string }
export interface DueTasks { readonly today: string; readonly due: readonly DueTask[]; readonly upcoming: number }
/** The person's open tasks on open opportunities: past due, due today or within `ahead` days, and how many come later. */
export async function dueTasks(crm: Crm, userId: string, ahead = 0): Promise<DueTasks> {
  const { records, today = '' } = await crm.query({
    object: 'Task', fields: ['Subject', 'ActivityDate', 'WhatId', 'CreatedDate'],
    filters: [{ field: 'IsClosed', operator: 'equals', value: false }, { field: 'OwnerId', operator: 'equals', value: userId }, { field: 'WhatId', operator: 'startsWith', value: '006' }, { field: 'ActivityDate', operator: 'isNull', value: false }],
    sort: [{ field: 'ActivityDate', direction: 'asc' }, { field: 'CreatedDate', direction: 'asc' }], limit: 2000,
  });
  const ids = [...new Set(records.map((r) => String(r.values['WhatId'])))];
  if (!ids.length) return { today, due: [], upcoming: 0 };
  const open = await crm.query({ object: 'Opportunity', fields: ['Name'], filters: [{ field: 'Id', operator: 'in', value: ids }, { field: 'IsClosed', operator: 'equals', value: false }], limit: 2000 });
  const names = new Map(open.records.map((o) => [o.id, String(o.values['Name'] ?? '')]));
  const mine = records.filter((r) => names.has(String(r.values['WhatId'])));
  const day = parseIsoDate(today);
  const last = ahead && day ? toIsoDate(addDays(day, ahead)) : today;
  const due = mine.filter((r) => String(r.values['ActivityDate']) <= last).map((r): DueTask => {
    const opportunityId = String(r.values['WhatId']);
    return { id: r.id, opportunityId, opportunity: names.get(opportunityId) ?? '', subject: String(r.values['Subject'] ?? '') || '(no subject)', due: String(r.values['ActivityDate']) };
  });
  return { today, due, upcoming: mine.length - due.length };
}
