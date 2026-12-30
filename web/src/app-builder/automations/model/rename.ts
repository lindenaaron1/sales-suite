import type { Json, JsonObject } from '../../engine';
import { referencesOf, type FlowBody } from '../flow';
import { elementsOf, isObject, labelOf, nameOf, resourcesOf, START } from './body';

/** Keys whose text is a name, perhaps with a field after it: `Get_Lead.Phone`. */
const NAMED = new Set([
  'elementReference', 'leftValueReference', 'assignToReference', 'collectionReference', 'inputReference', 'outputReference', 'assignRecordIdToReference',
  'assignNextValueToReference', 'transformValueReference', 'resumeDateReference', 'targetReference', 'startElementReference', 'defaultSelectedChoiceReference',
  'choiceReferences', 'objectFieldReference', 'stageReferences',
]);

function renamedText(key: string, value: string, names: ReadonlyMap<string, string>): string {
  const path = (p: string): string => {
    const dot = p.indexOf('.');
    const head = dot < 0 ? p : p.slice(0, dot);
    const to = names.get(head);
    return to === undefined ? p : `${to}${dot < 0 ? '' : p.slice(dot)}`;
  };
  if (NAMED.has(key)) return path(value);
  return value.includes('{!') ? value.replace(/\{!([^{}]*)\}/g, (_, inner: string) => `{!${inner.replace(inner.trim(), path)}}`) : value;
}

/** Writes new names wherever the old ones are referred to. What doesn't change stays the very same object. */
export function renameReferences<T extends Json>(value: T, names: ReadonlyMap<string, string>, key = ''): T {
  if (typeof value === 'string') return renamedText(key, value, names) as T;
  if (Array.isArray(value)) {
    const next = value.map((v: Json) => renameReferences(v, names, key));
    return next.every((v, i) => v === value[i]) ? value : (next as unknown as T);
  }
  if (!isObject(value)) return value;
  let next: Record<string, Json> | null = null;
  for (const [k, v] of Object.entries(value)) {
    const to = k === 'description' ? v : renameReferences(v, names, k);
    if (to !== v) (next ??= { ...value })[k] = to;
  }
  return (next ?? value) as T;
}

/** Gives an element, a resource, an outcome or a screen component another API name, and changes every place that uses it. */
export function renameEverywhere(body: JsonObject, from: string, to: string): JsonObject {
  if (from === to) return body;
  // A Collection Filter calls the item it looks at after itself.
  const names = new Map([[from, to], [`currentItem_${from}`, `currentItem_${to}`]]);
  const own = (value: Json): Json => {
    if (Array.isArray(value)) return value.map(own);
    if (!isObject(value)) return value;
    const next = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, OWNERS.has(k) ? own(v) : v]));
    return next['name'] === from ? { ...next, name: to } : next;
  };
  const renamed = renameReferences(body, names);
  const lists = new Set(['start', ...[...elementsOf(body), ...resourcesOf(body)].map((e) => e.kind as string)]);
  return Object.fromEntries(Object.entries(renamed).map(([k, v]) => [k, lists.has(k) ? own(v) : v]));
}
/** The lists inside an element whose items have API names of their own. An input's `name` is not one. */
const OWNERS = new Set(['rules', 'waitEvents', 'fields', 'scheduledPaths']);

export interface UseInFlow {
  readonly owner: string;
  readonly label: string;
}
/** The elements and resources that refer to something, each once. */
export function usesInFlow(body: JsonObject, name: string): readonly UseInFlow[] {
  const labels = new Map([...elementsOf(body), ...resourcesOf(body)].map(({ node }) => [nameOf(node), labelOf(node)]));
  const owners = new Set<string>();
  const hit = (path: string): boolean => path === name || path.startsWith(`${name}.`) || path === `currentItem_${name}` || path.startsWith(`currentItem_${name}.`);
  for (const site of referencesOf(body as unknown as FlowBody)) if (site.owner !== name && hit(site.path)) owners.add(site.owner);
  const walk = (value: Json, owner: string, key: string): void => {
    if (typeof value === 'string') { if ((key === 'choiceReferences' || key === 'defaultSelectedChoiceReference' || key === 'stageReferences') && value === name) owners.add(owner); return; }
    if (Array.isArray(value)) value.forEach((v) => walk(v, owner, key));
    else if (isObject(value)) Object.entries(value).forEach(([k, v]) => walk(v, owner, k));
  };
  for (const { node } of [...elementsOf(body), ...resourcesOf(body)]) walk(node, nameOf(node), '');
  owners.delete(name);
  return [...owners].map((owner) => ({ owner: labels.has(owner) ? owner : START, label: labels.get(owner) ?? (owner === 'start' ? 'Start' : 'Automation properties') }));
}
