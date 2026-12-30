import type { FieldDef, Json, JsonObject } from '../../engine';
import { newSlot, type Behavior, type SectionDraft } from '../layouts/model';

/** The kinds of action. */
export const ACTION_TYPES = [
  { value: 'Create', label: 'Create a Record' }, { value: 'SendEmail', label: 'Send Email' }, { value: 'LogACall', label: 'Log a Call' }, { value: 'Update', label: 'Update a Record' },
  { value: 'Flow', label: 'Automation' },
] as const;
/** `LightningWebComponent`: a window of the program's own, in a design that came with it. */
export type ActionType = (typeof ACTION_TYPES)[number]['value'] | 'LightningWebComponent';
export const actionTypeLabel = (type: string): string => ACTION_TYPES.find((t) => t.value === type)?.label ?? type;

export interface QuickActionBody {
  readonly label?: string;
  readonly type: string;
  readonly targetObject?: string;
  readonly targetParentField?: string;
  readonly flowDefinition?: string;
  readonly lightningWebComponent?: string;
  readonly settings?: Readonly<Record<string, string>>;
  readonly icon?: string;
  readonly description?: string;
  readonly successMessage?: string;
  readonly quickActionLayout?: { readonly layoutSectionStyle?: string; readonly quickActionLayoutColumns?: readonly { readonly quickActionLayoutItems?: readonly JsonObject[] }[] };
  readonly fieldOverrides?: readonly { readonly field: string; readonly formula?: string; readonly literalValue?: Json }[];
}
/** A value the action fills in: fixed, or worked out by a formula. */
export interface Preset { readonly field: string; readonly how: 'value' | 'formula'; readonly value: string }

export interface ActionDraft {
  readonly label: string;
  readonly name: string;
  readonly type: ActionType;
  readonly targetObject: string | null;
  readonly targetParentField: string | null;
  readonly flow: string | null;
  readonly component: string | null;
  /** The settings of the action's window, where they were changed. */
  readonly settings: Readonly<Record<string, string>>;
  readonly icon: string;
  readonly description: string;
  readonly successMessage: string;
  readonly layout: Pick<SectionDraft, 'id' | 'label' | 'columns'>;
  readonly presets: readonly Preset[];
}
/** These make a new record of the target object; "Update" changes the record it is started from. */
export const makesRecord = (type: ActionType): boolean => type === 'Create' || type === 'LogACall';
export const hasLayout = (type: ActionType): boolean => type === 'Update' || makesRecord(type);

const ATTENDEES: FieldDef = { object: 'Event', name: 'Attendees', label: 'Attendees', type: 'reference', referenceTo: ['User', 'Contact', 'Lead'], custom: false, createable: true, updateable: true };
/** What an action's layout can hold. Attendees are records of their own (EventRelation), so Event has no such field, but they are placed like one. */
export const layoutFields = (target: string | null, fields: readonly FieldDef[]): readonly FieldDef[] => (target === 'Event' && fields.length > 0 && !fields.some((f) => f.name === ATTENDEES.name) ? [...fields, ATTENDEES] : fields);

const text = (v: Json | undefined): string => (v === null || v === undefined ? '' : String(v));

export function actionDraft(label: string, name: string, body: QuickActionBody, object: string): ActionDraft {
  const columns = (body.quickActionLayout?.quickActionLayoutColumns ?? []).map((c) => (c.quickActionLayoutItems ?? []).map(({ field, uiBehavior, emptySpace: _, ...rest }) => ({
    ...newSlot(typeof field === 'string' ? field : null, (uiBehavior as Behavior | undefined) ?? 'Edit'), rest: rest as JsonObject,
  })));
  return {
    label, name, type: (ACTION_TYPES.some((t) => t.value === body.type) ? body.type : 'Update') as ActionType, targetObject: body.targetObject ?? (body.type === 'LogACall' ? 'Task' : object), targetParentField: body.targetParentField ?? null,
    flow: body.flowDefinition ?? null, component: body.lightningWebComponent ?? null, settings: body.settings ?? {}, icon: body.icon ?? '', description: body.description ?? '', successMessage: body.successMessage ?? '',
    layout: { id: 'action', label: 'Action Layout', columns: columns.length ? columns : [[], []] },
    presets: (body.fieldOverrides ?? []).map((o) => ({ field: o.field, how: o.formula !== undefined ? 'formula' : 'value', value: o.formula ?? text(o.literalValue) })),
  };
}

const OWN = ['label', 'type', 'targetObject', 'targetParentField', 'flowDefinition', 'lightningWebComponent', 'settings', 'icon', 'description', 'successMessage', 'quickActionLayout', 'fieldOverrides'];

export function actionBody(d: ActionDraft, object: string, before: QuickActionBody | null): JsonObject {
  const kept = Object.fromEntries(Object.entries((before ?? {}) as unknown as JsonObject).filter(([k]) => !OWN.includes(k)));
  const words = { ...(d.icon && { icon: d.icon }), ...(d.description.trim() && { description: d.description.trim() }), ...(d.successMessage.trim() && { successMessage: d.successMessage.trim() }) };
  const body: JsonObject = { ...kept, label: d.label.trim(), type: d.type, ...words };
  const settings = Object.keys(d.settings).length > 0 && { settings: { ...d.settings } };
  if (d.type === 'Flow') return { ...body, flowDefinition: d.flow };
  if (d.type === 'LightningWebComponent') return { ...body, lightningWebComponent: d.component, ...settings };
  if (d.type === 'SendEmail') return { ...body, ...settings };
  if (!hasLayout(d.type)) return body;
  const columns = d.layout.columns.map((slots) => ({ quickActionLayoutItems: slots.map((s): JsonObject => ({ ...s.rest, ...(s.field ? { field: s.field, uiBehavior: s.behavior } : { emptySpace: true }) })) }));
  return {
    ...body, targetObject: d.type === 'Update' ? object : d.targetObject, ...(makesRecord(d.type) && d.targetParentField && { targetParentField: d.targetParentField }),
    quickActionLayout: { layoutSectionStyle: columns.length === 1 ? 'OneColumn' : 'TwoColumnsLeftToRight', quickActionLayoutColumns: columns },
    ...(d.presets.length > 0 && { fieldOverrides: d.presets.map((p): JsonObject => (p.how === 'formula' ? { field: p.field, formula: p.value } : { field: p.field, literalValue: p.value })) }),
  };
}

export type ActionProblems = Partial<Record<'label' | 'targetObject' | 'targetParentField' | 'flow' | 'component' | 'presets' | 'layout', string>>;
const NEEDED = 'Complete this field.';
export function actionProblems(d: ActionDraft): ActionProblems {
  const seen = new Set(d.presets.map((p) => p.field));
  const presets = d.presets.some((p) => !p.field || (p.how === 'formula' && !p.value.trim())) ? 'Every predefined value needs a field and a value.' : seen.size < d.presets.length ? 'A field can have one predefined value only.' : null;
  return Object.fromEntries(Object.entries({
    label: d.label.trim() ? null : NEEDED, targetObject: d.type !== 'Create' || d.targetObject ? null : NEEDED, flow: d.type !== 'Flow' || d.flow ? null : NEEDED, component: d.type !== 'LightningWebComponent' || d.component ? null : NEEDED,
    presets: hasLayout(d.type) ? presets : null,
  }).filter(([, v]) => v !== null)) as ActionProblems;
}

/** The "Standard Label Type" list; `[Record]` is the target object. */
export const STANDARD_LABELS = ['Log a Call', 'Log A Note', 'New [Record]', 'Update [Record]', 'Create New [Record]', 'Email', 'Quick [Record]', 'Edit Comments', 'Change Date', 'Change Due Date', 'Change Priority', 'Change Status'];
export const standardLabel = (choice: string, record: string): string => choice.replace('[Record]', record);

// ---------------------------------------------------------------- buttons and links

export interface ButtonBody {
  readonly masterLabel: string;
  readonly displayType: 'button' | 'link' | 'massActionButton';
  readonly linkType?: string;
  readonly openType: 'newWindow' | 'replace';
  readonly requireRowSelection?: boolean;
  readonly url: string;
  readonly description?: string;
}
export const DISPLAY_TYPES = [
  { value: 'link', label: 'Detail Page Link' }, { value: 'button', label: 'Detail Page Button' }, { value: 'massActionButton', label: 'List Button' },
] as const;
export const displayLabel = (type: string): string => DISPLAY_TYPES.find((t) => t.value === type)?.label ?? type;

/** An address a button may open: the web, a page of Sales Suite, or a merge field that holds one. */
export function urlProblem(url: string): string | null {
  if (!url.trim()) return NEEDED;
  if (/^(tel|callto|sms|sip):/i.test(url.trim())) return 'A button opens a page. To call, click the phone number on the record.';
  if (/^mailto:/i.test(url.trim())) return "A button can't open an e-mail address. E-mail starts from the Email window, which checks who opted out.";
  return /^(https?:\/\/|\/(?!\/)|\{!)/i.test(url.trim()) ? null : 'Start with https://, or with / for a page of Sales Suite.';
}
