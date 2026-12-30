import type { ConvertRequest, ConvertSettings } from '../../../../packages/platform/src/api.js';
import type { RecordValues } from '../../../../packages/platform/src/contracts.js';
import { momentAt, parseIsoDate, parseIsoTime } from '../../ui/format';


export interface Choice {
  readonly mode: 'new' | 'existing';
  /** The name of the new one; a contact is named after the lead. */
  readonly name: string;
  readonly id: string | null;
}
export interface TaskForm {
  readonly subject: string;
  readonly due: string | null;
  readonly comments: string;
  readonly status: string;
  readonly priority: string;
  readonly reminder: boolean;
  readonly remindDay: string | null;
  readonly remindTime: string | null;
}
export interface ConvertForm {
  readonly ownerId: string | null;
  readonly account: Choice;
  readonly contact: Choice;
  readonly opportunity: Choice;
  readonly noOpportunity: boolean;
  /** The lead's notes, files, tasks and e-mails go to every new record, whoever reads it. */
  readonly showToAll: boolean;
  readonly task: TaskForm;
}
export type Problem = 'owner' | 'account' | 'contact' | 'opportunity' | 'reminder';

/** The opportunity the sales already made for this lead, with the account it is in. */
export interface LinkedOpportunity { readonly id: string; readonly accountId: string | null }

/** The names that the design "Lead conversion" takes from the lead, and what the fields of a new task start with. */
export interface StartWith { readonly account: string; readonly opportunity: string; readonly status: string; readonly priority: string }

/** `noOpportunity`: opportunities are closed to the person, so the window has no part for one. */
export function startOf(userId: string, today: string, { account, opportunity, status, priority }: StartWith, linked: LinkedOpportunity | null = null, noOpportunity = false): ConvertForm {
  const made = (name: string, id: string | null = null): Choice => ({ mode: id ? 'existing' : 'new', name, id });
  return {
    ownerId: userId, account: made(account, linked?.accountId), contact: made(''), opportunity: made(opportunity, linked?.id), noOpportunity, showToAll: false,
    task: { subject: '', due: today, comments: '', status, priority, reminder: false, remindDay: today, remindTime: '08:00' },
  };
}

const EMPTY = 'Complete this field.';

export function problemsOf(form: ConvertForm): Partial<Record<Problem, string>> {
  const problems: Partial<Record<Problem, string>> = {};
  if (!form.ownerId) problems.owner = EMPTY;
  if (form.account.mode === 'new' ? !form.account.name.trim() : !form.account.id) problems.account = form.account.mode === 'new' ? EMPTY : 'Choose an account.';
  if (form.contact.mode === 'existing' && !form.contact.id) problems.contact = 'Choose a contact.';
  if (!form.noOpportunity && (form.opportunity.mode === 'new' ? !form.opportunity.name.trim() : !form.opportunity.id)) problems.opportunity = form.opportunity.mode === 'new' ? EMPTY : 'Choose an opportunity.';
  if (form.task.subject.trim() && form.task.reminder && !form.task.remindDay) problems.reminder = EMPTY;
  return problems;
}

/** The task is made only when it has a subject. */
function taskOf({ subject, due, comments, status, priority, reminder, remindDay, remindTime }: TaskForm, timeZone: string): RecordValues | null {
  if (!subject.trim()) return null;
  const day = reminder ? parseIsoDate(remindDay) : null;
  return {
    Subject: subject.trim(), ActivityDate: due, Description: comments.trim() || null, Status: status, Priority: priority,
    ...(day && { IsReminderSet: true, ReminderDateTime: momentAt({ date: day, time: parseIsoTime(remindTime) ?? { h: 8, min: 0 } }, timeZone) }),
  };
}

export function requestOf(form: ConvertForm, convertedStatus: string, timeZone: string): ConvertRequest {
  const pick = ({ mode, id, name }: Choice): { readonly id: string } | { readonly create: RecordValues } => (mode === 'existing' && id ? { id } : { create: name.trim() ? { Name: name.trim() } : {} });
  return {
    account: pick(form.account), contact: pick(form.contact), opportunity: form.noOpportunity ? null : pick(form.opportunity),
    ownerId: form.ownerId ?? '', convertedStatus, task: taskOf(form.task, timeZone), ...(form.showToAll && { showToAll: true }),
  };
}

export const SHOW_TO_ALL = 'Show the notes, files, tasks and e-mails of this lead to everybody who sees the account';

/**
 * What becomes of the lead's notes, files, tasks and e-mails while the box above is empty, said before the button is
 * pressed. Null where they go to every new record anyway: one person works alone, or nobody more reads those records.
 */
export function keptWords(takes: ConvertSettings['takes'], noOpportunity: boolean, nameOf: (object: string) => string): string | null {
  if (!takes) return null;
  const to = (['Contact', noOpportunity ? 'Account' : 'Opportunity'] as const).filter((object) => takes.includes(object));
  if (to.length === 2) return null;
  const why = 'because more people read the other new records than read this lead.';
  return to.length === 1 ? `Without this they go to the ${nameOf(to[0]!).toLowerCase()} only, ${why}` : `Without this they stay on the converted lead, ${why}`;
}
