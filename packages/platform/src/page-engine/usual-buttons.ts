import type { LayoutBody } from './layout.js';

interface Described { readonly name: string }

const OF_OBJECT: Readonly<Record<string, readonly string[]>> = {
  Account: ['NewContact', 'NewOpportunity', 'Edit', 'Delete', 'AddToActionableList', 'AssignLabel', 'FindDup', 'PrintableView'],
  Contact: ['NewOpportunity', 'Edit', 'AddToCampaign', 'Delete', 'AddToActionableList', 'AssignLabel', 'FindDup', 'PrintableView'],
  Campaign: ['Edit', 'Delete', 'Clone', 'AssignLabel', 'PrintableView'],
  Task: ['CompleteTask', 'Task.EditDescription', 'Task.Defer', 'FollowUpTask', 'Task.UpdateStatus', 'Task.UpdatePriority', 'Edit', 'Delete', 'FollowUpEvent', 'EditLabels'],
  ActionableList: ['Edit', 'Delete'],
  UserDefinedLabel: ['AssignLabel', 'Edit', 'Delete'],
  // The one person of the program is never deleted or copied.
  User: ['Edit', 'PrintableView'],
};

/** A layout that has no list of buttons shows the usual ones. An empty list is somebody's choice and stays empty. */
export function withUsualButtons({ name }: Described, layout: LayoutBody): LayoutBody {
  if (layout.platformActionList) return layout;
  const names = OF_OBJECT[name] ?? ['Edit', 'Delete', 'Clone', 'PrintableView'];
  const shown = names.filter((n) => !layout.excludeButtons?.includes(n));
  return { ...layout, platformActionList: { platformActionListItems: shown.map((actionName, sortOrder) => ({ actionName, actionType: 'StandardButton', sortOrder })) } };
}

/** A page never puts a layout's e-mail, event, task and call buttons in the header, not even on a page without the activity panel, such as the opportunity's. */
const ACTIVITY_ACTIONS: ReadonlySet<string> = new Set(['SendEmail', 'NewEvent', 'NewTask', 'LogACall']);

/** The event layout lists these too, but an event shows only New Opportunity, Edit and Delete. */
const NOT_ON_EVENTS: ReadonlySet<string> = new Set(['PrintableView', 'DeleteFromThisEventOnwards', 'DeleteSeries']);

/** The actions a page layout puts in the header of a record page, in order. */
export function headerActions(object: string | null, layout: LayoutBody | null | undefined): readonly string[] {
  return [...layout?.platformActionList?.platformActionListItems ?? []].sort((a, b) => a.sortOrder - b.sortOrder).map((a) => a.actionName)
    .filter((name) => !ACTIVITY_ACTIONS.has(name) && !(object === 'Event' && NOT_ON_EVENTS.has(name)));
}
