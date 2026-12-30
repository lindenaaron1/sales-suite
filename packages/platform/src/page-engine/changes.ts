import type { ComponentInstance, ComponentProperty, PageBody } from '../contracts.js';
import { componentNamed, partLabel } from './catalogue/index.js';
import { SHOWN } from './catalogue/props.js';
import { facetProperties, facetsOf, fieldOf, sectionLabel } from './parts.js';
import { allItems, isSwitchedOn, itemsOf, property, textOf, type Placed } from './read.js';
import { templateNamed } from './templates.js';
import type { PropertyDef } from './types.js';
import { valueWords, type PartNames } from './value-words.js';

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const idOf = (i: Placed): string => (i.component ?? i.field)!.identifier;
const PARTS: Readonly<Record<string, string>> = { 'flexipage:tab': 'tab', 'flexipage:accordionSection': 'section' };
const SHORT = 40;

/** Fields by their names, unless the caller knows their labels. */
type FieldName = (field: string) => string;
const asItIs: FieldName = (field) => field;

export function nameOf({ component: c, field }: Placed, fieldName: FieldName = asItIs): string {
  if (field) return `the field ${fieldName(fieldOf(field))}`;
  const part = PARTS[c!.componentName];
  if (part) return `the ${part} "${partLabel(textOf(c!, 'title') || textOf(c!, 'label'))}"`;
  if (c!.componentName === 'flexipage:fieldSection') return `the field section "${sectionLabel(textOf(c!, 'label'))}"`;
  return componentNamed(c!.componentName)?.label ?? (property(c!, 'label')?.value || c!.componentName);
}

/** The component a facet belongs to; null for a region of the template. */
export const holderOf = (page: PageBody, region: string): ComponentInstance | null => allItems(page).find((i) => i.component && facetsOf(i.component).includes(region))?.component ?? null;

/** Where something stands: a region of the template, a tab, or a field section. */
export function placeOf(page: PageBody, region: string): string | null {
  const label = templateNamed(page.template.name)?.regions.find((r) => r.name === region)?.label;
  if (label) return label;
  const holder = holderOf(page, region);
  if (!holder) return null;
  const at = allItems(page).find((i) => i.component === holder)!;
  return holder.componentName === 'flexipage:column' ? placeOf(page, at.region) : nameOf(at);
}

function changeWords(def: PropertyDef | undefined, label: string, was: string, now: string, names: PartNames | undefined): string {
  if (def?.kind === 'checkbox') return `${label} turned ${now === 'true' ? 'on' : 'off'}`;
  const words = (v: string): string => (names ? valueWords(def, v, names) : def?.choices?.find((c) => c.value === v)?.label ?? v);
  const plain = def?.kind !== 'richText' && [was, now].every((v) => words(v).length <= SHORT);
  if (!plain) return `${label} changed`;
  if (!was) return `${label} set to "${words(now)}"`;
  return now ? `${label} changed from "${words(was)}" to "${words(now)}"` : `${label} emptied`;
}

function listWords(label: string, was: NonNullable<ComponentProperty['valueList']>['valueListItems'], now: typeof was): string {
  const [before, after] = [was.map((i) => i.value), now.map((i) => i.value)];
  const added = after.filter((v) => !before.includes(v)).length;
  const removed = before.filter((v) => !after.includes(v)).length;
  const counts = [added ? `${added} added` : '', removed ? `${removed} removed` : ''].filter(Boolean).join(', ');
  return `${label}: ${counts || (same(before, after) ? 'visibility changed' : 'order changed')}`;
}

function componentWords(was: ComponentInstance, now: ComponentInstance, names?: PartNames): string[] {
  const defs = componentNamed(now.componentName)?.properties ?? [];
  const known = defs.map((p) => p.name);
  const all = new Set([...known, ...was.componentInstanceProperties.map((p) => p.name), ...now.componentInstanceProperties.map((p) => p.name)]);
  const held = facetProperties(now.componentName);
  return [...all].filter((n) => !held.includes(n)).flatMap((name) => {
    if (name === SHOWN.name) return isSwitchedOn(was) === isSwitchedOn(now) ? [] : [isSwitchedOn(now) ? 'switched on' : 'switched off'];
    const def = defs.find((p) => p.name === name);
    const label = def?.label ?? name;
    const lists = [property(was, name), property(now, name)].some((p) => p?.valueList) || Array.isArray(def?.default);
    if (lists) return same(itemsOf(was, name), itemsOf(now, name)) ? [] : [listWords(label, itemsOf(was, name), itemsOf(now, name))];
    return textOf(was, name) === textOf(now, name) ? [] : [changeWords(def, label, textOf(was, name), textOf(now, name), names)];
  });
}

const BEHAVIOR: Readonly<Record<string, string>> = { required: 'now required', readonly: 'now read-only', none: 'no longer required or read-only' };

function itemWords(was: Placed, now: Placed, names?: PartNames): string[] {
  const [before, after] = [was.component ?? was.field, now.component ?? now.field];
  const words = was.component && now.component ? componentWords(was.component, now.component, names) : [];
  const behavior = (i: Placed): string => i.field?.fieldInstanceProperties.find((p) => p.name === 'uiBehavior')?.value ?? 'none';
  if (behavior(was) !== behavior(now)) words.push(BEHAVIOR[behavior(now)] ?? 'changed');
  if (!same(before!.visibilityRule, after!.visibilityRule)) words.push('visibility changed');
  return words;
}

const start = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** What comes or goes inside something else that comes or goes needs no line of its own. */
export function alone(page: PageBody, item: Placed, others: ReadonlyMap<string, Placed>): boolean {
  const holder = holderOf(page, item.region);
  return item.component?.componentName !== 'flexipage:column' && (holder === null || others.has(holder.identifier));
}

/** What a person did to a page, in the words of the App Builder: one line for each component or field. */
export function pageChanges(before: PageBody, after: PageBody, names?: PartNames): readonly string[] {
  const fieldName: FieldName = names ? (field) => names.field(field) : asItIs;
  const lines: string[] = [];
  if (before.template.name !== after.template.name) lines.push(`Changed the template to ${templateNamed(after.template.name)?.label ?? after.template.name}`);
  if ((before.description ?? '') !== (after.description ?? '')) lines.push('Changed the description');
  const [old, now] = [new Map(allItems(before).map((i) => [idOf(i), i])), new Map(allItems(after).map((i) => [idOf(i), i]))];
  const at = (page: PageBody, region: string, word: string): string => { const place = placeOf(page, region); return place ? ` ${word} ${place}` : ''; };
  for (const [id, item] of now) if (!old.has(id) && alone(after, item, old)) lines.push(`Added ${nameOf(item, fieldName)}${at(after, item.region, 'to')}`);
  for (const [id, item] of old) if (!now.has(id) && alone(before, item, now)) lines.push(`Removed ${nameOf(item, fieldName)}${at(before, item.region, 'from')}`);
  for (const [id, item] of now) {
    const was = old.get(id);
    if (!was) continue;
    const words = itemWords(was, item, names);
    if (words.length > 0) lines.push(start(`${nameOf(item, fieldName)}: ${words.join(', ')}`));
    if (was.region !== item.region) lines.push(`Moved ${nameOf(item, fieldName)}${at(after, item.region, 'to')}`);
  }
  for (const region of after.flexiPageRegions) {
    const order = (items: Iterable<Placed>): string[] => [...items].filter((i) => i.region === region.name && old.get(idOf(i))?.region === region.name && now.get(idOf(i))?.region === region.name).map(idOf);
    if (!same(order(old.values()), order(now.values()))) lines.push(`Changed the order${at(after, region.name, 'in')}`);
  }
  return lines;
}
