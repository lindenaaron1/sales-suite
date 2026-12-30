import type { FieldDef, ObjectDef } from '../contracts.js';
import type { ScalarType, ValueType } from './types.js';

export interface CatalogObject {
  readonly def: ObjectDef;
  readonly fields: readonly FieldDef[];
  /** By API name in lower case. */
  readonly byName: ReadonlyMap<string, FieldDef>;
  /** By relationship name in lower case: `owner`, `parent__r`. */
  readonly byRelationship: ReadonlyMap<string, FieldDef>;
}

/** Every object and field at one moment. The records engine's `Model` has this shape. */
export class Catalog {
  private readonly byPrefix = new Map<string, CatalogObject>();

  constructor(private readonly objects: ReadonlyMap<string, CatalogObject>) {
    for (const object of objects.values()) this.byPrefix.set(object.def.keyPrefix, object);
  }

  find(name: string | null | undefined): CatalogObject | null {
    return name ? this.objects.get(name.toLowerCase()) ?? null : null;
  }

  ofId(id: string): CatalogObject | null {
    return this.byPrefix.get(id.slice(0, 3)) ?? null;
  }

  field(object: string, name: string): FieldDef | null {
    return this.find(object)?.byName.get(name.toLowerCase()) ?? null;
  }

  /** The object a lookup's value points at: told by the id when it can point at several. */
  target(lookup: FieldDef, id: string): CatalogObject | null {
    const targets = lookup.referenceTo ?? [];
    return targets.length === 1 ? this.find(targets[0]) : this.ofId(id);
  }

  /** A field by a path through lookups. With several targets it is the first one that has the field. */
  path(object: string, path: readonly string[]): { readonly object: string; readonly field: FieldDef } | null {
    const at = this.find(object);
    if (!at || path.length === 0) return null;
    if (path.length === 1) {
      const field = at.byName.get(path[0]!.toLowerCase());
      return field ? { object: at.def.name, field } : null;
    }
    for (const target of at.byRelationship.get(path[0]!.toLowerCase())?.referenceTo ?? []) {
      const found = this.path(target, path.slice(1));
      if (found) return found;
    }
    return null;
  }

  /** Every object a path passes and may end at, whichever one a lookup with several targets points at. None when no field is there. */
  objectsAlong(object: string, path: readonly string[]): string[] {
    const at = this.find(object);
    if (!at || path.length === 0) return [];
    if (path.length === 1) return at.byName.has(path[0]!.toLowerCase()) ? [at.def.name] : [];
    const beyond = (at.byRelationship.get(path[0]!.toLowerCase())?.referenceTo ?? []).flatMap((target) => this.objectsAlong(target, path.slice(1)));
    return beyond.length > 0 ? [at.def.name, ...beyond] : [];
  }
}

export function fieldType(field: FieldDef): ScalarType {
  return field.type === 'formula' || field.type === 'rollup' ? field.resultType ?? 'string' : field.type;
}

export function typeOfField(field: FieldDef): ValueType {
  return { type: fieldType(field), collection: false, ...(field.scale === undefined ? {} : { scale: field.scale }) };
}

const FLOW_TYPES: Record<string, ValueType['type']> = {
  string: 'longtextarea', number: 'double', currency: 'currency', boolean: 'boolean', date: 'date', datetime: 'datetime', time: 'time',
  picklist: 'picklist', multipicklist: 'multipicklist', sobject: 'record',
};

/** A data type as flows name it (`String`, `SObject`). */
export function typeOfData(dataType: string | null | undefined, collection = false, object?: string | null, scale?: number | null): ValueType {
  const type = FLOW_TYPES[(dataType ?? 'String').toLowerCase()] ?? 'any';
  return { type, collection, ...(object ? { object } : {}), ...(scale === null || scale === undefined ? {} : { scale }) };
}
