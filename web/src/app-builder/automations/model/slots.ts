import type { JsonObject } from '../../engine';
import { findElement, isObject, labelOf, objects, put, putAt, replaceNode, START, startOf, text } from './body';

/** One way out of an element: `connector`, `rules.0`, `scheduledPaths.1`, `faultConnector`. */
export interface Slot {
  readonly id: string;
  /** `next`: the only way on. `branch` and `default`: ways of a decision, a wait or the Start. `each` and `after`: of a loop. */
  readonly role: 'next' | 'branch' | 'default' | 'fault' | 'each' | 'after';
  readonly label: string | null;
  readonly target: string | null;
  /** A "Go To" connector: it leads to an element that is drawn on another path. */
  readonly goTo?: boolean;
}
export interface SlotRef {
  readonly owner: string;
  readonly slot: string;
}
/** A place on the canvas where something can be put: one way, or several that come together there. */
export type Place = readonly SlotRef[];

const targetIn = (holder: JsonObject, key = 'connector'): string | null => (isObject(holder[key]) ? text(holder[key]['targetReference']) || null : null);
const goesTo = (holder: JsonObject, key = 'connector'): { readonly goTo?: true } => (isObject(holder[key]) && holder[key]['isGoTo'] === true ? { goTo: true } : {});

/** The elements whose errors can take a path of their own. */
const CAN_FAIL = new Set(['recordLookups', 'recordCreates', 'recordUpdates', 'recordDeletes', 'actionCalls', 'subflows']);
export const canFail = (kind: string): boolean => CAN_FAIL.has(kind);

/** The ways out of an element, in the order the canvas draws them. A fault path is listed only when there is one. */
export function slotsOf(kind: string, node: JsonObject): readonly Slot[] {
  const list = (key: string): Slot[] => objects(node[key]).map((item, i) => ({ id: `${key}.${i}`, role: 'branch', label: labelOf(item), target: targetIn(item), ...goesTo(item) }));
  const one = (id: string, role: Slot['role'], label: string | null): Slot => ({ id, role, label, target: targetIn(node, id), ...goesTo(node, id) });
  const fault = isObject(node['faultConnector']) ? [one('faultConnector', 'fault', 'Fault')] : [];
  switch (kind) {
    case 'decisions': return [...list('rules'), one('defaultConnector', 'default', text(node['defaultConnectorLabel']) || 'Default Outcome')];
    case 'waits': return [...list('waitEvents'), ...(isObject(node['defaultConnector']) || objects(node['waitEvents']).some((e) => objects(e['conditions']).length > 0) ? [one('defaultConnector', 'default', text(node['defaultConnectorLabel']) || 'Default Path')] : []), ...fault];
    case 'loops': return [one('nextValueConnector', 'each', 'For Each'), one('noMoreValuesConnector', 'after', 'After Last')];
    default: return [one('connector', 'next', null), ...fault];
  }
}

const pathLabel = (path: JsonObject): string => text(path['label']) || (path['pathType'] === 'AsyncAfterCommit' ? 'Run Asynchronously' : text(path['name']) || 'Scheduled Path');

export function startSlots(body: JsonObject): readonly Slot[] {
  const start = startOf(body);
  const paths = objects(start['scheduledPaths']);
  const first: Slot = { id: 'connector', role: paths.length ? 'branch' : 'next', label: paths.length ? 'Run Immediately' : null, target: targetIn(start) ?? (text(body['startElementReference']) || null), ...goesTo(start) };
  return [first, ...paths.map((p, i): Slot => ({ id: `scheduledPaths.${i}`, role: 'branch', label: pathLabel(p), target: targetIn(p), ...goesTo(p) }))];
}

export function slotsAt(body: JsonObject, owner: string): readonly Slot[] {
  if (owner === START) return startSlots(body);
  const element = findElement(body, owner);
  return element ? slotsOf(element.kind, element.node) : [];
}
export const slotOf = (body: JsonObject, { owner, slot }: SlotRef): Slot | null => slotsAt(body, owner).find((s) => s.id === slot) ?? null;
export const targetOf = (body: JsonObject, ref: SlotRef): string | null => slotOf(body, ref)?.target ?? null;

function connect(holder: JsonObject, key: string, target: string | null, goTo: boolean): JsonObject {
  if (targetIn(holder, key) === target && (goesTo(holder, key).goTo ?? false) === goTo) return holder;
  return put(holder, key, target === null ? undefined : { ...(goTo && { isGoTo: true }), targetReference: target });
}
/** Points a way out somewhere else, in an element's own JSON. */
export function withTarget(node: JsonObject, slot: string, target: string | null, goTo = false): JsonObject {
  const [key, index] = slot.split('.') as [string, string | undefined];
  if (index === undefined) return connect(node, key, target, goTo);
  const list = objects(node[key]);
  const item = list[Number(index)];
  const next = item && connect(item, 'connector', target, goTo);
  return !item || next === item ? node : { ...node, [key]: putAt(list, Number(index), next!) };
}

export function setTarget(body: JsonObject, { owner, slot }: SlotRef, target: string | null, goTo = false): JsonObject {
  if (owner === START) {
    const now = slotOf(body, { owner, slot });
    if ((now?.target ?? null) === target && (now?.goTo ?? false) === goTo) return body;
    const next = { ...body, start: withTarget(startOf(body), slot, target, goTo) };
    return slot === 'connector' ? put(next, 'startElementReference', undefined) : next;
  }
  const element = findElement(body, owner);
  return element ? replaceNode(body, element.kind, owner, withTarget(element.node, slot, target, goTo)) : body;
}

