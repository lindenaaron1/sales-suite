import type { IconName } from '../../../ui';
import type { JsonObject } from '../../engine';
import { ADDRESS_COMPONENT, EMAIL_COMPONENT, LOOKUP_COMPONENT, partOf, PHONE_COMPONENT, SCREEN_COMPONENTS, TABLE_COMPONENT, UPLOAD_COMPONENT } from '../flow';
import { freeName, isObject, nameOf, objects, putAt, text } from './body';

/** One component a screen can hold. */
export interface ScreenTool {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly group: 'Input' | 'Display';
  readonly start: JsonObject;
}
const LATER = { inputsOnNextNavToAssocScrn: 'UseStoredValues' } as const;
const input = (id: string, label: string, icon: IconName, dataType: string, more: JsonObject = {}): ScreenTool => ({ id, label, icon, group: 'Input', start: { dataType, fieldText: label, fieldType: 'InputField', ...LATER, isRequired: false, ...more } });
/** One of the ready components: its settings are inputs, and it gives back outputs. */
const part = (id: string, label: string, icon: IconName, inputs: Readonly<Record<string, JsonObject>> = {}, labelInput = 'label'): ScreenTool => ({
  id, label, icon, group: 'Input',
  start: { extensionName: id, fieldType: 'ComponentInstance', ...LATER, isRequired: true, storeOutputAutomatically: true, inputParameters: Object.entries({ [labelInput]: { stringValue: label }, ...inputs }).map(([name, value]) => ({ name, value })) },
});
const choice = (fieldType: string, label: string, icon: IconName): ScreenTool => ({ id: fieldType, label, icon, group: 'Input', start: { choiceReferences: [], dataType: 'String', fieldText: label, fieldType, ...LATER, isRequired: false } });

export const SCREEN_TOOLS: readonly ScreenTool[] = [
  input('Text', 'Text', 'utility:text', 'String'), { id: 'LargeTextArea', label: 'Long Text Area', icon: 'utility:textarea', group: 'Input', start: { fieldText: 'Long Text Area', fieldType: 'LargeTextArea', ...LATER, isRequired: false } },
  input('Number', 'Number', 'utility:number_input', 'Number', { scale: 0 }), input('Currency', 'Currency', 'utility:currency_input', 'Currency', { scale: 2 }), input('Checkbox', 'Checkbox', 'utility:check', 'Boolean', { isRequired: true }),
  input('Date', 'Date', 'utility:date_input', 'Date'), input('DateTime', 'Date & Time', 'utility:date_time', 'DateTime'),
  choice('DropdownBox', 'Picklist', 'utility:picklist_type'), choice('RadioButtons', 'Radio Buttons', 'utility:radio_button'), choice('MultiSelectPicklist', 'Multi-Select Picklist', 'utility:multi_picklist'), choice('MultiSelectCheckboxes', 'Checkbox Group', 'utility:multi_select_checkbox'),
  part(LOOKUP_COMPONENT, 'Lookup', 'utility:search'), part(EMAIL_COMPONENT, 'Email', 'utility:email'), part(PHONE_COMPONENT, 'Phone', 'utility:phone_portrait'),
  part(ADDRESS_COMPONENT, 'Address', 'utility:location', {}, 'addressLabel'), part(UPLOAD_COMPONENT, 'File Upload', 'utility:upload'), part(TABLE_COMPONENT, 'Data Table', 'utility:table', { selectionMode: { stringValue: 'MULTI_SELECT' } }),
  { id: 'DisplayText', label: 'Display Text', icon: 'utility:display_text', group: 'Display', start: { fieldText: '', fieldType: 'DisplayText' } },
  { id: 'RegionContainer', label: 'Section', icon: 'utility:layout', group: 'Display', start: { fieldText: 'Section', fieldType: 'RegionContainer', isRequired: false, regionContainerType: 'SectionWithHeader' } },
  ...SCREEN_COMPONENTS.map((c): ScreenTool => ({ id: c.name, label: c.label, icon: 'utility:component_customization', group: 'Display', start: { extensionName: c.name, fieldType: 'ComponentInstance', ...LATER, isRequired: true, storeOutputAutomatically: true, inputParameters: [] } })),
];

export function screenToolOf(field: JsonObject): ScreenTool | undefined {
  const type = text(field['fieldType']);
  return SCREEN_TOOLS.find((t) => (type === 'InputField' ? t.start['fieldType'] === type && t.start['dataType'] === field['dataType'] : type === 'ComponentInstance' ? t.id === field['extensionName'] : t.start['fieldType'] === type));
}
export const CHOICE_TYPES: ReadonlySet<string> = new Set(['DropdownBox', 'RadioButtons', 'MultiSelectPicklist', 'MultiSelectCheckboxes']);
export const INPUT_TYPES: ReadonlySet<string> = new Set([...CHOICE_TYPES, 'InputField', 'LargeTextArea', 'PasswordField']);

export function newComponent(taken: ReadonlySet<string>, tool: ScreenTool): JsonObject {
  const name = freeName(taken, tool.label.replace(/[^A-Za-z0-9]+/g, '_'));
  if (tool.id !== 'RegionContainer') return { ...tool.start, name };
  return { ...tool.start, name, fields: [{ fieldType: 'Region', inputParameters: [{ name: 'width', value: { stringValue: '12' } }], isRequired: false, name: freeName(new Set([...taken, name.toLowerCase()]), `${name}_Column1`), fields: [] }] };
}

/** Where a component stands: its number at each depth, `[2]` or `[1, 0, 3]` inside a section's column. */
export type Spot = readonly number[];
export const fieldAt = (screen: JsonObject, spot: Spot): JsonObject | null => {
  let at: JsonObject | undefined = screen;
  for (const i of spot) at = at && objects(at['fields'])[i];
  return at ?? null;
};
export function findSpot(screen: JsonObject, name: string, above: Spot = []): Spot | null {
  for (const [i, f] of objects(screen['fields']).entries()) {
    if (nameOf(f) === name) return [...above, i];
    const inside = findSpot(f, name, [...above, i]);
    if (inside) return inside;
  }
  return null;
}
/** Changes the list a spot is in. */
function inList(holder: JsonObject, spot: Spot, change: (list: readonly JsonObject[], index: number) => readonly JsonObject[]): JsonObject {
  const list = objects(holder['fields']);
  const [first, ...rest] = spot as [number, ...number[]];
  return { ...holder, fields: rest.length === 0 ? [...change(list, first)] : list[first] ? putAt(list, first, inList(list[first], rest, change)) : [...list] };
}
export const setField = (screen: JsonObject, spot: Spot, field: JsonObject): JsonObject => inList(screen, spot, (list, i) => putAt(list, i, field));
export const insertField = (screen: JsonObject, spot: Spot, field: JsonObject): JsonObject => inList(screen, spot, (list, i) => [...list.slice(0, i), field, ...list.slice(i)]);
export const removeField = (screen: JsonObject, spot: Spot): JsonObject => inList(screen, spot, (list, i) => list.filter((_, n) => n !== i));

/** Moves a component; `to` counts as if it had not been taken away yet. A section can't go into itself. */
export function moveField(screen: JsonObject, name: string, to: Spot): JsonObject {
  const from = findSpot(screen, name);
  const field = from && fieldAt(screen, from);
  if (!from || !field || from.every((n, i) => n === to[i])) return screen;
  const depth = from.length - 1;
  const besides = to.length > depth && from.slice(0, depth).every((n, i) => n === to[i]);
  const shifted = besides && to[depth]! > from[depth]! ? to.map((n, i) => (i === depth ? n - 1 : n)) : to;
  return insertField(removeField(screen, from), shifted, field);
}

/** Whether it is one of the ready components, which the engine knows. */
export const isPart = (field: JsonObject): boolean => partOf({ extensionName: text(field['extensionName']) }) !== null;
export const isLookup = (field: JsonObject): boolean => field['extensionName'] === LOOKUP_COMPONENT;
/** A setting of a component, as `inputParameters` holds it. */
export const inputOf = (field: JsonObject, name: string): JsonObject | undefined => {
  const value = objects(field['inputParameters']).find((p) => nameOf(p) === name)?.['value'];
  return isObject(value) ? value : undefined;
};
export const inputText = (field: JsonObject, name: string): string => text(inputOf(field, name)?.['stringValue']);
export function setInput(field: JsonObject, name: string, value: JsonObject | undefined): JsonObject {
  const list = objects(field['inputParameters']);
  const at = list.findIndex((p) => nameOf(p) === name);
  if (value === undefined) return at < 0 ? field : { ...field, inputParameters: list.filter((_, i) => i !== at) };
  return { ...field, inputParameters: at < 0 ? [...list, { name, value }] : putAt(list, at, { ...list[at]!, value }) };
}

/** The words that stand for a component on the canvas and in lists. */
export const componentTitle = (field: JsonObject): string => {
  if (isPart(field)) return inputText(field, field['extensionName'] === ADDRESS_COMPONENT ? 'addressLabel' : 'label') || nameOf(field);
  const words = text(field['fieldText']).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return text(field['fieldType']) === 'DisplayText' ? nameOf(field) : words || nameOf(field);
};
export const visibilityOf = (field: JsonObject): JsonObject | null => (isObject(field['visibilityRule']) && objects(field['visibilityRule']['conditions']).length ? field['visibilityRule'] : null);
