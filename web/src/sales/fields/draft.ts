import { useCallback, useMemo, useState } from 'react';
import type { FieldDef, FieldError, FieldValue, RecordValues } from '../../../../packages/platform/src/contracts.js';
import { CrmError, messageOf } from '../api/client';

/** Fields that are shown as one but kept in several. */
export const NAME_PARTS = ['Salutation', 'FirstName', 'LastName'] as const;
const ADDRESS_PARTS = ['Street', 'City', 'State', 'PostalCode', 'Country'] as const;

/** `Address` -> `Street`, `City`...; `MailingAddress` -> `MailingStreet`...; `Office__c`, a place -> its latitude and longitude; any other field is itself. */
export function partsOfField(field: Pick<FieldDef, 'name' | 'type'>): readonly string[] {
  if (field.type === 'name') return NAME_PARTS;
  if (field.type === 'address') {
    const before = field.name.replace(/Address$/, '');
    return ADDRESS_PARTS.map((p) => `${before}${p}`);
  }
  if (field.type === 'location') return ['Latitude', 'Longitude'].map((p) => `${field.name.replace(/__c$/, '')}__${p}__s`);
  return [field.name];
}

export interface DraftErrors {
  readonly fields: Readonly<Record<string, string>>;
  /** Messages for the top of the form. */
  readonly page: readonly string[];
  /** The refusal is only a warning about a duplicate: saving again keeps the record anyway. */
  readonly duplicate: boolean;
}
export const NO_ERRORS: DraftErrors = { fields: {}, page: [], duplicate: false };

const CONFLICT = 'This record was changed somewhere else while you were editing it. Make a note of what you entered, then reload the record and enter it again.';

/** Splits a refused save into messages under fields and messages at the top, which name a field that is not on the form. */
export function errorsOf(error: unknown, shown: ReadonlySet<string>, fieldsOf?: { readonly fields: readonly Pick<FieldDef, 'name' | 'label'>[] } | null): DraftErrors {
  if (error instanceof CrmError && error.status === 409) return { fields: {}, page: [CONFLICT], duplicate: false };
  const list: readonly FieldError[] = error instanceof CrmError ? error.errors : [];
  if (!list.length) return { fields: {}, page: [messageOf(error)], duplicate: false };
  const fields: Record<string, string> = {};
  const page: string[] = [];
  for (const e of list) {
    if (e.field && shown.has(e.field)) fields[e.field] = fields[e.field] ? `${fields[e.field]} ${e.message}` : e.message;
    else {
      const label = e.code === 'REQUIRED_FIELD_MISSING' ? fieldsOf?.fields.find((f) => f.name === e.field)?.label : undefined;
      page.push(label ? `${label}: ${e.message}` : e.message);
    }
  }
  return { fields, page, duplicate: list.every((e) => e.code === 'DUPLICATES_DETECTED') };
}

const isBlank = (v: FieldValue | undefined): boolean => v === null || v === undefined || v === '';
export const sameValue = (a: FieldValue | undefined, b: FieldValue | undefined): boolean => a === b || (isBlank(a) && isBlank(b));

/** What a new record sends. A blank goes along only where the window came filled in: a field the server is not told about gets its default. */
export const newValues = (start: RecordValues, now: RecordValues): RecordValues =>
  Object.fromEntries(Object.entries(now).flatMap(([field, value]): [string, FieldValue][] => (isBlank(value) ? (isBlank(start[field]) ? [] : [[field, null]]) : [[field, value]])));

/** "Complete this field." under every required field that is empty. */
export function missingRequired(required: Iterable<string>, values: RecordValues): Record<string, string> {
  const missing: Record<string, string> = {};
  for (const field of required) if (isBlank(typeof values[field] === 'string' ? (values[field] as string).trim() : values[field])) missing[field] = 'Complete this field.';
  return missing;
}

export interface Draft {
  readonly values: RecordValues;
  /** The words for a lookup that was chosen here. */
  readonly names: Readonly<Record<string, string>>;
  readonly errors: DraftErrors;
  readonly changed: (field: string) => boolean;
  /** Only what differs from the start. */
  readonly changes: () => RecordValues;
  readonly set: (field: string, value: FieldValue, name?: string) => void;
  readonly fail: (errors: DraftErrors) => void;
  /** What is wrong with the text in a field's box while it can't be read as a value; null once it can. */
  readonly flag: (field: string, problem: string | null) => void;
  /** Why a save must wait, by field: a required one is empty, or a box holds text that is no value. */
  readonly problems: (required: Iterable<string>) => Record<string, string>;
  readonly restart: (from: RecordValues, names?: Readonly<Record<string, string>>) => void;
}

export function useDraft(start: RecordValues, startNames: Readonly<Record<string, string>> = {}): Draft {
  const [state, setState] = useState({ from: start, values: start, names: startNames, errors: NO_ERRORS });
  const { from, values, names, errors } = state;
  const set = useCallback((field: string, value: FieldValue, name?: string) => setState((s) => {
    const { [field]: gone, ...rest } = s.errors.fields;
    return { ...s, values: { ...s.values, [field]: value }, names: name === undefined ? s.names : { ...s.names, [field]: name }, errors: gone === undefined && !s.errors.duplicate ? s.errors : { fields: rest, page: s.errors.duplicate ? [] : s.errors.page, duplicate: false } };
  }), []);
  const [unread] = useState(() => new Map<string, string>());
  const flag = useCallback((field: string, problem: string | null) => {
    const before = unread.get(field);
    if (problem) unread.set(field, problem);
    else unread.delete(field);
    // Emptying the box changes no value, so nothing else would take the message away.
    if (!problem && before) setState((s) => (s.errors.fields[field] === before ? { ...s, errors: { ...s.errors, fields: Object.fromEntries(Object.entries(s.errors.fields).filter(([f]) => f !== field)) } } : s));
  }, [unread]);
  const fail = useCallback((next: DraftErrors) => setState((s) => ({ ...s, errors: next })), []);
  const restart = useCallback((next: RecordValues, nextNames: Readonly<Record<string, string>> = {}) => setState({ from: next, values: next, names: nextNames, errors: NO_ERRORS }), []);
  return useMemo<Draft>(() => ({
    values, names, errors, set, fail, restart, flag,
    problems: (required) => ({ ...missingRequired(required, values), ...Object.fromEntries(unread) }),
    changed: (field) => !sameValue(values[field], from[field]),
    changes: () => Object.fromEntries(Object.entries(values).filter(([k, v]) => !sameValue(v, from[k])).map(([k, v]) => [k, v === '' ? null : v])),
  }), [values, names, errors, from, set, fail, restart, flag, unread]);
}
