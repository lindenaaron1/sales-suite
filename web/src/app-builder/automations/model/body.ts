import type { Json, JsonObject } from '../../engine';
import { ELEMENT_KINDS, RESOURCE_KINDS, type ElementKind, type ResourceKind } from '../flow';

// The screens change the automation's own JSON in place of a model of it, so whatever they don't know stays as it was.

export const START = '$start';

export interface Entry<K extends string = string> {
  readonly kind: K;
  readonly node: JsonObject;
}
export type Element = Entry<ElementKind>;
export type Resource = Entry<ResourceKind>;

export const ELEMENT_LISTS = Object.keys(ELEMENT_KINDS) as readonly ElementKind[];
export const RESOURCE_LISTS = Object.keys(RESOURCE_KINDS) as readonly ResourceKind[];

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
export const text = (value: Json | undefined): string => (typeof value === 'string' ? value : '');
export const objects = (value: Json | undefined): readonly JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : []);
export const nameOf = (node: JsonObject): string => text(node['name']);
export const labelOf = (node: JsonObject): string => text(node['label']) || nameOf(node);

/** Sets one key; blank (`undefined`) takes the key away. */
export function put(node: JsonObject, key: string, value: Json | undefined): JsonObject {
  if (value === undefined) {
    if (!(key in node)) return node;
    const { [key]: _gone, ...rest } = node;
    return rest;
  }
  return node[key] === value ? node : { ...node, [key]: value };
}
export const patch = (node: JsonObject, changes: Readonly<Record<string, Json | undefined>>): JsonObject =>
  Object.entries(changes).reduce((n, [key, value]) => put(n, key, value), node);

/** Changes one item of a list and leaves the others the very same objects. */
export const putAt = (list: readonly JsonObject[], index: number, item: JsonObject): JsonObject[] => list.map((old, i) => (i === index ? item : old));

export const elementsOf = (body: JsonObject): readonly Element[] => ELEMENT_LISTS.flatMap((kind) => objects(body[kind]).map((node) => ({ kind, node })));
export const resourcesOf = (body: JsonObject): readonly Resource[] => RESOURCE_LISTS.flatMap((kind) => objects(body[kind]).map((node) => ({ kind, node })));
export const findElement = (body: JsonObject, name: string): Element | undefined => elementsOf(body).find((e) => nameOf(e.node) === name);
export const findResource = (body: JsonObject, name: string): Resource | undefined => resourcesOf(body).find((r) => nameOf(r.node) === name);
export const startOf = (body: JsonObject): JsonObject => (isObject(body['start']) ? body['start'] : {});

export const addNode = (body: JsonObject, { kind, node }: Entry): JsonObject => ({ ...body, [kind]: [...objects(body[kind]), node] });
export const replaceNode = (body: JsonObject, kind: string, name: string, node: JsonObject): JsonObject => {
  const list = objects(body[kind]);
  const at = list.findIndex((n) => nameOf(n) === name);
  return at < 0 || list[at] === node ? body : { ...body, [kind]: putAt(list, at, node) };
};
export function removeNodes(body: JsonObject, names: ReadonlySet<string>): JsonObject {
  let next = body;
  for (const kind of [...ELEMENT_LISTS, ...RESOURCE_LISTS]) {
    const list = objects(next[kind]);
    const kept = list.filter((n) => !names.has(nameOf(n)));
    if (kept.length !== list.length) next = put(next, kind, kept.length ? kept : undefined);
  }
  return next;
}

/** The fields of a screen with those inside its sections and columns. */
export const screenFields = (node: JsonObject): readonly JsonObject[] => objects(node['fields']).flatMap((f) => [f, ...screenFields(f)]);

/** Every API name in use: elements, resources, outcomes, screen components, wait paths, scheduled paths. */
export function namesIn(body: JsonObject): ReadonlySet<string> {
  const names = new Set<string>();
  const add = (n: JsonObject): void => { const name = nameOf(n); if (name) names.add(name.toLowerCase()); };
  for (const { node } of [...elementsOf(body), ...resourcesOf(body)]) {
    add(node);
    for (const inner of [...objects(node['rules']), ...objects(node['waitEvents']), ...(node['fields'] ? screenFields(node) : [])]) add(inner);
  }
  objects(startOf(body)['scheduledPaths']).forEach(add);
  return names;
}

/** `Get_Lead`, then `Get_Lead_2`: a name nothing in the automation has yet. */
export function freeName(taken: ReadonlySet<string>, wanted: string): string {
  const base = wanted.replace(/_\d+$/, '') || 'Element';
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}_${n}`.toLowerCase())) return `${base}_${n}`;
}

export type FlowType = 'screen' | 'record' | 'scheduled' | 'autolaunched';
export function flowType(body: JsonObject): FlowType {
  const start = startOf(body);
  const trigger = text(start['triggerType']);
  if (trigger === 'Scheduled') return 'scheduled';
  if (trigger !== '' || text(start['object']) !== '') return 'record';
  return body['processType'] === 'Flow' ? 'screen' : 'autolaunched';
}
export const FLOW_TYPES: Readonly<Record<FlowType, string>> = {
  screen: 'Screen Automation', record: 'Record-Triggered Automation', scheduled: 'Schedule-Triggered Automation', autolaunched: 'Automation Without a Trigger',
};
export const beforeSave = (body: JsonObject): boolean => startOf(body)['triggerType'] === 'RecordBeforeSave';
