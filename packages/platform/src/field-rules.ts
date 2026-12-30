/** What one field of a form allows because of the others: dependent picklists and lookup filters. No database, so the screens use it too. */

import type { FieldDef, FieldType, FieldValue, LookupFilter } from './contracts.js';

/** The most values of a controlling picklist. */
export const MOST_CONTROLLING_VALUES = 300;

type Fields = readonly FieldDef[] | null | undefined;

/** The field that decides which values this picklist offers. Null when it depends on none, or on one that is not among `fields`. */
export function controllingOf(field: FieldDef, fields: Fields): FieldDef | null {
  if (!field.dependentValues || !field.controllingField) return null;
  const name = field.controllingField.toLowerCase();
  return fields?.find((f) => f.name.toLowerCase() === name) ?? null;
}

/** The name a controlling value has in the dependency: a checkbox is `checked` or `unchecked`. Null for a blank picklist. */
export function controllingValue(controlling: FieldDef, value: FieldValue | undefined): string | null {
  if (controlling.type === 'boolean') return value === true || value === 'true' ? 'checked' : 'unchecked';
  return value === null || value === undefined || value === '' ? null : String(value);
}

/**
 * The active values a picklist offers for one value of its controlling field. Null when every value is offered: it depends
 * on none, or `fields` leaves out the controlling field, because the person may not see it. The server then judges.
 */
export function offeredValues(field: FieldDef, fields: Fields, valueOf: (name: string) => FieldValue | undefined): ReadonlySet<string> | null {
  const controlling = controllingOf(field, fields);
  if (!controlling) return null;
  const chosen = controllingValue(controlling, valueOf(controlling.name));
  const inactive = new Set(field.picklist?.filter((p) => p.active === false).map((p) => p.value));
  return new Set(chosen === null ? [] : field.dependentValues![chosen]?.filter((v) => !inactive.has(v)));
}

const partsOf = (value: FieldValue | undefined): string[] => (value === null || value === undefined ? [] : String(value).split(';').filter((v) => v !== ''));

/** The chosen values of a picklist, one or several, that are among the offered ones. Null when none is left. */
export function keepOffered(value: FieldValue | undefined, offered: ReadonlySet<string>): string | null {
  return partsOf(value).filter((v) => offered.has(v)).join(';') || null;
}

export const isOffered = (value: FieldValue | undefined, offered: ReadonlySet<string>): boolean => partsOf(value).every((v) => offered.has(v));

const SOURCE = '$Source.';

/** The path a lookup filter compares with on the record that has the lookup: `$Source.AccountId` gives `AccountId`. */
export const sourcePath = (path: string | null | undefined): string | null => (path?.startsWith(SOURCE) ? path.slice(SOURCE.length) : null);

/** The fields of the record itself that a lookup filter needs to know. A path through a lookup needs that lookup. */
export function filterSources(filter: LookupFilter, fields: readonly FieldDef[]): string[] {
  const names = filter.items.flatMap(({ valueField }) => {
    const [first, ...rest] = (sourcePath(valueField) ?? '').split('.');
    if (!first) return [];
    const own = fields.find((f) => (rest.length > 0 ? f.relationshipName : f.name)?.toLowerCase() === first.toLowerCase());
    return own ? [own.name] : [];
  });
  return [...new Set(names)];
}

const KINDS: Partial<Record<FieldType, string>> = {
  currency: 'number', double: 'number', int: 'number', percent: 'number', date: 'date', datetime: 'date', time: 'time', boolean: 'checkbox', reference: 'id', id: 'id',
};
/** Two fields can be compared in a lookup filter when their values are of the same kind. */
export const comparedKind = (type: FieldType): string => KINDS[type] ?? 'text';

/** The words where the filter has none. */
export const LOOKUP_FILTER_MESSAGE = 'Value does not exist or does not match filter criteria.';
