import type { Design, JsonObject, RecordValues } from '@sales-suite/platform';
import type { ActionView } from '@sales-suite/platform/api';
import { flowInAddress } from '@sales-suite/platform/design-store';
import { buttonText } from '@sales-suite/platform/page-engine';
import type { SalesCall } from '../http/route.js';
import { seesAll } from '../records/names-open.js';

interface Standard {
  /** For a button whose name is neither a text in the Builder nor the label of an action. */
  readonly label?: string;
  readonly target?: string;
  readonly icon?: string;
  /** The action design that gives the label and says which fields its window shows. */
  readonly design?: string;
}

/** The standard buttons by the name a layout or a page gives them. */
const STANDARD: Readonly<Record<string, Standard>> = {
  New: {}, Edit: { icon: 'utility:edit' }, Delete: { icon: 'utility:delete' }, Clone: {},
  Convert: {},
  FindDup: {}, Import: {}, PrintableView: {},
  SendEmail: { icon: 'standard:email' }, NewEvent: { label: 'New Event', icon: 'standard:event', design: 'Event.NewEvent' },
  NewTask: { label: 'New Task', icon: 'standard:task', design: 'Task.NewTask' }, LogACall: { label: 'Log a Call', icon: 'standard:log_a_call', design: 'Task.LogACall' },
  NewOpportunity: { label: 'New Opportunity', icon: 'standard:opportunity', design: 'Opportunity.NewOpportunity' }, NewContact: { label: 'New Contact', icon: 'standard:contact', design: 'Contact.NewContact' },
  NewNote: { icon: 'standard:note' }, AddToCampaign: {}, AssignLabel: {},
  CompleteTask: {}, FollowUpTask: {}, FollowUpEvent: {}, EditLabels: { target: 'AssignLabel' },
  AddToActionableList: {}, IntelligenceView: {},
  EmailHighlightAction: {}, DeleteSeries: { label: 'Delete Series' }, DeleteFromThisEventOnwards: { label: 'Delete Following Events' },
};

interface ButtonBody { readonly linkType?: string; readonly url?: string }
interface QuickActionBody { readonly type?: string; readonly targetObject?: string; readonly flowDefinition?: string; readonly lightningWebComponent?: string; readonly icon?: string }

/** Buttons in the form a page needs them. A name that means nothing any more gives no button. */
export async function actionViews(call: SalesCall, names: readonly string[], record: RecordValues | null = null, on: 'record' | 'list' = 'record'): Promise<readonly ActionView[]> {
  const found = (await Promise.all([...new Set(names)].map((name) => actionView(call, name, record, on)))).filter((a) => a !== null);
  return await seesAll(call) ? found : (await Promise.all(found.map((a) => openAction(call, a)))).filter((a) => a !== null);
}

/** Null for a button that leads to an object that is closed to the person. The address stands in it as it is opened: as it was written it can name a closed field. */
async function openAction({ core, views }: SalesCall, action: ActionView): Promise<ActionView | null> {
  const { targetObject } = (action.body ?? {}) as QuickActionBody;
  const named = [...targetObject ? [targetObject] : [], ...action.type === 'url' ? action.target.match(/\b\w+__c\b/g) ?? [] : []];
  if (named.length > 0) {
    const [open, all] = (await Promise.all([views.schemas.objects(), core.platform.records.objects()])).map((defs) => new Set(defs.map((o) => o.name))) as [Set<string>, Set<string>];
    if (named.some((name) => all.has(name) && !open.has(name))) return null;
  }
  return action.type === 'url' ? { ...action, body: { ...action.body as JsonObject, url: action.target } } : action;
}

async function actionView({ core, ctx }: SalesCall, name: string, record: RecordValues | null, on: 'record' | 'list'): Promise<ActionView | null> {
  const { designs } = core.platform;
  if (!name.includes('.')) {
    const standard = Object.hasOwn(STANDARD, name) ? STANDARD[name]! : null;
    if (!standard) return null;
    const design = standard.design ? await designs.getActive<JsonObject>(ctx, { kind: 'quickAction', name: standard.design }) : null;
    return { name, label: design?.label || standard.label || (buttonText(core.labels, name, on) ?? name), icon: standard.icon ?? null, type: 'standard', target: standard.target ?? name, body: design?.body ?? null };
  }
  const action = await designs.getActive<JsonObject>(ctx, { kind: 'quickAction', name });
  if (action) return fromQuickAction(action);
  const button = await designs.getActive<JsonObject>(ctx, { kind: 'button', name });
  if (!button) return null;
  const url = mergedUrl((button.body as ButtonBody).url ?? '', { labels: core.labels, record, user: ctx.user.values });
  return url === null ? null : { name, label: button.label, icon: null, type: 'url', target: url, body: button.body };
}

function fromQuickAction({ name, label, body }: Design): ActionView {
  const { type, flowDefinition, lightningWebComponent, icon = null } = body as QuickActionBody;
  const view = { name, label, icon, body };
  if (type === 'Flow') return { ...view, type: 'flow', target: flowDefinition ?? '' };
  if (type === 'LightningWebComponent' || type === 'LightningComponent') return { ...view, type: 'component', target: lightningWebComponent ?? '' };
  return { ...view, type: 'quickAction', target: name };
}

interface MergeSource {
  readonly labels: Readonly<Record<string, string>>;
  readonly record: RecordValues | null;
  readonly user: RecordValues;
}

/**
 * Fills in `{!$Label.X}`, `{!$User.X}` and `{!Lead.X}`. Null for an address a button may not open, such as `javascript:`,
 * or `mailto:`, which would open another program than the Email window.
 */
export function mergedUrl(url: string, { labels, record, user }: MergeSource): string | null {
  const whole = /^\{![^}]+\}$/.test(url.trim());
  const filled = url.replace(/\{!\s*(\$?\w+)\.([\w.]+)\s*\}/g, (_, from: string, path: string) => {
    const value = String((from === '$Label' ? labels[path] : from === '$User' ? user[path] : record?.[path]) ?? '');
    return whole ? value : encodeURIComponent(value);
  });
  // A value of a record never decides which automation a button starts, or that it starts one.
  if (flowInAddress(filled) !== flowInAddress(url)) return null;
  return /^(https?:\/\/|\/(?!\/))/i.test(filled.trim()) ? filled.trim() : null;
}
