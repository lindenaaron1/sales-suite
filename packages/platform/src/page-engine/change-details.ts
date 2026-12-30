import type { ComponentInstance, ComponentProperty, PageBody, VisibilityRule } from '../contracts.js';
import { alone, idOf, nameOf, placeOf, same } from './changes.js';
import { componentNamed } from './catalogue/index.js';
import { SHOWN } from './catalogue/props.js';
import { facetProperties, partsOf } from './parts.js';
import { allItems, isSwitchedOn, itemsOf, property, textOf, type Placed } from './read.js';
import { templateNamed } from './templates.js';
import type { PropertyDef } from './types.js';
import { valueWords, type PartNames } from './value-words.js';
import { ruleSource, type RuleOperator } from './visibility.js';

/** One difference between two versions of a page, each side in words. */
export interface PageDetail {
  readonly path: string;
  readonly kind: 'added' | 'removed' | 'changed' | 'reordered';
  readonly before: string | null;
  readonly after: string | null;
}

const start = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const BEHAVIOR: Readonly<Record<string, string>> = { required: 'Required', readonly: 'Read-only', none: 'Can be changed' };
const SOURCES: Readonly<Record<string, string>> = { user: 'User', client: 'Window', permission: 'Permission' };

const COMPARED: Readonly<Record<RuleOperator, string>> = {
  EQUAL: 'is', NE: 'is not', GT: 'is greater than', GE: 'is at least', LT: 'is less than', LE: 'is at most', CONTAINS: 'contains', BLANK: 'is blank', NOT_BLANK: 'is not blank',
};

/** A rule about who sees something: "Status is New". */
function ruleWords(rule: VisibilityRule | null, names: PartNames): string | null {
  if (!rule) return null;
  const lines = rule.criteria.map((c) => {
    const { kind, path } = ruleSource(c.leftValue);
    const left = kind === 'record' ? names.field(path) : kind === 'user' ? `User ${names.field(path, 'User')}` : [SOURCES[kind], names.field(path, null)].filter(Boolean).join(' ');
    return [left, COMPARED[c.operator] ?? c.operator, c.rightValue].filter(Boolean).join(' ');
  });
  return rule.booleanFilter && lines.length > 1 ? `${lines.map((line, i) => `${i + 1}. ${line}`).join('; ')} (${rule.booleanFilter})` : lines.join(' and ');
}

const isList = (def: PropertyDef | undefined, ...kept: readonly (ComponentProperty | undefined)[]): boolean => Array.isArray(def?.default) || kept.some((p) => p?.valueList);

function settingWords(page: PageBody, c: ComponentInstance, name: string, names: PartNames, asList: boolean): string {
  const def = componentNamed(c.componentName)?.properties.find((p) => p.name === name);
  if (def?.kind === 'part') return partsOf(page, c).find((p) => p.identifier === textOf(c, name))?.label ?? '';
  if (!asList) return valueWords(def, textOf(c, name), names);
  return itemsOf(c, name).map((i) => { const rule = ruleWords(i.visibilityRule, names); return `${valueWords(def, i.value, names)}${rule ? ` (only when ${rule})` : ''}`; }).join(', ');
}

/** The settings a person sees, with their labels. Which parts a component holds is told by those parts. */
function settingsOf(...all: readonly ComponentInstance[]): { readonly name: string; readonly label: string; readonly def: PropertyDef | undefined }[] {
  const defs = componentNamed(all[0]!.componentName)?.properties ?? [];
  const held = facetProperties(all[0]!.componentName);
  const kept = all.flatMap((c) => c.componentInstanceProperties.map((p) => p.name));
  return [...new Set([...defs.map((p) => p.name), ...kept])].filter((n) => !held.includes(n) && n !== SHOWN.name).flatMap((name) => {
    const def = defs.find((p) => p.name === name);
    return def && def.kind !== 'hidden' && def.kind !== 'parts' && def.kind !== 'fields' ? [{ name, label: def.label, def }] : [];
  });
}

/** All of one component or field in a line, for one that came or went. */
function wholeWords(page: PageBody, item: Placed, names: PartNames): string {
  if (item.field) return BEHAVIOR[behaviorOf(item)] ?? 'On the page';
  const c = item.component!;
  const words = settingsOf(c).flatMap(({ name, label, def }) => {
    const kept = property(c, name);
    const said = kept ? settingWords(page, c, name, names, isList(def, kept)) : '';
    return said ? [`${label}: ${said}`] : [];
  });
  return [...words, ...(c.visibilityRule ? [`Shown only when ${ruleWords(c.visibilityRule, names)}`] : [])].join(', ') || 'On the page';
}

const behaviorOf = (i: Placed): string => i.field?.fieldInstanceProperties.find((p) => p.name === 'uiBehavior')?.value ?? 'none';

/** Every difference between two versions of a page, by the labels of its parts and their settings. */
export function pageDetails(before: PageBody, after: PageBody, names: PartNames): readonly PageDetail[] {
  const out: PageDetail[] = [];
  const add = (path: string, was: string | null, now: string | null): void => {
    const [b, a] = [was || null, now || null];
    if (b !== a) out.push({ path, kind: b === null ? 'added' : a === null ? 'removed' : 'changed', before: b, after: a });
  };
  const template = (page: PageBody): string => templateNamed(page.template.name)?.label ?? 'Another template';
  add('Label', before.masterLabel, after.masterLabel);
  add('Description', before.description, after.description);
  add('Template', template(before), template(after));

  const [old, now] = [new Map(allItems(before).map((i) => [idOf(i), i])), new Map(allItems(after).map((i) => [idOf(i), i]))];
  const placed = (page: PageBody, region: string): string => start((placeOf(page, region) ?? 'The page').replace(/^the /, ''));
  const called = (item: Placed): string => start(nameOf(item, (f) => names.field(f)).replace(/^the /, ''));
  const at = (page: PageBody, item: Placed): string => `${placed(page, item.region)} > ${called(item)}`;

  for (const [id, item] of now) if (!old.has(id) && alone(after, item, old)) add(at(after, item), null, wholeWords(after, item, names));
  for (const [id, item] of old) if (!now.has(id) && alone(before, item, now)) add(at(before, item), wholeWords(before, item, names), null);
  for (const [id, item] of now) {
    const was = old.get(id);
    if (!was) continue;
    const path = at(after, item);
    if (was.region !== item.region) add(`${called(item)} > Place`, placed(before, was.region), placed(after, item.region));
    if (was.component && item.component) {
      const [b, a] = [was.component, item.component];
      add(`${path} > ${SHOWN.label}`, isSwitchedOn(b) ? 'Yes' : 'No', isSwitchedOn(a) ? 'Yes' : 'No');
      for (const { name, label, def } of settingsOf(a, b)) {
        const asList = isList(def, property(b, name), property(a, name));
        if (asList ? same(itemsOf(b, name), itemsOf(a, name)) : textOf(b, name) === textOf(a, name)) continue;
        add(`${path} > ${label}`, settingWords(before, b, name, names, asList), settingWords(after, a, name, names, asList));
      }
    }
    if (was.field && item.field) add(`${path} > Behavior`, BEHAVIOR[behaviorOf(was)] ?? behaviorOf(was), BEHAVIOR[behaviorOf(item)] ?? behaviorOf(item));
    add(`${path} > Visibility`, ruleWords((was.component ?? was.field)!.visibilityRule, names), ruleWords((item.component ?? item.field)!.visibilityRule, names));
  }
  for (const region of after.flexiPageRegions) {
    const order = (items: Iterable<Placed>): Placed[] => [...items].filter((i) => i.region === region.name && old.get(idOf(i))?.region === region.name && now.get(idOf(i))?.region === region.name);
    const [b, a] = [order(old.values()), order(now.values())];
    if (!same(b.map(idOf), a.map(idOf))) out.push({ path: `Order in ${placed(after, region.name)}`, kind: 'reordered', before: b.map(called).join(', '), after: a.map(called).join(', ') });
  }
  return out;
}
