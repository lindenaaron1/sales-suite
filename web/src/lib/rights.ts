import type { ActionView, SessionView } from '../../../packages/platform/src/api.js';
import type { ProgramRight, RecordRight, TeamMode } from '../../../packages/platform/src/team-api.js';

/** What the person may do, for the buttons of a page. The server decides again with every request. */
export interface Allowed {
  /** There is a team: records have owners who are different people. */
  readonly team: boolean;
  readonly admin: boolean;
  readonly program: Readonly<Record<ProgramRight, boolean>>;
  readonly may: (object: string, right: RecordRight) => boolean;
}

const ADMIN = 'users.manage';
/** `Lead.create`: one right on one object. */
const OF_OBJECT = /^(\w+)\.(see|create|edit|delete|import|export|none)$/;
const all = (): boolean => true;

/**
 * Read from the session: `permissions` holds `users.manage` for an admin, `reports` and `transfer`, and one line for each
 * right on an object, such as `Lead.create`; `Lead.none` when there is no right at all.
 * An object that was made here and that no line speaks about is closed to the person. For any other object without a line every
 * button is there, and the server refuses.
 */
export function allowedOf(session: Pick<SessionView, 'user' | 'can'>, mode: TeamMode): Allowed {
  if (mode === 'solo') return { team: false, admin: true, program: { builder: true, reports: true, transfer: true }, may: all };
  const held = new Set(session.user.permissions ?? []);
  const admin = held.has(ADMIN);
  const told = new Set([...held].flatMap((p) => OF_OBJECT.exec(p)?.[1] ?? []));
  return {
    team: true, admin,
    program: { builder: session.can.builder, reports: admin || told.size === 0 || held.has('reports'), transfer: admin || held.has('transfer') },
    may: admin ? all : (object, right) => held.has(`${object}.${right}`) || (!told.has(object) && (told.size === 0 || !object.endsWith('__c'))),
  };
}

const REPORTS = new Set(['reports', 'dashboards']);
/** The session as the pages of an app use it: without the right to reports, the tabs Reports and Dashboards are not there. */
export function withOwnTabs<T extends Pick<SessionView, 'user' | 'can' | 'tabs'>>(session: T, mode: TeamMode): T {
  if (!session.tabs || allowedOf(session, mode).program.reports) return session;
  return { ...session, tabs: session.tabs.filter((tab) => !REPORTS.has(String((tab.body as { readonly component?: unknown }).component))) };
}

/** The standard buttons that make a record of another object than the one they stand on. */
const MAKES: Readonly<Record<string, string>> = {
  NewTask: 'Task', LogACall: 'Task', FollowUpTask: 'Task', NewEvent: 'Event', FollowUpEvent: 'Event', NewNote: 'Note',
  NewContact: 'Contact', NewOpportunity: 'Opportunity', NewAccount: 'Account', NewLead: 'Lead', NewCampaign: 'Campaign',
};
const NEEDS: Readonly<Record<string, RecordRight>> = {
  New: 'create', Clone: 'create', Import: 'import', Export: 'export', Edit: 'edit', ChangeStatus: 'edit', Convert: 'edit', CompleteTask: 'edit', Delete: 'delete',
};
type Pressed = Pick<ActionView, 'type' | 'target'> & { readonly body?: ActionView['body'] };

/** What a button needs: a right, and on which object. Null for one that asks for none, such as "Printable View". */
export function neededFor({ type, target, body }: Pressed, object: string): readonly [object: string, right: RecordRight] | null {
  if (type === 'quickAction') {
    const { type: kind, targetObject } = (body ?? {}) as { readonly type?: string; readonly targetObject?: string };
    return kind === 'SendEmail' ? null : kind === 'Update' ? [object, 'edit'] : [targetObject ?? object, 'create'];
  }
  if (type !== 'standard') return null;
  const made = MAKES[target];
  if (made) return [made, 'create'];
  const right = NEEDS[target];
  return right ? [object, right] : null;
}

/** Whether a button is there for the person. `access`: what the server says about the one record it stands on. */
export function mayPress(allowed: Allowed, action: Pressed, object: string, access?: { readonly edit: boolean; readonly delete: boolean }): boolean {
  if (!allowed.team) return true;
  const needed = neededFor(action, object);
  if (!needed) return true;
  const [on, right] = needed;
  if (access && on === object && (right === 'edit' || right === 'delete')) return access[right];
  return allowed.may(on, right);
}
