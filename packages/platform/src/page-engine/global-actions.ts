/** An activity or a short new record that can be started from anywhere: from the "+" menu, the Activities component and a button. */
export interface GlobalAction {
  readonly name: string;
  /** The usual name. The action's design gives the one that shows; without a design it is a text. */
  readonly label: string;
  readonly design: string | null;
  readonly icon: string;
}

/** What the "+" menu holds and in which order, until the app's settings say otherwise. */
export const GLOBAL_ACTIONS: readonly GlobalAction[] = [
  { name: 'NewEvent', label: 'New Event', design: 'Event.NewEvent', icon: 'standard:event' },
  { name: 'NewTask', label: 'New Task', design: 'Task.NewTask', icon: 'standard:task' },
  { name: 'NewContact', label: 'New Contact', design: 'Contact.NewContact', icon: 'standard:contact' },
  { name: 'LogACall', label: 'Log a Call', design: 'Task.LogACall', icon: 'standard:log_a_call' },
  { name: 'NewOpportunity', label: 'New Opportunity', design: 'Opportunity.NewOpportunity', icon: 'standard:opportunity' },
  { name: 'SendEmail', label: 'Email', design: null, icon: 'standard:email' },
];
export const globalAction = (name: string): GlobalAction | undefined => GLOBAL_ACTIONS.find((a) => a.name === name);

/** The "+" menu of an app. An empty list in its settings is a choice too: the app then has no such menu. */
export function globalActionsOf(app: unknown): readonly GlobalAction[] {
  const { globalActions } = (app ?? {}) as { readonly globalActions?: unknown };
  return Array.isArray(globalActions) ? globalActions.flatMap((name) => (typeof name === 'string' ? globalAction(name) ?? [] : [])) : GLOBAL_ACTIONS;
}
