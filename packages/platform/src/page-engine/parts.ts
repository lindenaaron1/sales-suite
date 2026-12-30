import type { ComponentInstance, FieldInstance, PageBody, VisibilityRule } from '../contracts.js';
import { partLabel } from './catalogue/index.js';
import { flagOf, regionNamed, textOf, type PageItem } from './read.js';

/** The properties whose value is the name of a facet, by component. */
const FACETS: Readonly<Record<string, readonly string[]>> = {
  'flexipage:tabset': ['tabs'], 'flexipage:tab': ['body'], 'flexipage:accordion': ['sections'], 'flexipage:accordionSection': ['body'],
  'flexipage:fieldSection': ['columns'], 'flexipage:column': ['body'], 'record_flexipage:dynamicHighlights': ['primaryField', 'secondaryFields'],
};
export const facetProperties = (componentName: string): readonly string[] => FACETS[componentName] ?? [];
export const facetsOf = (c: ComponentInstance): readonly string[] => facetProperties(c.componentName).map((p) => textOf(c, p)).filter((name) => name !== '');

/** The facets inside a component, all the way down. */
export function facetsInside(page: PageBody, c: ComponentInstance): readonly string[] {
  const found = new Set<string>();
  const walk = (at: ComponentInstance): void => {
    for (const name of facetsOf(at)) {
      if (found.has(name)) continue;
      found.add(name);
      for (const item of regionNamed(page, name)?.itemInstances ?? []) if (item.componentInstance) walk(item.componentInstance);
    }
  };
  walk(c);
  return [...found];
}

/** One tab, or one section of an accordion. */
export interface Part {
  readonly identifier: string;
  /** As kept: `Standard.Tab.detail`, or someone's own words. */
  readonly title: string;
  readonly label: string;
  /** The facet its components are in. */
  readonly body: string;
  readonly items: readonly PageItem[];
  readonly visibilityRule: VisibilityRule | null;
}

export function partsOf(page: PageBody, c: ComponentInstance): readonly Part[] {
  const [holder] = facetsOf(c);
  return (regionNamed(page, holder)?.itemInstances ?? []).flatMap(({ componentInstance: part }) => {
    if (!part) return [];
    const title = textOf(part, 'title') || textOf(part, 'label');
    const body = textOf(part, 'body');
    return [{ identifier: part.identifier, title, label: partLabel(title), body, items: regionNamed(page, body)?.itemInstances ?? [], visibilityRule: part.visibilityRule }];
  });
}

/** The tab or section that is open first: the chosen one, by identifier or by name, otherwise the first. */
export function firstPart(page: PageBody, c: ComponentInstance): Part | undefined {
  const parts = partsOf(page, c);
  const chosen = textOf(c, c.componentName === 'flexipage:accordion' ? 'defaultSection' : 'defaultTab');
  return parts.find((p) => p.identifier === chosen || p.title === chosen) ?? parts[0];
}

export type FieldBehavior = 'none' | 'readonly' | 'required';

export interface FieldSpot {
  readonly kind: 'field' | 'space';
  readonly identifier: string;
  /** `Status`; empty for a blank space. */
  readonly field: string;
  readonly behavior: FieldBehavior;
  readonly visibilityRule: VisibilityRule | null;
}

export const fieldOf = (f: FieldInstance): string => f.fieldItem.replace(/^Record\./, '');

const spot = (item: PageItem): FieldSpot[] => {
  if (item.fieldInstance) {
    const f = item.fieldInstance;
    const kept = f.fieldInstanceProperties.find((p) => p.name === 'uiBehavior')?.value;
    return [{ kind: 'field', identifier: f.identifier, field: fieldOf(f), behavior: kept === 'readonly' || kept === 'required' ? kept : 'none', visibilityRule: f.visibilityRule }];
  }
  const c = item.componentInstance;
  return c?.componentName === 'flexipage:blankSpace' ? [{ kind: 'space', identifier: c.identifier, field: '', behavior: 'none', visibilityRule: c.visibilityRule }] : [];
};

export const fieldSpots = (page: PageBody, facet: string): readonly FieldSpot[] => (regionNamed(page, facet)?.itemInstances ?? []).flatMap(spot);

/** What a Field Section draws. */
export interface FieldSection {
  readonly identifier: string;
  readonly label: string;
  readonly showHeader: boolean;
  readonly collapsed: boolean;
  readonly tabOrder: 'leftRight' | 'topDown';
  readonly columns: readonly { readonly facet: string; readonly spots: readonly FieldSpot[] }[];
}

export function fieldSection(page: PageBody, c: ComponentInstance): FieldSection {
  const showHeader = flagOf(c, 'showHeader');
  return {
    identifier: c.identifier, label: sectionLabel(textOf(c, 'label')), showHeader, collapsed: showHeader && flagOf(c, 'collapsedByDefault'),
    tabOrder: textOf(c, 'tabOrder') === 'topDown' ? 'topDown' : 'leftRight',
    columns: partsOf(page, c).map((p) => ({ facet: p.body, spots: fieldSpots(page, p.body) })),
  };
}

/** `@@@Lead_Information@@@` is how an imported layout can keep a standard section name. */
export const sectionLabel = (kept: string): string => /^@@@(.*)@@@$/.exec(kept)?.[1]?.replaceAll('_', ' ') ?? kept;

/** The Dynamic Highlights Panel's name field and the fields under it. */
export const highlightFields = (page: PageBody, c: ComponentInstance): { readonly primary: FieldSpot | null; readonly secondary: readonly FieldSpot[] } => ({
  primary: fieldSpots(page, textOf(c, 'primaryField'))[0] ?? null, secondary: fieldSpots(page, textOf(c, 'secondaryFields')),
});

/** Every field placed straight on the page, anywhere. */
export const fieldsOnPage = (page: PageBody): ReadonlySet<string> =>
  new Set(page.flexiPageRegions.flatMap((r) => r.itemInstances.flatMap((i) => (i.fieldInstance ? [fieldOf(i.fieldInstance)] : []))));
