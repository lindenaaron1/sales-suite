import type { FieldDef, FieldType } from '../contracts.js';
import type { FormulaEnv, ResultType, StaticType } from './types.js';

const TYPES: Partial<Record<FieldType, StaticType>> = {
  id: 'text', autonumber: 'text', reference: 'text', email: 'text', phone: 'text', string: 'text', textarea: 'text',
  url: 'text', name: 'text', boolean: 'boolean', currency: 'number', double: 'number', int: 'number', percent: 'number',
  date: 'date', datetime: 'datetime', time: 'time', picklist: 'picklist', multipicklist: 'multipicklist',
  location: 'location',
};

/** Refused in formula fields, allowed in validation rules, flows and buttons. */
const LONG_TYPES: Partial<Record<FieldType, string>> = {
  longtextarea: 'Long Text Area', richtext: 'Rich Text Area', encryptedstring: 'Text (Encrypted)',
};

export function resultFieldType(def: FieldDef): ResultType {
  if (def.type !== 'formula' && def.type !== 'rollup') return def.type;
  return def.resultType ?? (def.type === 'rollup' ? 'double' : 'string');
}

export function staticType(type: ResultType, kind: FormulaEnv['kind']): StaticType | { unsupported: string } {
  const known = TYPES[type];
  if (known) return known;
  const long = LONG_TYPES[type];
  if (long && kind !== 'formulaField' && kind !== 'defaultValue') return 'text';
  return { unsupported: long ?? (type === 'address' ? 'Address' : type) };
}

/** 1900-01-01T00:00:00Z. */
export const ORIGIN_INSTANT = -2_208_988_800_000;

export type GlobalPath =
  | { readonly kind: 'now' } | { readonly kind: 'today' } | { readonly kind: 'origin' }
  | { readonly kind: 'value'; readonly type: StaticType };

const TEXT_GLOBALS = /^\$(Label|UserRole|Profile|Organization|Api|Flow|Client)\./i;

/** What a `$` path means when the caller has no field definition for it. */
export function builtInGlobal(path: string): GlobalPath | null {
  if (/^\$Flow\.CurrentDateTime$/i.test(path)) return { kind: 'now' };
  if (/^\$Flow\.CurrentDate$/i.test(path)) return { kind: 'today' };
  if (/^\$System\.OriginDateTime$/i.test(path)) return { kind: 'origin' };
  if (/^\$User\.Id$/i.test(path) || TEXT_GLOBALS.test(path)) return { kind: 'value', type: 'text' };
  if (/^\$Permission\./i.test(path)) return { kind: 'value', type: 'boolean' };
  return null;
}

/** `$Record` is the record itself; every other `$` path is the same for all records of a query. */
export function isGlobalPath(path: string): boolean {
  return path.startsWith('$') && !/^\$Record(__Prior)?(\.|$)/i.test(path);
}

/** The part of a path before the field's own name: `Room__r.` */
export function pathPrefix(path: string): string {
  return path.slice(0, path.lastIndexOf('.') + 1);
}

/** The case of a field name doesn't matter; the field's own spelling is used from here on. */
export function canonicalPath(path: string, def: FieldDef): string {
  const prefix = pathPrefix(path);
  const last = path.slice(prefix.length);
  return last !== def.name && last.toLowerCase() === def.name.toLowerCase() ? prefix + def.name : path;
}
