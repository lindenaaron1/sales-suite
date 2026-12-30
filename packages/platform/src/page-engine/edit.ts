import type { ComponentInstance, ComponentProperty, FieldInstance, PageBody, PageRegion, VisibilityRule } from '../contracts.js';
import { componentNamed } from './catalogue/index.js';
import { facetProperties, facetsInside } from './parts.js';
import { allItems, findItem, property, regionNamed, textOf, type PageItem } from './read.js';
import { templateNamed } from './templates.js';

/** An item with the facets of everything inside it: what is dropped, copied and pasted. */
export interface PageClip { readonly item: PageItem; readonly facets: readonly PageRegion[] }

const value = (name: string, text: string | null): ComponentProperty => ({ name, value: text, valueList: null });
const values = (name: string, items: readonly string[]): ComponentProperty => ({ name, value: null, valueList: { valueListItems: items.map((v) => ({ value: v, visibilityRule: null })) } });
const asItem = (componentInstance: ComponentInstance): PageItem => ({ componentInstance, fieldInstance: null });
const facet = (name: string, itemInstances: readonly PageItem[] = []): PageRegion => ({ name, type: 'Facet', itemInstances });
const identifierOf = (i: PageItem): string => (i.componentInstance ?? i.fieldInstance)!.identifier;

/** Gives out names that no item and no region of the page has yet: `flexipage_tabset`, `flexipage_tabset2`. */
function namer(page: PageBody | null): (stem: string) => string {
  const taken = new Set(page ? [...page.flexiPageRegions.map((r) => r.name), ...allItems(page).map((i) => (i.component ?? i.field)!.identifier)] : []);
  return (stem) => {
    let name = stem;
    for (let n = 2; taken.has(name); n++) name = `${stem}${n}`;
    taken.add(name);
    return name;
  };
}

const START_PARTS = ['Standard.Tab.relatedLists', 'Standard.Tab.detail'];

/** A component as it lands on the page: with its starting values, and for Tabs and Accordion the parts "Related" and "Details". */
export function newComponent(page: PageBody | null, componentName: string): PageClip {
  const def = componentNamed(componentName);
  if (!def) throw new Error(`There is no component ${componentName}.`);
  const name = namer(page);
  const stem = componentName.replace(/\W/g, '_');
  const facets: PageRegion[] = [];
  const holder = (items: readonly PageItem[] = []): string => {
    const facetName = name('Facet');
    facets.push(facet(facetName, items));
    return facetName;
  };
  const part = (kind: string, title: string | null): PageItem => asItem({
    componentName: kind, identifier: name(kind.replace(/\W/g, '_')), componentInstanceProperties: [value('body', holder()), ...(title ? [value('title', title)] : [])], visibilityRule: null,
  });
  const properties = def.properties.flatMap((p): ComponentProperty[] => {
    if (facetProperties(componentName).includes(p.name)) {
      if (componentName === 'flexipage:tabset') return [value(p.name, holder(START_PARTS.map((t) => part('flexipage:tab', t))))];
      if (componentName === 'flexipage:accordion') return [value(p.name, holder(START_PARTS.map((t) => part('flexipage:accordionSection', t))))];
      if (componentName === 'flexipage:fieldSection') return [value(p.name, holder([part('flexipage:column', null), part('flexipage:column', null)]))];
      return [value(p.name, holder())];
    }
    if (componentName === 'flexipage:filterListCard' && p.name === 'entityName') return page?.sobjectType ? [value(p.name, page.sobjectType)] : [];
    const start = p.start ?? p.default;
    if (Array.isArray(start)) return [values(p.name, start)];
    return typeof start === 'string' ? [value(p.name, start)] : [];
  });
  return { item: asItem({ componentName, identifier: name(stem), componentInstanceProperties: properties, visibilityRule: null }), facets };
}

export function newField(page: PageBody | null, field: string, behavior: 'none' | 'readonly' | 'required' = 'none'): PageItem {
  const fieldInstance: FieldInstance = { fieldItem: `Record.${field}`, identifier: namer(page)(`Record${field.replace(/\W/g, '')}Field`), fieldInstanceProperties: [{ name: 'uiBehavior', value: behavior }], visibilityRule: null };
  return { componentInstance: null, fieldInstance };
}

const withRegions = (page: PageBody, flexiPageRegions: readonly PageRegion[]): PageBody => ({ ...page, flexiPageRegions });
const mapRegion = (page: PageBody, name: string, change: (items: readonly PageItem[]) => readonly PageItem[]): PageBody =>
  withRegions(page, page.flexiPageRegions.map((r) => (r.name === name ? { ...r, itemInstances: change(r.itemInstances) } : r)));

/** Puts an item in a region or facet, before what stands at `index`. */
export function insertItem(page: PageBody, region: string, index: number, clip: PageClip): PageBody {
  const at = regionNamed(page, region) ? page : withRegions(page, [...page.flexiPageRegions, { name: region, type: 'Region', itemInstances: [] }]);
  const placed = mapRegion(at, region, (items) => [...items.slice(0, index), clip.item, ...items.slice(index)]);
  return withRegions(placed, [...placed.flexiPageRegions, ...clip.facets]);
}

/** Copy: the item and everything in it. */
export function copyItem(page: PageBody, identifier: string): PageClip | null {
  const found = findItem(page, identifier);
  if (!found) return null;
  const names = found.component ? facetsInside(page, found.component) : [];
  return { item: { componentInstance: found.component, fieldInstance: found.field }, facets: names.flatMap((n) => regionNamed(page, n) ?? []) };
}

/** The same thing with names of its own, so it can stand beside the original. */
export function freshCopy(page: PageBody, clip: PageClip): PageClip {
  const name = namer(page);
  const facetNames = new Map(clip.facets.map((f) => [f.name, name(f.name)]));
  const renewed = (i: PageItem): PageItem => {
    if (i.fieldInstance) return { componentInstance: null, fieldInstance: { ...i.fieldInstance, identifier: name(i.fieldInstance.identifier) } };
    const c = i.componentInstance!;
    const holds = facetProperties(c.componentName);
    return asItem({ ...c, identifier: name(c.identifier), componentInstanceProperties: c.componentInstanceProperties.map((p) => (holds.includes(p.name) && p.value ? { ...p, value: facetNames.get(p.value) ?? p.value } : p)) });
  };
  return { item: renewed(clip.item), facets: clip.facets.map((f) => ({ ...f, name: facetNames.get(f.name)!, itemInstances: f.itemInstances.map(renewed) })) };
}

export function removeItem(page: PageBody, identifier: string): PageBody {
  const found = findItem(page, identifier);
  if (!found) return page;
  const gone = new Set(found.component ? facetsInside(page, found.component) : []);
  const left = mapRegion(page, found.region, (items) => items.filter((i) => identifierOf(i) !== identifier));
  return withRegions(left, left.flexiPageRegions.filter((r) => !gone.has(r.name)));
}

/** `index` counts the places as they are before the move. A component cannot go inside itself. */
export function movePageItem(page: PageBody, identifier: string, region: string, index: number): PageBody {
  const clip = copyItem(page, identifier);
  const from = findItem(page, identifier);
  if (!clip || !from || clip.facets.some((f) => f.name === region)) return page;
  const to = from.region === region && from.index < index ? index - 1 : index;
  return insertItem(removeItem(page, identifier), region, to, clip);
}

function mapItem(page: PageBody, identifier: string, change: (item: PageItem) => PageItem): PageBody {
  const found = findItem(page, identifier);
  return found ? mapRegion(page, found.region, (items) => items.map((i) => (identifierOf(i) === identifier ? change(i) : i))) : page;
}

/** A list of values is kept as a list, anything else as text; null takes the property away. */
export function setProperty(page: PageBody, identifier: string, name: string, to: string | boolean | number | ComponentProperty['valueList'] | readonly string[] | null): PageBody {
  const kept = to === null ? null : Array.isArray(to) ? values(name, to as readonly string[]) : typeof to === 'object' ? { name, value: null, valueList: to as ComponentProperty['valueList'] } : value(name, String(to));
  return mapItem(page, identifier, (i) => {
    const c = i.componentInstance;
    if (!c) {
      const f = i.fieldInstance!;
      return { ...i, fieldInstance: { ...f, fieldInstanceProperties: [...f.fieldInstanceProperties.filter((p) => p.name !== name), ...(kept?.value ? [{ name, value: kept.value }] : [])] } };
    }
    const there = c.componentInstanceProperties.some((p) => p.name === name);
    const properties = !kept ? c.componentInstanceProperties.filter((p) => p.name !== name)
      : there ? c.componentInstanceProperties.map((p) => (p.name === name ? kept : p)) : [...c.componentInstanceProperties, kept];
    return asItem({ ...c, componentInstanceProperties: properties });
  });
}

export const setRule = (page: PageBody, identifier: string, visibilityRule: VisibilityRule | null): PageBody =>
  mapItem(page, identifier, (i) => (i.componentInstance ? asItem({ ...i.componentInstance, visibilityRule }) : { componentInstance: null, fieldInstance: { ...i.fieldInstance!, visibilityRule } }));

/** Add Tab, Add Section, a second column. */
export function addPart(page: PageBody, identifier: string, title: string | null = 'Standard.Tab.detail'): PageBody {
  const c = findItem(page, identifier)?.component;
  const kind = { 'flexipage:tabset': 'flexipage:tab', 'flexipage:accordion': 'flexipage:accordionSection', 'flexipage:fieldSection': 'flexipage:column' }[c?.componentName ?? ''];
  const holder = c && facetProperties(c.componentName)[0];
  if (!c || !kind || !holder) return page;
  const region = property(c, holder)?.value;
  if (!region) return page;
  const name = namer(page);
  const body = name('Facet');
  const item = asItem({ componentName: kind, identifier: name(kind.replace(/\W/g, '_')), componentInstanceProperties: [value('body', body), ...(title && kind !== 'flexipage:column' ? [value('title', title)] : [])], visibilityRule: null });
  return insertItem(page, region, regionNamed(page, region)?.itemInstances.length ?? 0, { item, facets: [facet(body)] });
}

/** Field Section: one column or two. Going to one column keeps the fields of both. */
export function setColumns(page: PageBody, identifier: string, columns: 1 | 2): PageBody {
  const c = findItem(page, identifier)?.component;
  const holder = regionNamed(page, c && textOf(c, 'columns'));
  if (!c || !holder || holder.itemInstances.length === columns) return page;
  if (columns === 2) return addPart(page, identifier, null);
  const [first, ...others] = holder.itemInstances.map((i) => i.componentInstance!);
  const moved = others.flatMap((o) => regionNamed(page, textOf(o, 'body'))?.itemInstances ?? []);
  const joined = mapRegion(page, textOf(first!, 'body'), (items) => [...items, ...moved]);
  const emptied = others.reduce((p, o) => mapRegion(p, textOf(o, 'body'), () => []), joined);
  return others.reduce((p, o) => removeItem(p, o.identifier), emptied);
}

/** Where the regions of the old template go in the new one when nobody says otherwise: the same name, a like name, else the main region. */
export function suggestedRegions(page: PageBody, templateName: string): Readonly<Record<string, string>> {
  const regions = templateNamed(templateName)?.regions.map((r) => r.name) ?? [];
  const main = regions.find((r) => ['main', 'leftcol', 'region1', 'top'].includes(r)) ?? regions[0] ?? 'main';
  const alike: Readonly<Record<string, readonly string[]>> = {
    header: ['header', 'subheader', 'top'], subheader: ['subheader', 'header'], main: ['main', 'leftcol', 'region1', 'top'], leftcol: ['leftcol', 'main', 'region1'], centercol: ['centercol', 'main', 'region2'],
    sidebar: ['sidebar', 'rightsidebar', 'leftsidebar', 'rightcol', 'region2'], rightsidebar: ['rightsidebar', 'sidebar', 'rightcol'], leftsidebar: ['leftsidebar', 'sidebar', 'leftcol'], rightcol: ['rightcol', 'sidebar', 'rightsidebar', 'region2'],
  };
  return Object.fromEntries(page.flexiPageRegions.filter((r) => r.type === 'Region').map((r) => [r.name, [r.name, ...(alike[r.name] ?? [])].find((n) => regions.includes(n)) ?? main]));
}

export function changeTemplate(page: PageBody, templateName: string, regions: Readonly<Record<string, string>> = suggestedRegions(page, templateName)): PageBody {
  const template = templateNamed(templateName);
  if (!template) throw new Error(`There is no template ${templateName}.`);
  const old = page.flexiPageRegions.filter((r) => r.type === 'Region');
  const next = template.regions.map((r): PageRegion => ({ name: r.name, type: 'Region', itemInstances: old.filter((o) => regions[o.name] === r.name).flatMap((o) => o.itemInstances) }));
  return { ...page, template: { name: templateName }, flexiPageRegions: [...next, ...page.flexiPageRegions.filter((r) => r.type === 'Facet')] };
}
