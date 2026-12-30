import type { DesignKind, Json, JsonObject } from '../contracts.js';
import { itemName, keyWords } from './diff.js';
import { folderKind } from './folder-access.js';
import { fieldObjects, listedObject, relatedListObjects, siblingProperty } from './reference-objects.js';
import { flowReferences } from './references-flow.js';

/**
 * Something a design mentions. `object` is where a field path starts: an object, `reportType:<name>` or `report:<name>`;
 * null when the design does not say.
 */
export interface Reference {
  readonly kind: DesignKind;
  readonly object: string | null;
  readonly path: string;
  readonly place: string;
}

export type Visit = (key: string, value: string, place: readonly string[], parents: readonly JsonObject[]) => void;

/** Calls `visit` for every text in a body, with the key it is under (a list's items have the list's key). */
export function walkTexts(body: Json, visit: Visit): void {
  const step = (value: Json, key: string, place: readonly string[], parents: readonly JsonObject[]): void => {
    if (typeof value === 'string') {
      if (value !== '') visit(key, value, place, parents);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        const name = typeof item === 'string' ? null : itemName(item);
        step(item, key, name === null ? place : [...place, name], parents);
      }
    } else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        step(v, k, typeof v === 'object' ? [...place, keyWords(k)] : place, [...parents, value]);
      }
    }
  };
  step(body, '', [], []);
}

/** The field paths in a formula: every name that is not a function, a constant or inside quotes. */
export function formulaPaths(source: string): string[] {
  const paths = new Set<string>();
  const token = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|(\$?[A-Za-z]\w*(?:\.[A-Za-z]\w*)*)(\s*\()?/g;
  for (const [, name, call] of source.matchAll(token)) {
    if (name && !call && !/^(true|false|null)$/i.test(name)) paths.add(name);
  }
  return [...paths];
}

/** The automation that an address starts. Its name is part of the address itself: no value of a record can choose one. */
export const flowInAddress = (url: string): string | null => /^\s*\/flow\/(\w+)\/?(?:\?|\s*$)/i.exec(url)?.[1] ?? null;

/** The merge fields of a text: `{!Lead.Company}` gives `Lead.Company`; `{!TODAY() - 1}` gives nothing. */
export function mergePaths(text: string): string[] {
  return [...text.matchAll(/\{!([^{}]*)\}/g)].flatMap(([, inside]) => formulaPaths(inside!));
}

export const FIELD_KEYS: ReadonlySet<string> = new Set([
  'field', 'fields', 'fieldItem', 'column', 'columns', 'sortColumn', 'sortField', 'filterField', 'dateColumn', 'groupingColumn', 'keyFields',
  'summarizedField', 'summaryForeignKey', 'controllingField', 'errorDisplayField', 'fieldName', 'labelField', 'picklistField',
  'fieldNames', 'groupBy', 'summarizeBy', 'aggregateField', 'fieldInstances', 'searchFields', 'nameField', 'relatedObjects',
  'sourceColumnName', 'sortByName', 'primaryTableColumn', 'relatedTableJoinColumn', 'sortKeyField', 'defaultSortField', 'targetParentField',
]);
export const FORMULA_KEYS: ReadonlySet<string> = new Set(['formula', 'defaultValue', 'errorConditionFormula', 'calculatedFormula', 'formulaExpression', 'expression']);
export const TARGET_KEYS: Readonly<Record<string, DesignKind>> = {
  flowDefinition: 'flow', flowName: 'flow', report: 'report', reportName: 'report', dashboard: 'dashboard', dashboardName: 'dashboard',
  valueSetName: 'globalValueSet', targetObject: 'object', referenceTo: 'object', customButtons: 'button', customLink: 'button',
  quickActionName: 'quickAction', actionName: 'quickAction', page: 'page', pageName: 'page', reportType: 'reportType', utilityBar: 'page',
  tabs: 'tab', listView: 'listView', filterName: 'listView', listViewName: 'listView', globalAction: 'quickAction', relatedTable: 'object',
};

/** The layouts an object names, by the part of their name after the dot. */
const OBJECT_LAYOUTS: Readonly<Record<string, DesignKind>> = { layoutAssignment: 'layout', compactLayoutAssignment: 'compactLayout' };

/** Settings of a related-list component that name fields of the records in the list. */
const RELATED_LIST_SETTINGS: ReadonlySet<string> = new Set(['relatedListFieldAliases', 'sortFieldAlias', 'adminFilters']);

/** `Contact.AccountId` as an object and its lookup. */
function lookupOf(name: string): [object: string, field: string] {
  const dot = name.indexOf('.');
  return [name.slice(0, dot), name.slice(dot + 1)];
}

/** A report can compare a column with another one, which then stands where the value does. */
function namesColumn(key: string, parents: readonly JsonObject[]): boolean {
  return key === 'value' && parents.at(-1)?.['columnToColumn'] === true;
}

/** The field of a filter that is kept as text: `{"field":"Status","operator":"equals","value":"Open"}`. */
function filterField(kept: string): string | null {
  try {
    const field = (JSON.parse(kept) as { field?: unknown } | null)?.field;
    return typeof field === 'string' ? field : null;
  } catch {
    return null;
  }
}

/** Everything a design mentions, one entry per mention. */
export function referencesOf(kind: DesignKind, name: string, body: JsonObject): Reference[] {
  if (kind === 'flow') return flowReferences(body);
  const own = objectOf(kind, name, body);
  const found: Reference[] = [];
  const add = (target: DesignKind, object: string | null, path: string, place: readonly string[], fallback: string): void => {
    found.push({ kind: target, object, path, place: place.join(' > ') || fallback });
  };
  if (own && kind !== 'object') add('object', null, own, [], 'Object');

  walkTexts(body, (key, value, place, parents) => {
    if (kind === 'object') {
      const layout = OBJECT_LAYOUTS[key];
      if (layout) add(layout, null, `${name}.${value}`, place, keyWords(key));
      if (key !== 'field' && key !== 'fields') return;
    }
    if (kind === 'field' && parents[1] !== undefined && parents[1] === body['lookupFilter']) {
      if (key === 'field' || key === 'valueField') lookupFilterField(value, place);
      return;
    }
    const from = fieldObjects(kind, own, key, parents);
    const isActionSetting = kind === 'quickAction' && parents[1] !== undefined && parents[1] === body['settings'];
    if (FORMULA_KEYS.has(key)) {
      const source = kind === 'report' ? value.replace(/(?<=\w)\$(?=\w)/g, '.') : value;
      for (const path of formulaPaths(source)) addField(path, place, keyWords(key), from);
      return;
    }
    // The address of a button can start an automation: `/flow/Set_Reminder?recordId=...`.
    const started = kind === 'button' && key === 'url' ? flowInAddress(value) : null;
    if (started) add('flow', null, started, place, 'Address');
    // A field's own label and picklist values are plain words; only what is listed here points anywhere.
    if (value.includes('{!')) for (const path of mergePaths(value)) addField(path, place, keyWords(key));
    else if (kind === 'page' && key === 'value') pageProperty(value, place, parents);
    else if (FIELD_KEYS.has(key) || namesColumn(key, parents)) addField(value, place, keyWords(key), from);
    else if (key === 'relatedList' && value.includes('.')) add('field', ...lookupOf(value), place, 'Related list');
    else if (kind === 'setting' && (key === 'editable' || key === 'filterFields')) addField(value, place, 'Intelligence View');
    else if (kind === 'setting' && key === 'pickColumns') addField(value, place, 'Choosing records');
    else if ((kind === 'setting' || isActionSetting) && key === 'stage') add('field', 'Opportunity', 'StageName', place, 'Stage of the new opportunity');
    else if (isActionSetting && key === 'leadStatus') add('field', 'Lead', 'Status', place, 'Status the lead gets');
    else if (isActionSetting && key === 'template') add('emailTemplate', null, value, place, 'E-mail template to start with');
    else if (kind === 'setting' && (key === 'mapsTo' || key === 'shown' || key === 'matches') && value.includes('.')) add('field', ...lookupOf(value), place, key === 'mapsTo' ? 'Copied to' : 'Fields shown');
    else if (kind === 'reportType' && key === 'relationship') addField(value, place, 'Related object');
    else if (kind === 'report' && key === 'reportType' && value.includes('$')) add('field', ...lookupOf(value.slice(value.indexOf('$') + 1)), place, 'Report type');
    const inFolder = parents.length === 1 && (key === 'folder' || key === 'folderName') ? folderKind(kind) : null;
    const target = TARGET_KEYS[key] ?? inFolder;
    if (target) add(target, null, target === 'listView' && own && !value.includes('.') ? `${own}.${value}` : value, place, keyWords(key));
  });

  /** `Contact.AccountId` is a field of the looked-up object, `$Source.AccountId` one of the lookup's own object. */
  function lookupFilterField(path: string, place: readonly string[]): void {
    if (path.startsWith('$Source.')) add('field', own, path.slice(8), place, 'Lookup filter');
    else if (path.startsWith('$User.')) add('field', 'User', path.slice(6), place, 'Lookup filter');
    else if (path.includes('.')) add('field', ...lookupOf(path), place, 'Lookup filter');
  }

  function addField(path: string, place: readonly string[], fallback: string, from: readonly (string | null)[] = [own]): void {
    const clean = path.replace(/^\$?Record\./, '').replace('$', path.startsWith('$') ? '$' : '.');
    if (/^\$User\./i.test(clean)) add('field', 'User', clean.slice(6), place, fallback);
    else if (!clean.startsWith('$')) for (const object of from) add('field', object, clean, place, fallback);
  }

  /** A component's setting: what it points at follows from the setting's name. */
  function pageProperty(value: string, place: readonly string[], parents: readonly JsonObject[]): void {
    const property = [...parents].reverse().map((p) => p['name']).find((n): n is string => typeof n === 'string') ?? '';
    const listed = listedObject(parents, property);
    if (listed) addField(value, place, 'Field', [listed]);
    else if (property === 'relatedListApiName') {
      if (value.includes('.')) add('field', ...lookupOf(value), place, 'Related list');
    } else if (RELATED_LIST_SETTINGS.has(property)) {
      const field = property === 'adminFilters' ? filterField(value) : value;
      const list = siblingProperty(parents, 'relatedListApiName');
      if (field && field !== '__DEFAULT__' && list) addField(field, place, 'Related list', relatedListObjects(list));
    } else if (/action/i.test(property)) add('quickAction', null, value.includes('.') || !own ? value : `${own}.${value}`, place, 'Actions');
    else if (/flow/i.test(property)) add('flow', null, value, place, 'Flow');
    else if (/report/i.test(property)) add('report', null, value, place, 'Report');
    else if (/filterName|listView/i.test(property)) add('listView', null, value.includes('.') || !own ? value : `${own}.${value}`, place, 'List view');
    else if (/field/i.test(property)) addField(value, place, 'Field');
  }
  return found;
}

/** A mention as where-used looks for it: `leaf` is the last part of the path, in lower case. */
export interface ReferenceStep extends Reference { readonly leaf: string }

/** Each step of a path is a mention of its own: `Room__r.Is_Free__c` uses the lookup and the field. */
export const referenceSteps = (kind: DesignKind, name: string, body: JsonObject): ReferenceStep[] => referencesOf(kind, name, body).flatMap((ref) => {
  const steps = ref.kind === 'field' ? ref.path.split('.').map((_, i, all) => all.slice(0, i + 1).join('.')) : [ref.path];
  return steps.map((path) => ({ ...ref, path, leaf: (ref.kind === 'field' ? path.split('.').at(-1)! : path).toLowerCase() }));
});

/** Kinds with their object in front of the name: `Lead.Company`. */
export const NAMED_AFTER_OBJECT: ReadonlySet<DesignKind> = new Set(['field', 'validationRule', 'layout', 'compactLayout', 'searchLayout', 'listViewButtons', 'quickAction', 'button', 'path', 'listView']);

/** The object a design belongs to. */
export function objectOf(kind: DesignKind, name: string, body: JsonObject): string | null {
  if (kind === 'object') return name;
  for (const key of ['sobjectType', 'object', 'targetObject', 'baseObject']) {
    const value = body[key];
    if (typeof value === 'string' && value !== '') return kind === 'quickAction' && name.includes('.') ? name.split('.')[0]! : value;
  }
  const dot = name.indexOf('.');
  return dot > 0 && NAMED_AFTER_OBJECT.has(kind) ? name.slice(0, dot) : null;
}
