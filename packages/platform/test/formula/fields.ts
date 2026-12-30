import type { FieldDef, FieldType } from '../../src/contracts.js';
import type { FormulaEnv } from '../../src/formula/index.js';

export type FieldSpec = Partial<FieldDef> & { readonly type: FieldType };
/** Objects by name; a lookup steps through `relationshipName` to `referenceTo[0]`. */
export type Objects = Readonly<Record<string, Readonly<Record<string, FieldSpec>>>>;

export function formula(resultType: FieldDef['resultType'], text: string, more: Partial<FieldDef> = {}): FieldSpec {
  return { type: 'formula', resultType, formula: text, blankAsZero: false, ...more };
}

/** Finds fields by path, the way the server will: ignoring case, and one lookup at a time. */
export function environment(objects: Objects, object: string, more: Partial<FormulaEnv> = {}): FormulaEnv {
  const found = (name: string, path: string): FieldDef | null => {
    const steps = path.split('.');
    const fields = Object.entries(objects[name] ?? {});
    const first = steps[0]!.toLowerCase();
    if (steps.length === 1) {
      const entry = fields.find(([key]) => key.toLowerCase() === first);
      return entry ? {
        object: name, name: entry[0], label: entry[0], custom: entry[0].endsWith('__c'), createable: true, updateable: true,
        ...entry[1],
      } : null;
    }
    const lookup = fields.find(([, field]) => field.relationshipName?.toLowerCase() === first)?.[1];
    return lookup ? found(lookup.referenceTo![0]!, steps.slice(1).join('.')) : null;
  };
  return {
    object, blankAsZero: false,
    field: (path) =>
      path.startsWith('$User.') ? found('User', path.slice(6))
      : path.startsWith('$Record.') ? found(object, path) ?? found(object, path.slice(8))
      : path.startsWith('$') ? null
      : found(object, path),
    ...more,
  };
}
