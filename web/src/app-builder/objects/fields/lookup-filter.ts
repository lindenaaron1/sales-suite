import type { FieldDef, FilterItem, Json, JsonObject } from '../../engine';
import { comparedKind, LOOKUP_FILTER_MESSAGE } from '../../engine';
import { filterLogicProblem, startRow, typeOf, type FilterRow } from '../filters/rows';

/** One criterion: a field of the looked-up object against a value, or against a field of this record or of the user. */
export interface Criterion extends FilterRow {
  /** `$Source.AccountId` or `$User.Id`; null when it is compared with `value`, and "" while no field is chosen yet. */
  readonly valueField: string | null;
}
/** The filter of a lookup as the wizard and the Edit page change it. */
export interface LookupFilterDraft {
  readonly rows: readonly Criterion[];
  readonly logic: string | null;
  readonly optional: boolean;
  /** Empty: the usual words. */
  readonly errorMessage: string;
  readonly infoMessage: string;
  readonly active: boolean;
}

export const newCriterion = (): Criterion => ({ ...startRow(), valueField: null });
export const newLookupFilter = (): LookupFilterDraft => ({ rows: [newCriterion()], logic: null, optional: false, errorMessage: LOOKUP_FILTER_MESSAGE, infoMessage: '', active: true });

const MOST = 10;
const LONGEST = 255;

const text = (v: Json | undefined): string => (typeof v === 'string' ? v : '');
const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const flag = (v: Json | undefined): boolean => v === true || v === 'true';

/** The design keeps a field as `Contact.AccountId`; the pages use its name alone. */
export function lookupFilterOf(body: JsonObject, target: string): LookupFilterDraft | null {
  const raw = body['lookupFilter'];
  if (!isObject(raw)) return null;
  const items = Array.isArray(raw['filterItems']) ? raw['filterItems'].filter(isObject) : [];
  const own = `${target}.`;
  return {
    rows: items.map((i) => ({ field: text(i['field']).startsWith(own) ? text(i['field']).slice(own.length) : text(i['field']), operation: (text(i['operation']) || 'equals') as FilterItem['operator'], value: text(i['value']), valueField: text(i['valueField']) || null })),
    logic: text(raw['booleanFilter']) || null, optional: flag(raw['isOptional']), errorMessage: text(raw['errorMessage']) || LOOKUP_FILTER_MESSAGE, infoMessage: text(raw['infoMessage']), active: flag(raw['active']),
  };
}

/** `$Source.Type`, `$User.Id` or `$Profile.Name` at the left of a criterion. Such a filter is kept as it is, and filters nothing. */
export const startsElsewhere = ({ field }: Pick<Criterion, 'field'>): boolean => field.startsWith('$');

const OWN_KEYS = ['active', 'isOptional', 'booleanFilter', 'errorMessage', 'infoMessage', 'filterItems'];

/** `before`: the body the field has now. A filter nobody changed is written back exactly as it stands there, and what the page has no box for (its description) always stays. */
export function lookupFilterBody(filter: LookupFilterDraft, target: string, before: JsonObject = {}): JsonObject {
  const stored = isObject(before['lookupFilter']) ? before['lookupFilter'] : {};
  if (JSON.stringify(filter) === JSON.stringify(lookupFilterOf(before, target))) return stored;
  const [errorMessage, infoMessage] = [filter.errorMessage.trim(), filter.infoMessage.trim()];
  return {
    ...Object.fromEntries(Object.entries(stored).filter(([key]) => !OWN_KEYS.includes(key))),
    active: filter.active, isOptional: filter.optional, ...(filter.logic && { booleanFilter: filter.logic }),
    ...(!filter.optional && errorMessage && errorMessage !== LOOKUP_FILTER_MESSAGE && { errorMessage }), ...(infoMessage && { infoMessage }),
    filterItems: filter.rows.map(({ field, operation, value, valueField }) => ({ field: startsElsewhere({ field }) ? field : `${target}.${field}`, operation, ...(valueField === null ? { value } : { valueField }) })),
  };
}

/** What the filter still lacks. One that is switched off may be half finished. */
export function lookupFilterProblem(filter: LookupFilterDraft | null): string | null {
  if (!filter) return null;
  if (filter.errorMessage.length > LONGEST || filter.infoMessage.length > LONGEST) return `Each message can have ${LONGEST} characters at most.`;
  if (!filter.active) return null;
  if (filter.rows.length === 0) return 'Enter at least one criterion, or clear the filter.';
  if (filter.rows.length > MOST) return `A lookup filter can have ${MOST} criteria at most.`;
  if (filter.rows.some((r) => !r.field)) return 'Every criterion needs a field.';
  if (filter.rows.some((r) => r.valueField === '')) return 'Choose the field to compare with, or compare with a value.';
  return filterLogicProblem(filter.logic, filter.rows.length);
}

interface Comparable { readonly value: string; readonly label: string }
/** The fields that a criterion on `left` can be compared with: of this object, and of the person who is signed in. */
export function comparedWith(left: FieldDef | undefined, object: { readonly label: string; readonly fields: readonly FieldDef[] }, user: readonly FieldDef[]): readonly Comparable[] {
  if (!left) return [];
  const kind = comparedKind(typeOf(left));
  const fits = (f: FieldDef): boolean => comparedKind(typeOf(f)) === kind && !['encryptedstring', 'location', 'address'].includes(typeOf(f));
  const byLabel = (a: Comparable, b: Comparable): number => a.label.localeCompare(b.label);
  return [
    ...object.fields.filter(fits).map((f) => ({ value: `$Source.${f.name}`, label: `${object.label}: ${f.label}` })).sort(byLabel),
    ...user.filter(fits).map((f) => ({ value: `$User.${f.name}`, label: `Current User: ${f.name === 'Id' ? 'ID' : f.label}` })).sort(byLabel),
  ];
}

/** `$Source.AccountId` as "Order: Account Name". */
export function comparedWords(valueField: string, object: { readonly label: string; readonly fields: readonly FieldDef[] } | null, user: readonly FieldDef[]): string {
  const [who = '', ...path] = valueField.split('.');
  const name = path.join('.');
  const isUser = who === '$User';
  const field = (isUser ? user : object?.fields ?? []).find((f) => f.name === name);
  return `${isUser ? 'Current User' : object?.label ?? ''}: ${isUser && name === 'Id' ? 'ID' : field?.label ?? name}`;
}
