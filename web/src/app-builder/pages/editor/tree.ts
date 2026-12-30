import {
  allItems, componentNamed, facetsInside, facetsOf, findItem, fits, insertItem, movePageItem, newComponent, newField, partLabel, partsOf, regionNamed, templateNamed, textOf,
  type ComponentInstance, type PageBody, type PageClip,
} from '../../engine';

/** What is being dragged over the canvas. */
export type Dragged =
  | { readonly kind: 'component'; readonly name: string }
  | { readonly kind: 'field'; readonly field: string }
  | { readonly kind: 'placed'; readonly id: string };

/** The holder of a facet: the tabset, tab, section or column whose content it is. */
export const holderOf = (page: PageBody, facet: string): ComponentInstance | null => allItems(page).find((i) => i.component && facetsOf(i.component).includes(facet))?.component ?? null;

/** The components around an item, the outermost first. */
export function ancestorsOf(page: PageBody, id: string): readonly string[] {
  const chain: string[] = [];
  for (let at = findItem(page, id); at;) {
    const holder = holderOf(page, at.region);
    if (!holder || chain.includes(holder.identifier)) break;
    chain.unshift(holder.identifier);
    at = findItem(page, holder.identifier);
  }
  return chain;
}

const PARTS = ['flexipage:tab', 'flexipage:accordionSection', 'flexipage:column'];
export const isPart = (componentName: string): boolean => PARTS.includes(componentName);

/** What the breadcrumb and the canvas call an item. `fieldLabel` gives the label of a field. */
export function nameOfItem(page: PageBody, id: string, fieldLabel: (field: string) => string): string {
  const at = findItem(page, id);
  if (at?.field) return fieldLabel(at.field.fieldItem.replace(/^Record\./, ''));
  const c = at?.component;
  if (!c) return '';
  if (c.componentName === 'flexipage:tab' || c.componentName === 'flexipage:accordionSection') return partLabel(textOf(c, 'title')) || (componentNamed(c.componentName)?.label ?? '');
  return componentNamed(c.componentName)?.label ?? c.componentName;
}

/** Fields and blank spaces stand in columns of fields, everything else stands in regions, tabs and sections. */
const isFieldLike = (page: PageBody, dragged: Dragged): boolean => {
  if (dragged.kind === 'field') return true;
  if (dragged.kind === 'component') return dragged.name === 'flexipage:blankSpace';
  const at = findItem(page, dragged.id);
  return at !== undefined && (at.field !== null || at.component?.componentName === 'flexipage:blankSpace');
};

const HIGHLIGHTS = 'record_flexipage:dynamicHighlights';

/** How many fields still fit in a facet; the Dynamic Highlights Panel has room for one name and twelve fields. */
function room(page: PageBody, region: string): number {
  const holder = holderOf(page, region);
  if (holder?.componentName !== HIGHLIGHTS) return Infinity;
  return (textOf(holder, 'primaryField') === region ? 1 : 12) - (regionNamed(page, region)?.itemInstances.length ?? 0);
}

export const countOf = (page: PageBody, componentName: string): number => allItems(page).filter((i) => i.component?.componentName === componentName).length;

/** True while the page may hold one more of it. */
export const canAdd = (page: PageBody, componentName: string): boolean => countOf(page, componentName) < (componentNamed(componentName)?.maxPerPage ?? Infinity);

/** Whether something may be dropped into a region, a tab, a section or a column. */
export function accepts(page: PageBody, region: { readonly name: string; readonly kind: 'region' | 'part' | 'fields' }, dragged: Dragged): boolean {
  const fieldLike = isFieldLike(page, dragged);
  if (fieldLike !== (region.kind === 'fields')) return false;
  const from = dragged.kind === 'placed' ? findItem(page, dragged.id) : undefined;
  if (dragged.kind === 'placed') {
    if (!from) return false;
    if (from.component && (isPart(from.component.componentName) || facetsInside(page, from.component).includes(region.name))) return false;
  }
  if (fieldLike) {
    const blank = dragged.kind === 'component' || from?.component != null;
    if (blank && holderOf(page, region.name)?.componentName === HIGHLIGHTS) return false;
    return from?.region === region.name || room(page, region.name) > 0;
  }
  if (dragged.kind !== 'component') return true;
  const def = componentNamed(dragged.name);
  return def !== undefined && fits(def, page.type, page.sobjectType) && canAdd(page, dragged.name);
}

/** The page after a drop, and what to select. */
export function dropped(page: PageBody, region: string, index: number, dragged: Dragged): { readonly body: PageBody; readonly select: string } {
  if (dragged.kind === 'placed') return { body: movePageItem(page, dragged.id, region, index), select: dragged.id };
  const clip: PageClip = dragged.kind === 'field' ? { item: newField(page, dragged.field), facets: [] } : newComponent(page, dragged.name);
  return { body: insertItem(page, region, index, clip), select: (clip.item.componentInstance ?? clip.item.fieldInstance)!.identifier };
}

interface Spot { readonly region: string; readonly index: number }
const endOf = (page: PageBody, region: string): Spot => ({ region, index: regionNamed(page, region)?.itemInstances.length ?? 0 });

/** What the person pointed at: an item by its identifier, or an empty region. */
type Aim = string | { readonly region: string } | null;

const holdsFields = (page: PageBody, region: string): boolean => {
  const holder = holderOf(page, region)?.componentName;
  return holder === 'flexipage:column' || holder === HIGHLIGHTS;
};

/** Where new things go: into the empty region that was clicked, into the selected tab, section or column, after the selected component, or at the end of the main region. */
function spotFor(page: PageBody, aim: Aim, fieldLike: boolean): Spot | null {
  if (aim !== null && typeof aim !== 'string' && holdsFields(page, aim.region) === fieldLike) return endOf(page, aim.region);
  const selected = typeof aim === 'string' ? aim : null;
  const chain = selected === null ? [] : [...ancestorsOf(page, selected), selected].reverse();
  for (const id of chain) {
    const at = findItem(page, id);
    if (!at) continue;
    const c = at.component;
    if (fieldLike) {
      if (at.field || c?.componentName === 'flexipage:blankSpace') return { region: at.region, index: at.index + 1 };
      if (c?.componentName === 'flexipage:column') return endOf(page, textOf(c, 'body'));
      if (c?.componentName === 'flexipage:fieldSection') return endOf(page, partsOf(page, c)[0]?.body ?? '');
      if (c?.componentName === HIGHLIGHTS) return endOf(page, textOf(c, 'secondaryFields'));
    } else if (c && !isFieldLike(page, { kind: 'placed', id })) {
      if (c.componentName === 'flexipage:tab' || c.componentName === 'flexipage:accordionSection') return endOf(page, textOf(c, 'body'));
      if (!isPart(c.componentName)) return { region: at.region, index: at.index + 1 };
    }
  }
  if (fieldLike) {
    const section = allItems(page).filter((i) => i.component?.componentName === 'flexipage:fieldSection').at(-1)?.component;
    return section ? endOf(page, partsOf(page, section)[0]?.body ?? '') : null;
  }
  const regions = templateNamed(page.template.name)?.regions ?? [];
  const main = regions.find((r) => r.name === 'main') ?? regions[0];
  return main ? endOf(page, main.name) : null;
}

/** Adds something without dragging it: the keyboard's way from the palette. Null: there is no place for it. */
export function added(page: PageBody, selected: Aim, dragged: Dragged): { readonly body: PageBody; readonly select: string } | null {
  const fieldLike = isFieldLike(page, dragged);
  const spot = spotFor(page, selected, fieldLike);
  return spot && accepts(page, { name: spot.region, kind: fieldLike ? 'fields' : 'region' }, dragged) ? dropped(page, spot.region, spot.index, dragged) : null;
}

/** Paste lands after the selected thing, or in the empty region that was clicked. Null: it does not fit there. */
export function pasteSpot(page: PageBody, selected: Aim, clip: PageClip): ((clip: PageClip) => PageBody) | null {
  const c = clip.item.componentInstance;
  if (c && isPart(c.componentName)) return null;
  const fieldLike = c === null || c.componentName === 'flexipage:blankSpace';
  const spot = spotFor(page, selected, fieldLike);
  if (!spot || (c ? !canAdd(page, c.componentName) : room(page, spot.region) < 1)) return null;
  return (fresh) => insertItem(page, spot.region, spot.index, fresh);
}
