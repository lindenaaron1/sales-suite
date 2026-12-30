import type { ComponentInstance, ComponentProperty, FieldInstance, PageBody, PageRegion, VisibilityRule } from '../contracts.js';
import { componentNamed } from './catalogue/index.js';
import { SHOWN } from './catalogue/props.js';
import type { PropertyDef } from './types.js';

export type PageItem = PageRegion['itemInstances'][number];

type Loose<T> = { readonly [K in keyof T]?: unknown };
const list = (value: unknown): readonly Loose<Record<string, unknown>>[] => (Array.isArray(value) ? value : []);
const words = (value: unknown): string | null => (typeof value === 'string' ? value : value === null || value === undefined ? null : String(value));

function readRule(value: unknown): VisibilityRule | null {
  if (!value || typeof value !== 'object') return null;
  const rule = value as Loose<VisibilityRule>;
  const criteria = list(rule.criteria).map((c) => ({
    leftValue: words(c['leftValue']) ?? '', operator: (words(c['operator']) ?? 'EQUAL') as VisibilityRule['criteria'][number]['operator'], rightValue: words(c['rightValue']),
  }));
  return criteria.length ? { booleanFilter: words(rule.booleanFilter) || null, criteria } : null;
}

const readProperty = (p: Loose<Record<string, unknown>>): ComponentProperty => {
  const items = (p['valueList'] as { valueListItems?: unknown } | null | undefined)?.valueListItems;
  return {
    name: String(p['name']), ...(p['type'] ? { type: words(p['type']) } : {}), value: words(p['value']),
    valueList: Array.isArray(items) ? { valueListItems: list(items).map((i) => ({ value: words(i['value']) ?? '', visibilityRule: readRule(i['visibilityRule']) })) } : null,
  };
};

const readComponent = (c: Loose<Record<string, unknown>>): ComponentInstance => ({
  componentName: String(c['componentName']), identifier: words(c['identifier']) ?? String(c['componentName']).replace(/\W/g, '_'),
  componentInstanceProperties: list(c['componentInstanceProperties']).map(readProperty), visibilityRule: readRule(c['visibilityRule']),
});

const readField = (f: Loose<Record<string, unknown>>): FieldInstance => ({
  fieldItem: String(f['fieldItem']), identifier: words(f['identifier']) ?? String(f['fieldItem']).replace(/\W/g, '_'),
  fieldInstanceProperties: list(f['fieldInstanceProperties']).map((p) => ({ name: String(p['name']), value: words(p['value']) ?? '' })), visibilityRule: readRule(f['visibilityRule']),
});

/** An exported page leaves out everything that is empty. This puts it back, so the rest of the code never has to ask. */
export function readPage(body: unknown): PageBody {
  const page = (body ?? {}) as Loose<PageBody>;
  return {
    type: (words(page.type) ?? 'RecordPage') as PageBody['type'], sobjectType: words(page.sobjectType), masterLabel: words(page.masterLabel) ?? '', description: words(page.description),
    template: { name: words((page.template as { name?: unknown } | undefined)?.name) ?? '' },
    flexiPageRegions: list(page.flexiPageRegions).map((r) => ({
      name: String(r['name']), type: r['type'] === 'Facet' ? 'Facet' : 'Region',
      itemInstances: list(r['itemInstances']).map((i) => ({
        componentInstance: i['componentInstance'] ? readComponent(i['componentInstance'] as Record<string, unknown>) : null,
        fieldInstance: i['fieldInstance'] ? readField(i['fieldInstance'] as Record<string, unknown>) : null,
      })),
    })),
  };
}

export const regionNamed = (page: PageBody, name: string | null | undefined): PageRegion | undefined => (name ? page.flexiPageRegions.find((r) => r.name === name) : undefined);

export const property = (c: ComponentInstance, name: string): ComponentProperty | undefined => c.componentInstanceProperties.find((p) => p.name === name);
const definition = (c: ComponentInstance, name: string): PropertyDef | undefined => componentNamed(c.componentName)?.properties.find((p) => p.name === name);

/** The value kept in the page, or the one a new component starts with. */
export function textOf(c: ComponentInstance, name: string): string {
  const kept = property(c, name);
  if (kept) return kept.value ?? '';
  const start = definition(c, name)?.default;
  return typeof start === 'string' ? start : '';
}

export const flagOf = (c: ComponentInstance, name: string): boolean => textOf(c, name) === 'true';

/** False for a component that a person switched off. Its visibility filters are another question. */
export const isSwitchedOn = (c: ComponentInstance): boolean => property(c, SHOWN.name)?.value !== 'false';

export function numberOf(c: ComponentInstance, name: string): number {
  const n = Number(textOf(c, name));
  if (textOf(c, name) !== '' && Number.isFinite(n)) return n;
  const start = definition(c, name)?.default;
  return typeof start === 'string' ? Number(start) || 0 : 0;
}

export type ListItem = NonNullable<ComponentProperty['valueList']>['valueListItems'][number];

export function itemsOf(c: ComponentInstance, name: string): readonly ListItem[] {
  const kept = property(c, name);
  if (kept) return kept.valueList?.valueListItems ?? (kept.value ? kept.value.split(',').map((value) => ({ value: value.trim(), visibilityRule: null })) : []);
  const start = definition(c, name)?.default;
  return Array.isArray(start) ? start.map((value: string) => ({ value, visibilityRule: null })) : [];
}
export const valuesOf = (c: ComponentInstance, name: string): readonly string[] => itemsOf(c, name).map((i) => i.value);

export interface Placed {
  /** The region or facet it stands in, and where. */
  readonly region: string;
  readonly index: number;
  readonly component: ComponentInstance | null;
  readonly field: FieldInstance | null;
}

export const allItems = (page: PageBody): readonly Placed[] =>
  page.flexiPageRegions.flatMap((r) => r.itemInstances.map((i, index) => ({ region: r.name, index, component: i.componentInstance, field: i.fieldInstance })));

export const findItem = (page: PageBody, identifier: string): Placed | undefined => allItems(page).find((i) => (i.component ?? i.field)?.identifier === identifier);
