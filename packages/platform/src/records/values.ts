import type { RecordValues } from '../contracts.js';
import type { FieldModel, ObjectModel } from './model.js';

/** The text of a compound field from its parts, the same as the SQL in `query/select.ts` gives. */
export function compoundText(field: FieldModel, values: RecordValues): string | null {
  const parts = field.parts ?? [];
  const text = (name: string): string | null => {
    const value = values[name];
    return value === null || value === undefined || value === '' ? null : String(value);
  };
  const join = (separator: string, ...of: (string | null)[]): string | null => of.filter((v) => v !== null).join(separator) || null;
  if (field.type === 'location') return parts.every((p) => text(p) !== null) && parts.length > 0 ? parts.map(text).join(', ') : null;
  if (field.type === 'name') return join(' ', ...parts.map(text));
  const at = (name: string): string | null => { const found = parts.find((p) => p.endsWith(name)); return found ? text(found) : null; };
  return join('\n', at('Street'), join(' ', join(', ', at('City'), at('State')), at('PostalCode')), at('Country'));
}

export function fillCompounds(object: ObjectModel, values: RecordValues): void {
  for (const field of object.fields) {
    if (field.type === 'name' || field.type === 'address' || field.type === 'location') values[field.name] = compoundText(field, values);
  }
}
