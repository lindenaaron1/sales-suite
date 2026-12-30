import type { FieldDef, FieldType, JsonObject, ObjectDef } from '../contracts.js';

/** A field with what the database and the save need to know beyond the shared `FieldDef`. */
export interface FieldModel extends FieldDef {
  /** Null for what is worked out: formulas, roll-ups, compound names, addresses and locations. */
  readonly column: string | null;
  /** The compound field this one is a part of: `Name` for `FirstName`, `Address` for `City`. */
  readonly compoundField?: string;
  /** For a compound field: its parts, in the order they are written. */
  readonly parts?: readonly string[];
  /** The system keeps it: set by every save, never by a person. */
  readonly system?: boolean;
  readonly caseSensitive?: boolean;
  /** What happens to this record when the record its lookup points at is deleted. */
  readonly deleteConstraint?: 'SetNull' | 'Restrict' | 'Cascade';
  /** Made as the detail of a master: the record belongs to the one this lookup names. */
  readonly masterDetail?: boolean;
  readonly mask?: { readonly type: string; readonly character: string };
  readonly startingNumber?: number;
  readonly indexed?: boolean;
  /** The design behind it; null for the system fields every object has. */
  readonly designId: string | null;
  /** The status values that mean closed, won and so on, with their probability (Opportunity stages, Task statuses). */
  readonly valueSettings?: Readonly<Record<string, JsonObject>>;
}

export interface ValidationRule {
  readonly name: string;
  readonly formula: string;
  readonly message: string;
  /** Null for the top of the page. */
  readonly errorField: string | null;
  /** One of the fixed rules, which the App Builder cannot change. */
  readonly locked: boolean;
}

export interface ChildLookup {
  readonly object: string;
  readonly field: FieldModel;
}

export interface ObjectModel {
  readonly def: ObjectDef;
  readonly table: string;
  readonly fields: readonly FieldModel[];
  /** By API name in lower case. */
  readonly byName: ReadonlyMap<string, FieldModel>;
  /** By relationship name in lower case: `owner`, `parent__r`. */
  readonly byRelationship: ReadonlyMap<string, FieldModel>;
  readonly rules: readonly ValidationRule[];
  /** The fields the search page looks in, by API name in lower case. Null for every text. */
  readonly searchFields: ReadonlySet<string> | null;
  /** The lookups of other objects that may point here. */
  readonly children: readonly ChildLookup[];
}

export interface Model {
  readonly objects: ReadonlyMap<string, ObjectModel>;
  object(name: string): ObjectModel;
  find(name: string): ObjectModel | null;
}

export class UnknownNameError extends Error {
  constructor(readonly code: 'INVALID_TYPE' | 'INVALID_FIELD', message: string) {
    super(message);
    this.name = 'UnknownNameError';
  }
}

/** The type whose rules a field's values follow: a formula's result type, any other field's own. */
export function valueType(field: FieldDef): Exclude<FieldType, 'formula' | 'rollup'> {
  return field.type === 'formula' || field.type === 'rollup' ? field.resultType ?? 'string' : field.type;
}

export function isNumber(field: FieldDef): boolean {
  return ['currency', 'double', 'int', 'percent'].includes(valueType(field));
}

/** Followed by a lookup: the path `Owner.Name` starts at this field. */
export function relationshipOf(field: FieldDef): string | null {
  if (field.type !== 'reference') return null;
  return field.relationshipName ?? (field.name.endsWith('__c') ? field.name.replace(/c$/, 'r') : field.name.replace(/Id$/, ''));
}

export interface ResolvedPath {
  readonly object: ObjectModel;
  readonly field: FieldModel;
}

/** Every object a lookup may point at that exists here. */
export function targetsOf(model: Model, field: FieldDef): ObjectModel[] {
  return (field.referenceTo ?? []).map((name) => model.find(name)).filter((o): o is ObjectModel => o !== null);
}

/** The lookups a path goes through before the field it ends at, in their order. None for a field of the object itself. */
export function lookupsOnPath(model: Model, object: ObjectModel, path: string): FieldModel[] {
  const dot = path.indexOf('.');
  const lookup = dot < 0 ? undefined : object.byRelationship.get(path.slice(0, dot).toLowerCase());
  if (!lookup) return [];
  const rest = path.slice(dot + 1);
  const target = targetsOf(model, lookup).find((one) => resolvePath(model, one, rest));
  return target ? [lookup, ...lookupsOnPath(model, target, rest)] : [];
}

/** Where a path ends, or null. Through a lookup with several targets it is the first target that has the field. */
export function resolvePath(model: Model, object: ObjectModel, path: string): ResolvedPath | null {
  const dot = path.indexOf('.');
  if (dot < 0) {
    const field = object.byName.get(path.toLowerCase()) ?? object.byRelationship.get(path.toLowerCase());
    return field ? { object, field } : null;
  }
  const lookup = object.byRelationship.get(path.slice(0, dot).toLowerCase());
  if (!lookup) return null;
  for (const target of targetsOf(model, lookup)) {
    const end = resolvePath(model, target, path.slice(dot + 1));
    if (end) return end;
  }
  return null;
}
