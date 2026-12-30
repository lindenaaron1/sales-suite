import type { JsonObject } from '../../engine';
import { addNode, elementsOf, findElement, freeName, isObject, nameOf, namesIn, objects, put, removeNodes, screenFields, START, type Element } from './body';
import { Graph, settled } from './graph';
import { mergeOf } from './plan';
import { renameReferences } from './rename';
import { setTarget, slotOf, slotsAt, slotsOf, withTarget, type Place, type SlotRef } from './slots';

export type { Place } from './slots';

/** What comes next at a place. The empty body of a loop goes back to the loop. */
function nextAt(body: JsonObject, [first]: Place): Aim {
  const slot = first ? slotOf(body, first) : null;
  if (slot?.target) return { target: slot.target, goTo: slot.goTo ?? false };
  return { target: slot?.role === 'each' ? first!.owner : null, goTo: false };
}
interface Aim { readonly target: string | null; readonly goTo: boolean }

/** Puts an element at a place. What followed there now follows the element, by each of its ways. */
export function insertElement(given: JsonObject, place: Place, { kind, node }: Element): JsonObject {
  const body = settled(given);
  const after = nextAt(body, place);
  let placed = node;
  for (const slot of slotsOf(kind, node)) if (slot.role !== 'fault' && slot.role !== 'each' && slot.target === null) placed = withTarget(placed, slot.id, after.target, after.goTo);
  return settled(place.reduce((b, ref) => setTarget(b, ref, nameOf(node)), addNode(body, { kind, node: placed })));
}

/** Where a new element goes that was not dropped anywhere: after the chosen one, or at the end of the first path. */
export function placeAfter(body: JsonObject, chosen: string | null): Place {
  const graph = new Graph(body);
  const seen = new Set<string>();
  const way = (owner: string): SlotRef & { readonly target: string | null } => {
    const slots = (graph.slots.get(owner) ?? []).filter((s) => s.role !== 'fault');
    const slot = slots.find((s) => s.role === 'after') ?? slots[0]!;
    return { owner, slot: slot.id, target: slot.target };
  };
  let at = way(chosen !== null && graph.has(chosen) ? chosen : START);
  while (chosen === null && graph.has(at.target) && !seen.has(at.target)) { seen.add(at.target); at = way(at.target); }
  return [{ owner: at.owner, slot: at.slot }];
}

/** Lets a way lead to an element that is on the canvas already, there as a "Go To" when `goTo` says so; null ends it. */
export const leadTo = (body: JsonObject, place: Place, target: string | null, goTo = false): JsonObject => place.reduce((b, ref) => setTarget(b, ref, target, goTo), body);

/** Whether a branch can stop at this place: the others must still lead to what follows, and a loop's body goes back to its loop. */
export function canEndAt(body: JsonObject, place: Place): boolean {
  const graph = new Graph(body);
  const reached = graph.reach([START], new Set(), true);
  if (place.length === 0 || !place.every((ref) => { const s = slotOf(body, ref); return s?.target && !s.goTo && reached.includes(ref.owner); })) return false;
  for (const [loop, slots] of graph.slots) {
    const each = slots.find((s) => s.role === 'each');
    if (!each) continue;
    const inside = graph.reach([each.target], new Set([loop])).filter((n) => n !== loop);
    if (place.some((ref) => inside.includes(ref.owner) || (ref.owner === loop && ref.slot === each.id))) return false;
  }
  const left = new Set(new Graph(leadTo(body, place, null)).reach([START], new Set(), true));
  return reached.every((n) => left.has(n));
}

/** Where the branches of an element go on together, also when that is an element drawn above it. What comes only after the element itself is no such place. */
const meetingOf = (body: JsonObject, name: string): string | null =>
  mergeOf(body, name) ?? new Graph(body).meeting(slotsAt(body, name).filter((s) => s.role !== 'fault').map((s) => s.target), new Set([name]), (n) => n !== name);

/** Where the path goes on when an element is taken out: `keep` is the way whose elements stay; null drops them all. */
function afterRemoval(body: JsonObject, name: string, keep: string | null): Aim {
  const ways = slotsAt(body, name).filter((s) => s.role !== 'fault');
  const one = keep !== null ? ways.find((s) => s.id === keep) : ways.find((s) => s.role === 'after') ?? (ways.length === 1 ? ways[0] : null);
  const target = one === null ? meetingOf(body, name) : one?.target ?? null;
  if (target === null || target === name) return { target: null, goTo: false };
  const there = one ? [one] : ways.filter((s) => s.target === target);
  return { target, goTo: there.length > 0 && there.every((s) => s.goTo) };
}

/**
 * The branch that is kept goes on where the others did, also when it stopped before that or went back to the element that
 * is taken out: nothing behind them is lost.
 */
function joinKept(body: JsonObject, name: string, keep: string): JsonObject {
  const graph = new Graph(body);
  const [merge, meet] = [mergeOf(body, name), meetingOf(body, name)];
  const stops = new Set([name, ...(meet === null ? [] : [meet])]);
  const first = [slotOf(body, { owner: name, slot: keep })?.target ?? null];
  // An element above would come round to the branch again without the condition that ended it.
  const back = meet !== null && !graph.reach([meet], new Set(), true).includes(name) ? meet : null;
  let next = body;
  for (const owner of graph.reach(first, stops, true).filter((n) => !stops.has(n))) {
    for (const s of graph.slots.get(owner)!) if (s.target === name) next = setTarget(next, { owner, slot: s.id }, back);
  }
  const kept = graph.reach(first, stops);
  if (merge === null || kept.includes(merge)) return next;
  for (const owner of kept.filter((n) => n !== name)) {
    for (const s of graph.slots.get(owner)!) if (s.target === null && s.role !== 'fault' && s.role !== 'each') next = setTarget(next, { owner, slot: s.id }, merge);
  }
  return next;
}

export function removeElement(given: JsonObject, name: string, keep: string | null = null): JsonObject {
  if (!findElement(given, name)) return given;
  const start = settled(given);
  const body = keep === null ? start : joinKept(start, name, keep);
  const graph = new Graph(body);
  const to = afterRemoval(body, name, keep);
  const before = new Set(graph.reach([START], new Set(), true));
  let next = body;
  for (const [owner, slots] of graph.slots) {
    if (owner === name) continue;
    for (const s of slots) {
      if (s.target !== name) continue;
      const ref = { owner, slot: s.id };
      // A body that held only this element is empty again; anything else goes on to what came after.
      const target = to.target === owner && s.role === 'each' ? null : to.target;
      next = setTarget(next, ref, target, target !== null && (to.goTo || (slotOf(body, ref)?.goTo ?? false)));
    }
  }
  next = removeNodes(next, new Set([name]));
  const after = new Set(new Graph(next).reach([START], new Set(), true));
  return settled(removeNodes(next, new Set([...before].filter((n) => n !== START && !after.has(n)))));
}

/**
 * The branches of an element, with how many elements of each go when it is deleted with all its paths, those on fault
 * paths too: deleting it asks what to do with them.
 */
export function branchesWithElements(body: JsonObject, name: string): readonly { readonly slot: string; readonly label: string; readonly count: number }[] {
  const graph = new Graph(body);
  const ways = (graph.slots.get(name) ?? []).filter((s) => s.role === 'branch' || s.role === 'default');
  if (ways.length === 0) return [];
  const left = new Set(elementsOf(removeElement(body, name)).map((e) => nameOf(e.node)));
  return ways.map((s) => ({ slot: s.id, label: s.label ?? '', count: graph.reach([s.target], new Set([name]), true).filter((n) => n !== name && !left.has(n)).length }));
}

/** Copied elements, in the order of the canvas, still with their ways. */
export type Clip = readonly Element[];
export const copyElements = (body: JsonObject, names: readonly string[]): Clip => {
  const order = new Graph(body).reach([START], new Set(), true);
  const rank = (e: Element): number => { const at = order.indexOf(nameOf(e.node)); return at < 0 ? order.length : at; };
  return elementsOf(body).filter((e) => names.includes(nameOf(e.node))).sort((a, b) => rank(a) - rank(b));
};

const innerOwners = (node: JsonObject): readonly JsonObject[] => [...objects(node['rules']), ...objects(node['waitEvents']), ...(node['fields'] ? screenFields(node) : [])];

/** The same elements with names nothing has yet; what they say about each other follows. */
function freshClip(body: JsonObject, clip: Clip): Clip {
  const taken = new Set(namesIn(body));
  const names = new Map<string, string>();
  for (const { node } of clip) {
    for (const old of [nameOf(node), ...innerOwners(node).map(nameOf)].filter(Boolean)) {
      const fresh = freeName(taken, `Copy_1_of_${old.replace(/^Copy_\d+_of_/, '')}`.slice(0, 76));
      taken.add(fresh.toLowerCase());
      names.set(old, fresh);
      names.set(`currentItem_${old}`, `currentItem_${fresh}`);
    }
  }
  const own = (value: JsonObject): JsonObject => {
    let next = put(value, 'name', names.get(nameOf(value)) ?? value['name']);
    for (const key of ['rules', 'waitEvents', 'fields']) if (Array.isArray(next[key])) next = put(next, key, objects(next[key]).map(own));
    return next;
  };
  return clip.map(({ kind, node }) => ({ kind, node: own(renameReferences(node, names)) }));
}

/** Puts copies at a place, in a row; branches between copied elements stay as they were. Returns the new names too. */
export function pasteElements(body: JsonObject, place: Place, clip: Clip): { readonly body: JsonObject; readonly names: readonly string[] } {
  const fresh = freshClip(body, clip);
  const names = new Set(fresh.map((e) => nameOf(e.node)));
  if (fresh.length === 0) return { body, names: [] };
  // Only ways between the copies are kept; the open ends then lead to whatever follows the place.
  const cut = fresh.map(({ kind, node }): Element => {
    let next = node;
    for (const s of slotsOf(kind, node)) if (s.target !== null && !names.has(s.target)) next = withTarget(next, s.id, null);
    return { kind, node: next };
  });
  const after = nextAt(body, place);
  const inner = cut.reduce((b, e) => addNode(b, e), {} as JsonObject);
  const reached = new Set(new Graph(inner).reach([nameOf(cut[0]!.node)], new Set(), true));
  const heads = [cut[0]!, ...cut.slice(1).filter((e) => !reached.has(nameOf(e.node)))];
  let joined = inner;
  heads.forEach((head, i) => {
    const follow: Aim = heads[i + 1] ? { target: nameOf(heads[i + 1]!.node), goTo: false } : after;
    const group = new Graph(joined).reach([nameOf(head.node)], new Set(), false);
    for (const name of group) {
      const { kind, node } = findElement(joined, name)!;
      for (const s of slotsOf(kind, node)) {
        if (s.target === null && s.role !== 'fault' && s.role !== 'each') joined = setTarget(joined, { owner: name, slot: s.id }, follow.target, follow.goTo);
      }
    }
  });
  const added = elementsOf(joined).reduce((b, e) => addNode(b, e), body);
  return { body: place.reduce((b, ref) => setTarget(b, ref, nameOf(cut[0]!.node)), added), names: [...names] };
}

/** Takes a fault path away with the elements only it leads to. */
export function removeFaultPath(body: JsonObject, name: string): JsonObject {
  const element = findElement(body, name);
  if (!element || !isObject(element.node['faultConnector'])) return body;
  const before = new Set(new Graph(body).reach([START], new Set(), true));
  const next = setTarget(body, { owner: name, slot: 'faultConnector' }, null);
  const after = new Set(new Graph(next).reach([START], new Set(), true));
  return removeNodes(next, new Set([...before].filter((n) => !after.has(n))));
}
