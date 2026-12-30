import type { Json, JsonObject } from '../contracts.js';
import { walkTexts } from './references.js';
import type { Count } from './take-out.js';

/** The elements that do one thing and hand on: the automation runs on without them. */
const STEPS = ['recordLookups', 'recordCreates', 'recordUpdates', 'recordDeletes', 'actionCalls', 'subflows'] as const;

/** Where a step puts its answer into a variable, which others may read. */
const GIVES = ['outputReference', 'assignRecordIdToReference', 'outputAssignments', 'outputParameters'] as const;
const hasValue = (value: Json | undefined): boolean => (Array.isArray(value) ? value.length > 0 : Boolean(value));

const isObject =(value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const items = (body: JsonObject, list: string): readonly JsonObject[] => (Array.isArray(body[list]) ? (body[list] as Json[]).filter(isObject) : []);

/** Whether anything but a connector reads the element: its answer, or whether it ran. */
function isRead(body: JsonObject, name: string): boolean {
  const word = new RegExp(String.raw`(?<![\w.])${name}(?!\w)`);
  let found = false;
  walkTexts(body, (key, value) => { if (key !== 'targetReference' && key !== 'startElementReference' && key !== 'label' && word.test(value)) found = true; });
  return found;
}

/** What led to the element now leads to the one behind it. */
function joined(value: Json, name: string, next: JsonObject | null): Json {
  if (Array.isArray(value)) return value.map((v) => joined(v, name, next));
  if (!isObject(value)) return value;
  const kept: Record<string, Json> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'startElementReference' && inner === name) kept[key] = next?.['targetReference'] ?? null;
    else if (!isObject(inner) || inner['targetReference'] !== name) kept[key] = joined(inner, name, next);
    else kept[key] = next && { ...next, ...((inner['isGoTo'] === true || next['isGoTo'] === true) && { isGoTo: true }) };
  }
  return kept;
}

/** Leaves out each step that is about the design and that nothing else in the automation needs. */
export async function withoutElements(body: JsonObject, count: Count): Promise<JsonObject> {
  let next = body;
  for (const list of STEPS) {
    for (const element of items(body, list)) {
      const name = String(element['name']);
      const without: JsonObject = { ...next, [list]: items(next, list).filter((e) => e['name'] !== name) };
      if (isObject(element['faultConnector']) || isRead(without, name) || GIVES.some((key) => hasValue(element[key]))) continue;
      // Only what the step is about counts, not what it hands over.
      const subject = Object.fromEntries(Object.entries(element).filter(([, v]) => typeof v === 'string'));
      if ((await count({ ...without, [list]: [...(without[list] as Json[]), subject] })).length === (await count(without)).length) continue;
      next = joined(without, name, isObject(element['connector']) ? element['connector'] : null) as JsonObject;
    }
  }
  return next;
}
