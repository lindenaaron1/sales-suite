import type { FieldDef } from '../contracts.js';
import type { ComputedFunction, FormulaEnv } from '../formula/types.js';
import { Catalog, fieldType, typeOfData, typeOfField } from './catalog.js';
import {
  ELEMENT_KINDS, RESOURCE_KINDS, type ElementKind, type FlowDecision, type FlowElement, type FlowRecordLookup, type FlowResource,
  type FlowRule, type FlowScreen, type FlowScreenField, type ResourceKind,
} from './metadata.js';
import { namesInFormulas, referencesOf, type ReferenceSite } from './references.js';
import { connectorsOf } from './reach.js';
import { partOf, partType } from './screen-parts.js';
import type { FlowSource, InvocableAction, ValueType } from './types.js';

export interface ProgramDeps {
  readonly catalog: Catalog;
  readonly computed?: Readonly<Record<string, ComputedFunction>>;
  readonly labels?: Readonly<Record<string, string>>;
  readonly actions: ReadonlyMap<string, InvocableAction>;
}

export interface Resolved {
  readonly type: ValueType;
  /** The record field behind it, when there is one. */
  readonly field?: FieldDef;
}

/** What a Get Records element has to fetch. */
export interface GetNeeds {
  readonly fields: readonly string[];
  /** Nothing reads the records themselves, only how many there are. */
  readonly countOnly: boolean;
}

export const actionKey = (type: string, name: string): string => `${type}:${name}`.toLowerCase();

/** One version of an automation, ready to run: its parts by name, and the type of everything it can refer to. */
export class Program {
  readonly name: string;
  readonly elements = new Map<string, FlowElement>();
  readonly resources = new Map<string, FlowResource>();
  readonly outcomes = new Map<string, { readonly decision: FlowDecision; readonly rule: FlowRule }>();
  readonly screenFields = new Map<string, { readonly screen: FlowScreen; readonly field: FlowScreenField }>();
  readonly references: readonly ReferenceSite[];
  readonly env: FormulaEnv;
  private readonly types = new Map<string, Resolved | null>();
  private readonly needs = new Map<string, GetNeeds>();
  private readonly within = new Map<string, readonly string[]>();
  private formulaNames: readonly string[] | undefined;

  constructor(readonly source: FlowSource, readonly deps: ProgramDeps) {
    this.name = source.name;
    const { body } = source;
    for (const kind of Object.keys(ELEMENT_KINDS) as ElementKind[]) {
      for (const node of body[kind] ?? []) this.elements.set(node.name, { kind, node } as FlowElement);
    }
    for (const kind of Object.keys(RESOURCE_KINDS) as ResourceKind[]) {
      for (const node of body[kind] ?? []) this.resources.set(node.name, { kind, node } as FlowResource);
    }
    for (const decision of body.decisions ?? []) for (const rule of decision.rules ?? []) this.outcomes.set(rule.name, { decision, rule });
    for (const screen of body.screens ?? []) for (const field of allFields(screen.fields)) this.screenFields.set(field.name, { screen, field });
    this.references = referencesOf(body);
    this.env = {
      object: body.start?.object ?? '', blankAsZero: false, kind: 'flow', picklistAsText: true,
      ...(deps.computed ? { computed: deps.computed } : {}), ...(deps.labels ? { labels: deps.labels } : {}),
      field: (path) => this.formulaField(path),
    };
  }

  get start(): string | null {
    return this.source.body.start?.connector?.targetReference ?? this.source.body.startElementReference ?? null;
  }

  /** The loops that only an item of this loop leads to. */
  loopsWithin(name: string): readonly string[] {
    let known = this.within.get(name);
    if (!known) {
      const starts = [this.start, ...(this.source.body.start?.scheduledPaths ?? []).map((p) => p.connector?.targetReference)];
      const without = (from: readonly (string | null | undefined)[]): Set<string> => {
        const reached = new Set<string>();
        const open = [...from];
        while (open.length > 0) {
          const at = open.pop();
          const element = at && at !== name ? this.elements.get(at) : undefined;
          if (!element || reached.has(at!)) continue;
          reached.add(at!);
          open.push(...connectorsOf(element).map(([, connector]) => connector?.targetReference));
        }
        return reached;
      };
      const loop = this.elements.get(name);
      const outside = without(starts);
      known = loop?.kind === 'loops' ? [...without([loop.node.nextValueConnector?.targetReference])].filter((n) => this.elements.get(n)!.kind === 'loops' && !outside.has(n)) : [];
      this.within.set(name, known);
    }
    return known;
  }

  /** What a reference stands for, or null when there is no such thing. */
  resolve(path: string): Resolved | null {
    let known = this.types.get(path);
    if (known === undefined) {
      // An element whose collection is itself would ask for its own type without end.
      this.types.set(path, null);
      known = this.work(path);
      this.types.set(path, known);
    }
    return known;
  }

  typeOf(path: string): ValueType {
    return this.resolve(path)?.type ?? { type: 'any', collection: false };
  }

  private work(path: string): Resolved | null {
    const [first, ...rest] = path.split('.') as [string, ...string[]];
    if (first.startsWith('$')) return this.globalType(first, rest);
    const base = this.named(first);
    if (!base || rest.length === 0) return base;
    if (base.type.type === 'record' && base.type.object && !base.type.collection) return this.fieldAt(base.type.object, rest);
    return this.outputType(first, rest);
  }

  private fieldAt(object: string, path: readonly string[]): Resolved | null {
    const found = this.deps.catalog.path(object, path);
    return found ? { type: typeOfField(found.field), field: found.field } : null;
  }

  private globalType(name: string, rest: readonly string[]): Resolved | null {
    const text: Resolved = { type: { type: 'string', collection: false } };
    switch (name.toLowerCase()) {
      case '$record': case '$record__prior': {
        const object = this.source.body.start?.object;
        if (!object) return null;
        return rest.length === 0 ? { type: { type: 'record', collection: false, object } } : this.fieldAt(object, rest);
      }
      case '$user': return this.fieldAt('User', rest) ?? (rest[0]?.toLowerCase() === 'id' ? text : null);
      case '$flow':
        if (/^currentdatetime$/i.test(rest[0] ?? '')) return { type: { type: 'datetime', collection: false } };
        if (/^currentdate$/i.test(rest[0] ?? '')) return { type: { type: 'date', collection: false } };
        return /^(faultmessage|interviewguid|interviewstarttime|currentstage|currentrecord|activestages)$/i.test(rest[0] ?? '')
          ? { type: { type: 'string', collection: /^activestages$/i.test(rest[0]!) } } : null;
      case '$label': return this.deps.labels && !(rest[0]! in this.deps.labels) ? null : text;
      case '$globalconstant': return /^(true|false)$/i.test(rest[0] ?? '') ? { type: { type: 'boolean', collection: false } } : text;
      case '$permission': return { type: { type: 'boolean', collection: false } };
      case '$organization': case '$profile': case '$userrole': case '$api': case '$system': case '$setup': case '$client': return text;
      default: return null;
    }
  }

  private named(name: string): Resolved | null {
    const resource = this.resources.get(name);
    if (resource) return this.resourceType(resource);
    const screenField = this.screenFields.get(name);
    if (screenField) return screenFieldType(screenField.field, this);
    if (this.outcomes.has(name)) return { type: { type: 'boolean', collection: false } };
    const element = this.elements.get(name);
    return element ? this.elementType(element) : this.currentItem(name);
  }

  /** The item a Collection Filter looks at, `currentItem_<filter>`. Automations use it without a variable of that name. */
  private currentItem(name: string): Resolved | null {
    const filter = name.startsWith('currentItem_') ? this.elements.get(name.slice('currentItem_'.length)) : undefined;
    if (filter?.kind !== 'collectionProcessors' || filter.node.assignNextValueToReference) return null;
    const items = this.resolve(filter.node.collectionReference);
    return items ? { type: { ...items.type, collection: false } } : null;
  }

  private resourceType(resource: FlowResource): Resolved | null {
    switch (resource.kind) {
      case 'variables': return { type: typeOfData(resource.node.dataType, resource.node.isCollection === true, resource.node.objectType, resource.node.scale) };
      case 'formulas': return { type: typeOfData(resource.node.dataType, false, null, resource.node.scale) };
      case 'constants': case 'choices': case 'dynamicChoiceSets': return { type: typeOfData(resource.node.dataType) };
      default: return { type: { type: 'longtextarea', collection: false } };
    }
  }

  private elementType(element: FlowElement): Resolved | null {
    switch (element.kind) {
      case 'recordLookups': return { type: { type: 'record', object: element.node.object, collection: element.node.getFirstRecordOnly === false } };
      case 'recordCreates': return { type: { type: 'string', collection: false } };
      case 'loops': {
        const items = this.resolve(element.node.collectionReference);
        return items ? { type: { ...items.type, collection: false } } : null;
      }
      case 'collectionProcessors': return this.resolve(element.node.collectionReference);
      case 'transforms': return { type: typeOfData(element.node.dataType, element.node.isCollection === true, element.node.objectType) };
      default: return { type: { type: 'any', collection: false } };
    }
  }

  /** An output of an action, a subflow or a screen component: `Send.Sent`. */
  private outputType(name: string, rest: readonly string[]): Resolved | null {
    const element = this.elements.get(name);
    if (element?.kind === 'actionCalls') {
      const action = this.deps.actions.get(actionKey(element.node.actionType, element.node.actionName));
      const output = action?.outputs.find((o) => o.name === rest[0]);
      return output ? { type: { type: output.type, collection: output.collection === true } } : action ? null : { type: { type: 'any', collection: false } };
    }
    const component = this.screenFields.get(name)?.field;
    const part = component && partOf(component);
    if (part) {
      const type = partType(part, component, rest[0]!, { catalog: this.deps.catalog, typeOf: (path) => this.resolve(path)?.type ?? null });
      if (rest.length === 1) return type && { type };
      return type?.type === 'record' && type.object && !type.collection ? this.fieldAt(type.object, rest.slice(1)) : null;
    }
    if (element?.kind === 'subflows' || component?.extensionName) return { type: { type: 'any', collection: false } };
    return null;
  }

  /** The type of a reference as the formula engine wants it. Flow formulas are fields that hold a formula. */
  private formulaField(path: string): FieldDef | null {
    if (/^\$(flow|label|system|organization|profile|userrole|api|permission)\b/i.test(path)) return null;
    const known = this.resolve(path);
    if (!known || known.type.collection || known.type.type === 'record') return null;
    if (known.field) {
      const live = /^\$(record|record__prior|user)\./i.test(path);
      // What a Get Records element found is a plain value; only the triggering record's formulas are worked out here.
      return live || known.field.type !== 'formula' ? known.field : { ...plain(known.field), type: fieldType(known.field) };
    }
    const type = known.type.type === 'any' ? 'string' : known.type.type;
    const base: FieldDef = {
      object: '', name: path, label: path, type, custom: true, createable: false, updateable: false,
      ...(known.type.scale === undefined ? {} : { scale: known.type.scale }),
    };
    const resource = this.resources.get(path);
    return resource?.kind === 'formulas' ? { ...base, type: 'formula', resultType: type as Exclude<FieldDef['type'], 'formula' | 'rollup'>, formula: resource.node.expression } : base;
  }

  /** The fields a Get Records element must fetch, from what the automation reads of its result. */
  needsOf(get: FlowRecordLookup): GetNeeds {
    let known = this.needs.get(get.name);
    if (!known) {
      known = this.workNeeds(get);
      this.needs.set(get.name, known);
    }
    return known;
  }

  private workNeeds(get: FlowRecordLookup): GetNeeds {
    const object = this.deps.catalog.find(get.object);
    const listed = [...(get.queriedFields ?? []), ...(get.outputAssignments ?? []).map((o) => o.field!)];
    if (listed.length > 0) return { fields: unique(['Id', ...listed]), countOnly: false };
    const read = this.readOf(get.outputReference ?? get.name, get.name);
    if (read === 'all') return { fields: unique(['Id', ...(object?.fields ?? []).filter((f) => f.type !== 'address' && f.type !== 'location').map((f) => f.name)]), countOnly: false };
    return { fields: unique(['Id', ...read]), countOnly: read.length === 0 && get.getFirstRecordOnly === false };
  }

  private readOf(name: string, owner: string): string[] | 'all' {
    const named = (this.formulaNames ??= unique(namesInFormulas(this.source.body)));
    // Words inside a formula's quotes that are no field are left out.
    const fields = named.flatMap((path) => (path.startsWith(`${name}.`) && this.resolve(path)?.field ? [path.slice(name.length + 1)] : []));
    for (const site of this.references) {
      if (site.path.startsWith(`${name}.`)) {
        const path = site.path.slice(name.length + 1);
        if (site.use !== 'target') fields.push(path);
      } else if (site.path === name) {
        if (site.use === 'empty' || site.use === 'count' || (site.use === 'target' && site.owner === owner)) continue;
        const loop = site.use === 'loop' ? this.elements.get(site.owner) : undefined;
        if (loop?.kind !== 'loops' || loop.node.assignNextValueToReference) return 'all';
        const inside = this.readOf(loop.node.name, loop.node.name);
        if (inside === 'all') return 'all';
        // A loop that reads no field still goes round once for each record.
        fields.push('Id', ...inside);
      }
    }
    return fields;
  }
}

function plain(field: FieldDef): Omit<FieldDef, 'formula' | 'computedBy' | 'resultType'> {
  const { formula: _formula, computedBy: _computedBy, resultType: _resultType, ...rest } = field;
  return rest;
}

const unique = (names: readonly string[]): string[] => [...new Map(names.map((n) => [n.toLowerCase(), n])).values()];

export function allFields(fields: readonly FlowScreenField[] | undefined): FlowScreenField[] {
  return (fields ?? []).flatMap((f) => [f, ...allFields(f.fields)]);
}

function screenFieldType(field: FlowScreenField, program: Program): Resolved | null {
  if (field.objectFieldReference) {
    const target = program.resolve(field.objectFieldReference);
    if (target) return target;
  }
  if (field.fieldType === 'MultiSelectCheckboxes' || field.fieldType === 'MultiSelectPicklist') return { type: { type: 'multipicklist', collection: false } };
  if (field.extensionName) return { type: { type: 'any', collection: false } };
  return { type: typeOfData(field.dataType, false, null, field.scale) };
}
