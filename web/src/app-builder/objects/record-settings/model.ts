import { typeOf } from '../../../sales/fields/kinds';
import type { DescribeView, FieldDef, MappedField } from '../../engine';

const KINDS: Readonly<Record<string, string>> = {
  string: 'text', textarea: 'text', longtextarea: 'text', richtext: 'text', picklist: 'text', phone: 'text', email: 'text', url: 'text', autonumber: 'text',
  double: 'number', int: 'number', currency: 'number', percent: 'number', date: 'date', datetime: 'datetime', boolean: 'boolean', multipicklist: 'multipicklist', time: 'time',
};
/** Fields of one kind can take each other's values. A lookup only takes one that points at the same object. */
export function kindOf(field: FieldDef): string | null {
  const type = typeOf(field);
  return type === 'reference' ? `reference:${(field.referenceTo ?? []).join()}` : KINDS[type] ?? null;
}
/** The fields of a new record that a value from this field of the lead fits in. */
export const targetsFor = (from: FieldDef, to: DescribeView): readonly FieldDef[] => to.fields.filter((f) => f.createable && kindOf(f) !== null && kindOf(f) === kindOf(from));

export function mappingProblem(mapping: readonly MappedField[]): string | null {
  if (mapping.some((m) => !m.field || m.mapsTo.endsWith('.'))) return 'Choose both fields in every row, or remove the row.';
  const twice = mapping.find((m, i) => mapping.findIndex((n) => n.mapsTo === m.mapsTo) !== i);
  return twice ? `Two rows fill the same field (${twice.mapsTo.replace('.', ': ')}). Keep one of them.` : null;
}

export function rulesProblem(rules: readonly { readonly fields: readonly string[] }[], columns: readonly string[]): string | null {
  if (rules.some((r) => r.fields.length === 0)) return 'Choose at least one field for every rule, or remove the rule.';
  return columns.length === 0 ? 'Choose at least one column.' : null;
}
