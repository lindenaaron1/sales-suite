import type { ComponentInstance, FieldDef, PageBody, VisibilityRule } from '../contracts.js';
import { componentNamed, fits } from './catalogue/index.js';
import { LogicProblem, parseLogic } from './logic.js';
import { facetsOf, fieldOf, highlightFields } from './parts.js';
import { allItems, itemsOf, regionNamed, textOf } from './read.js';
import { templateNamed } from './templates.js';
import type { PropertyDef } from './types.js';
import { operatorsFor, ruleSource } from './visibility.js';

/** `error` stops Save; `warning` is shown and saved anyway. */
export interface PageProblem {
  readonly level: 'error' | 'warning';
  readonly message: string;
  /** The component or field to select in the canvas. */
  readonly identifier: string | null;
  readonly property?: string;
}

export interface ValidationContext {
  /** The fields of the page's object. Without them, fields are not checked. */
  readonly fields?: readonly FieldDef[];
  /** Whether a design the page points to exists. */
  readonly has?: (kind: 'flow' | 'report' | 'dashboard' | 'listView' | 'object' | 'quickAction' | 'button', name: string, on?: string) => boolean;
}

const LOOKED_UP: Partial<Record<PropertyDef['kind'], 'flow' | 'report' | 'dashboard' | 'object'>> = { flow: 'flow', report: 'report', dashboard: 'dashboard', object: 'object' };

export function validatePage(page: PageBody, { fields, has }: ValidationContext = {}): readonly PageProblem[] {
  const problems: PageProblem[] = [];
  const say = (level: PageProblem['level'], message: string, identifier: string | null = null, property?: string): void => {
    problems.push({ level, message, identifier, ...(property && { property }) });
  };
  const byField = new Map((fields ?? []).map((f) => [f.name, f]));

  if (!page.masterLabel.trim()) say('error', 'Enter a label for the page.');
  if (page.type === 'RecordPage' && !page.sobjectType) say('error', 'Choose the object of the page.');
  const template = templateNamed(page.template.name);
  if (!template) say('error', 'The template of this page does not exist. Choose another template.');
  else if (!template.pages.includes(page.type)) say('error', `The template ${template.label} is not made for this type of page.`);

  const held = new Set(allItems(page).flatMap((i) => (i.component ? facetsOf(i.component) : [])));
  for (const region of page.flexiPageRegions) {
    if (region.type === 'Region' && template && region.itemInstances.length > 0 && !template.regions.some((r) => r.name === region.name)) {
      say('error', `The template has no region ${region.name}, but there are components in it.`);
    }
    if (region.type === 'Facet' && !held.has(region.name)) say('warning', `The components in ${region.name} are inside nothing, so they never show.`);
  }

  const seen = new Set<string>();
  const uses = new Map<string, number>();
  for (const { component, field } of allItems(page)) {
    const { identifier, visibilityRule } = (component ?? field)!;
    if (seen.has(identifier)) say('error', `Two parts of the page have the same name, ${identifier}.`, identifier);
    seen.add(identifier);
    checkRule(visibilityRule, page, byField, (message) => say('error', message, identifier));
    if (field && fields) {
      const def = byField.get(fieldOf(field).split('.')[0]!);
      if (!def && !fieldOf(field).includes('.')) say('error', `The field ${fieldOf(field)} does not exist.`, identifier);
    }
    if (!component) continue;
    uses.set(component.componentName, (uses.get(component.componentName) ?? 0) + 1);
    checkComponent(component, page, has, (level, message, property) => say(level, message, identifier, property));
    for (const name of facetsOf(component)) if (!regionNamed(page, name)) say('error', `A part of ${labelOf(component)} is missing.`, identifier);
    if (component.componentName === 'record_flexipage:dynamicHighlights' && highlightFields(page, component).secondary.length > 12) say('error', 'The Dynamic Highlights Panel holds up to 12 fields.', identifier);
  }
  for (const [name, times] of uses) {
    const max = componentNamed(name)?.maxPerPage;
    if (max && times > max) say('error', `Use ${componentNamed(name)!.label} only ${max === 1 ? 'once' : `${max} times`} per page.`, allItems(page).filter((i) => i.component?.componentName === name)[max]!.component!.identifier);
  }
  if (fields) checkRequiredFields(page, fields, say);
  return problems;
}

const labelOf = (c: ComponentInstance): string => componentNamed(c.componentName)?.label ?? c.componentName;

function checkComponent(c: ComponentInstance, page: PageBody, has: ValidationContext['has'], say: (level: PageProblem['level'], message: string, property?: string) => void): void {
  const def = componentNamed(c.componentName);
  if (!def) return say('error', `The component ${c.componentName} does not exist. Remove it.`);
  if (!fits(def, page.type, page.sobjectType)) say('error', `${def.label} can't be used on this page.`);
  for (const p of def.properties) {
    if (p.shownWhen && textOf(c, p.shownWhen.name) !== p.shownWhen.value) continue;
    const value = textOf(c, p.name);
    const items = itemsOf(c, p.name);
    if (p.required && !value && items.length === 0) { say('error', `${def.label}: complete the field ${p.label}.`, p.name); continue; }
    if (p.kind === 'number' && value !== '') {
      const n = Number(value);
      if (!Number.isInteger(n)) say('error', `${def.label}: ${p.label} must be a whole number.`, p.name);
      else if ((p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max)) say('error', `${def.label}: ${p.label} must be from ${p.min ?? 0} to ${p.max ?? 'any number'}.`, p.name);
    }
    if (p.kind === 'select' && value && p.choices && p.choices.length > 0 && !p.choices.some((x) => x.value === value)) say('error', `${def.label}: ${p.label} has a value that does not exist.`, p.name);
    if (p.max !== undefined && p.kind !== 'number' && items.length > p.max) say('error', `${def.label}: ${p.label} holds up to ${p.max}.`, p.name);
    const looked = LOOKED_UP[p.kind];
    if (looked && value && has && !has(looked, value)) say('error', `${def.label}: ${p.label} points to something that no longer exists.`, p.name);
    if (p.kind === 'listView' && value && has && !has('listView', value, textOf(c, p.dependsOn ?? ''))) say('error', `${def.label}: ${p.label} points to a list view that no longer exists.`, p.name);
    // Quick actions and custom buttons are named `Object.Name`; the ready actions have no dot and always exist.
    const isGone = (action: string): boolean => action.includes('.') && has !== undefined && !has('quickAction', action) && !has('button', action);
    if (p.kind === 'action' && isGone(value)) say('error', `${def.label}: ${p.label} points to an action that no longer exists.`, p.name);
    if (p.kind === 'actions') for (const i of items) if (isGone(i.value)) say('warning', `${def.label}: the action ${i.value} no longer exists.`, p.name);
  }
}

function checkRule(rule: VisibilityRule | null, page: PageBody, fields: ReadonlyMap<string, FieldDef>, say: (message: string) => void): void {
  if (!rule) return;
  rule.criteria.forEach((c, i) => {
    const source = ruleSource(c.leftValue);
    if (source.kind === 'unknown') return say(`Filter ${i + 1}: choose a field.`);
    if (source.kind === 'record' && page.type !== 'RecordPage') say(`Filter ${i + 1}: only a record page has a record to look at.`);
    if (source.kind === 'record' && fields.size > 0 && !source.path.includes('.')) {
      const field = fields.get(source.path);
      if (!field) say(`Filter ${i + 1}: the field ${source.path} does not exist.`);
      else if (c.operator !== 'NE' && !operatorsFor(field.resultType ?? field.type).includes(c.operator)) say(`Filter ${i + 1}: ${field.label} can't be compared this way.`);
    }
  });
  if (!rule.booleanFilter) return;
  try {
    parseLogic(rule.booleanFilter, rule.criteria.length);
  } catch (e) {
    say(e instanceof LogicProblem ? e.message : 'Check the filter logic.');
  }
}

/** A page with fields of its own that lacks a required field cannot make a record. This warns, and saves. */
function checkRequiredFields(page: PageBody, fields: readonly FieldDef[], say: (level: 'warning', message: string) => void): void {
  const placed = new Set(allItems(page).flatMap((i) => (i.field ? [fieldOf(i.field)] : [])));
  if (placed.size === 0 || allItems(page).some((i) => i.component?.componentName === 'force:detailPanel')) return;
  const missing = fields.filter((f) => f.required && f.createable && f.type !== 'boolean' && !placed.has(f.name));
  if (missing.length > 0) say('warning', `These required fields are not on the page: ${missing.map((f) => f.label).join(', ')}.`);
}
