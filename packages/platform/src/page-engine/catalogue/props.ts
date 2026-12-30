import type { ComponentDef, PageType, PropertyDef } from '../types.js';

type More = Partial<Omit<PropertyDef, 'name' | 'label' | 'kind' | 'default'>>;

export const text = (name: string, label: string, value: string | null = null, more: More = {}): PropertyDef => ({ name, label, kind: 'text', default: value, ...more });
export const tick = (name: string, label: string, value: boolean, more: More = {}): PropertyDef => ({ name, label, kind: 'checkbox', default: String(value), ...more });
export const count = (name: string, label: string, value: number, more: More = {}): PropertyDef => ({ name, label, kind: 'number', default: String(value), min: 1, max: 100, ...more });
export const pick = (name: string, label: string, value: string, choices: readonly (readonly [value: string, label: string])[], more: More = {}): PropertyDef => ({
  name, label, kind: 'select', default: value, choices: choices.map(([v, l]) => ({ value: v, label: l })), ...more,
});
export const prop = (name: string, label: string, kind: PropertyDef['kind'], more: More & { default?: PropertyDef['default'] } = {}): PropertyDef => ({ name, label, kind, default: null, ...more });

export const RECORD: readonly PageType[] = ['RecordPage'];
export const HOME: readonly PageType[] = ['HomePage'];
export const HOME_AND_APP: readonly PageType[] = ['HomePage', 'AppPage'];
export const ANY: readonly PageType[] = ['RecordPage', 'HomePage', 'AppPage'];

type Plan = Omit<ComponentDef, 'group' | 'inPalette' | 'properties' | 'cost'> & Partial<Pick<ComponentDef, 'group' | 'inPalette' | 'properties' | 'cost'>>;

export const component = (plan: Plan): ComponentDef => ({ group: 'Standard', inPalette: true, properties: [], cost: 40, ...plan });

export const RECENT_NONE = 'Records you view show here.';

/** Every component of a page has this one, without naming it: it is switched off here and stays where it is on the page. */
export const SHOWN: PropertyDef = tick('shownOnPage', 'Show this component on the page', true);

export const ACTION_NAMES: PropertyDef = prop('actionNames', 'Actions', 'actions', { default: [] });
