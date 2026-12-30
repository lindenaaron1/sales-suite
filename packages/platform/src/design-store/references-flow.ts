import type { Json, JsonObject } from '../contracts.js';
import { formulaNames } from '../formula/names.js';
import { formulaPaths, mergePaths, walkTexts, type Reference } from './references.js';

/** Keys whose text names a resource of the flow, perhaps with a field after it: `$Record.Phone`, `varLead.Company`. */
const RESOURCE_KEYS = new Set([
  'elementReference', 'assignToReference', 'leftValueReference', 'collectionReference', 'inputReference', 'outputReference',
  'assignRecordIdToReference', 'objectFieldReference', 'transformValueReference', 'resumeDateReference',
]);
const FLOW_FORMULAS: ReadonlySet<string> = new Set(['formulaExpression', 'expression', 'formula', 'filterFormula']);
/** Keys that name a field of the object their element works on. */
const ELEMENT_FIELD_KEYS = new Set(['field', 'queriedFields', 'sortField', 'recordField', 'displayField', 'valueField', 'picklistField']);

function text(value: Json | undefined): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function items(body: JsonObject, key: string): JsonObject[] {
  const list = body[key];
  return Array.isArray(list) ? list.filter((i): i is JsonObject => typeof i === 'object' && i !== null && !Array.isArray(i)) : [];
}

/** The Data Table components of a flow's screens. Their columns are a list inside one text. */
function dataTables(body: JsonObject): { readonly name: string; readonly source: string; readonly columns: readonly string[]; readonly screen: string }[] {
  const inside = (holder: JsonObject): JsonObject[] => items(holder, 'fields').flatMap((f) => [f, ...inside(f)]);
  return items(body, 'screens').flatMap((screen) => inside(screen).filter((f) => text(f['extensionName'])?.toLowerCase() === 'flowruntime:datatable').map((f) => {
    const input = (name: string): JsonObject => (items(f, 'inputParameters').find((p) => p['name'] === name)?.['value'] ?? {}) as JsonObject;
    return { name: String(f['name']), source: text(input('tableData')['elementReference']) ?? '', columns: columnNames(text(input('columns')['stringValue']) ?? '[]'), screen: String(screen['name']) };
  }));
}

function columnNames(json: string): string[] {
  try {
    const columns: unknown = JSON.parse(json);
    return Array.isArray(columns) ? columns.map((c: { apiName?: unknown } | null) => c?.apiName).filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

/** `$Record` and the like may be written in any case, the names of the flow's own resources may not. */
const asKept = (name: string): string => (name.startsWith('$') ? name.toLowerCase() : name);

/** The object behind each record resource of a flow. */
function recordResources(body: JsonObject): Map<string, string> {
  const found = new Map<string, string>([['$user', 'User']]);
  const start = body['start'] as JsonObject | undefined;
  const startObject = text(start?.['object']);
  if (startObject) for (const name of ['$record', '$record__prior']) found.set(name, startObject);
  for (const variable of items(body, 'variables')) {
    const object = text(variable['objectType']);
    if (object) found.set(String(variable['name']), object);
  }
  for (const key of ['recordLookups', 'recordCreates', 'dynamicChoiceSets']) {
    for (const element of items(body, key)) {
      const object = text(element['object']);
      if (object) found.set(String(element['name']), object);
    }
  }
  for (const transform of items(body, 'transforms')) {
    const object = text(transform['objectType']);
    if (object) found.set(String(transform['name']), object);
  }
  const tables = dataTables(body);
  // A loop's item has the object of the collection it goes through, which may be another loop's, a filter's or the selected rows of a table.
  for (let pass = 0; pass < 3; pass++) {
    for (const table of tables) {
      const object = found.get(asKept(table.source));
      if (object) for (const output of ['firstSelectedRow', 'selectedRows']) found.set(`${table.name}.${output}`, object);
    }
    for (const key of ['loops', 'collectionProcessors']) {
      for (const element of items(body, key)) {
        const object = found.get(asKept(text(element['collectionReference']) ?? ''));
        if (object) found.set(String(element['name']), object);
      }
    }
  }
  // The item that a filter of a collection looks at.
  for (const { name } of items(body, 'collectionProcessors')) {
    const object = found.get(String(name));
    if (object) found.set(`currentItem_${String(name)}`, object);
  }
  return found;
}

/** The object of the records that a reference of a flow stands for (`Get_Lead`, `varLead`, `$Record`). Null when the flow does not say. */
function flowObjects(body: JsonObject): (reference: string) => string | null {
  const resources = recordResources(body);
  return (reference) => resources.get(asKept(reference)) ?? null;
}

export function flowReferences(body: JsonObject): Reference[] {
  const objectOf = flowObjects(body);
  const found: Reference[] = [];
  const add = (kind: Reference['kind'], object: string | null, path: string, place: readonly string[]): void => {
    found.push({ kind, object, path, place: place.join(' > ') || 'Automation' });
  };
  const resource = (path: string, place: readonly string[]): void => {
    const steps = path.split('.');
    for (const head of [1, 2]) {
      const object = objectOf(steps.slice(0, head).join('.'));
      if (object && steps.length > head) add('field', object, steps.slice(head).join('.'), place);
    }
  };
  /** An element says its object, or it names the records that it works on. */
  const elementObject = (parents: readonly JsonObject[]): string | null => {
    for (const parent of [...parents].reverse()) {
      const records = text(parent['inputReference']) ?? text(parent['collectionReference']);
      const object = text(parent['object']) ?? (records && objectOf(records));
      if (object) return object;
    }
    return null;
  };
  for (const { name, source, columns, screen } of dataTables(body)) {
    const object = objectOf(source);
    if (object) for (const column of columns) add('field', object, column, ['screens', screen, name]);
  }
  walkTexts(body, (key, value, place, parents) => {
    if (key === 'object' || key === 'objectType') add('object', null, value, place);
    else if (key === 'flowName') add('flow', null, value, place);
    else if (key === 'fieldSelection') add('field', text((body['start'] as JsonObject | undefined)?.['object']), value, place);
    else if (key === 'outputFieldApiName') add('field', text([...parents].reverse().find((p) => text(p['objectType']))?.['objectType']), value, place);
    else if (key === 'actionName') {
      const type = text(parents.at(-1)?.['actionType']);
      add(type === 'flow' ? 'flow' : 'quickAction', null, value, place);
    } else if (RESOURCE_KEYS.has(key)) resource(value, place);
    else if (FLOW_FORMULAS.has(key)) {
      // With braces or without them. One that can't be read is searched for whatever looks like a name.
      for (const path of formulaNames(value) ?? formulaPaths(value)) resource(path, place);
    } else if (value.includes('{!')) for (const path of mergePaths(value)) resource(path, place);
    else if (ELEMENT_FIELD_KEYS.has(key)) {
      const object = elementObject(parents);
      if (object) add('field', object, value, place);
    }
  });
  return found;
}
