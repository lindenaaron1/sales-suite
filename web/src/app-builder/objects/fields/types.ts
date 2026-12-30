import type { FieldDef, FieldType, JsonObject } from '../../engine';

/** The type names of a field. A `Formula` has a type of its result as well. */
export type FieldKind =
  | 'AutoNumber' | 'Formula' | 'Summary' | 'Lookup' | 'Checkbox' | 'Currency' | 'Date' | 'DateTime' | 'Email' | 'Location' | 'Number' | 'Percent' | 'Phone'
  | 'Picklist' | 'MultiselectPicklist' | 'Text' | 'TextArea' | 'LongTextArea' | 'Html' | 'EncryptedText' | 'Time' | 'Url';

export interface KindInfo {
  readonly kind: FieldKind;
  readonly label: string;
  /** The words of step 1. */
  readonly about: string;
}

export const FIELD_KINDS: readonly KindInfo[] = [
  { kind: 'AutoNumber', label: 'Auto Number', about: 'A number that Sales Suite counts up by itself for each new record, in the format you choose.' },
  { kind: 'Formula', label: 'Formula', about: 'Worked out from other fields by a formula. Nobody types in it, and it is always up to date.' },
  { kind: 'Summary', label: 'Roll-Up Summary', about: 'The number, sum, lowest or highest value of the records in a related list. Nobody types in it.' },
  { kind: 'Lookup', label: 'Lookup Relationship', about: 'Links a record to a record of another object. The person searches for it and picks it.' },
  { kind: 'Checkbox', label: 'Checkbox', about: 'Yes or no, as a box to tick.' },
  { kind: 'Currency', label: 'Currency', about: 'An amount of money. It shows with the currency sign.' },
  { kind: 'Date', label: 'Date', about: 'A day, typed or picked from a calendar.' },
  { kind: 'DateTime', label: 'Date/Time', about: 'A day and a time. The day can be picked from a calendar.' },
  { kind: 'Email', label: 'Email', about: 'An e-mail address. Its form is checked. On a lead or contact the Email window uses it.' },
  { kind: 'Location', label: 'Geolocation', about: 'A place on the map, as latitude and longitude. Formulas can work out distances with it.' },
  { kind: 'Number', label: 'Number', about: 'Any number. Zeros in front are left out.' },
  { kind: 'Percent', label: 'Percent', about: 'A percentage. Type 10 for 10%.' },
  { kind: 'Phone', label: 'Phone', about: 'A phone number. It is written in the usual form.' },
  { kind: 'Picklist', label: 'Picklist', about: 'One value from a list that you make.' },
  { kind: 'MultiselectPicklist', label: 'Picklist (Multi-Select)', about: 'Several values from a list that you make.' },
  { kind: 'Text', label: 'Text', about: 'Letters and numbers on one line.' },
  { kind: 'TextArea', label: 'Text Area', about: 'Up to 255 characters on several lines.' },
  { kind: 'LongTextArea', label: 'Text Area (Long)', about: 'Up to 131,072 characters on several lines.' },
  { kind: 'Html', label: 'Text Area (Rich)', about: 'Up to 131,072 characters with bold, lists, links and pictures.' },
  { kind: 'EncryptedText', label: 'Text (Encrypted)', about: 'Letters and numbers that are stored encrypted.' },
  { kind: 'Time', label: 'Time', about: 'A time of day, such as 2:40 PM or 14:40.' },
  { kind: 'Url', label: 'URL', about: 'The address of a web page. A click opens it in a new tab.' },
];
export const kindLabel = (kind: FieldKind): string => FIELD_KINDS.find((k) => k.kind === kind)?.label ?? kind;

/** What a formula can give, with the type that Check Syntax asks for. */
export const FORMULA_RESULTS: readonly { readonly kind: FieldKind; readonly check: FieldType; readonly about: string; readonly example: string }[] = [
  { kind: 'Checkbox', check: 'boolean', about: 'Calculate a boolean value', example: 'TODAY() > CloseDate' },
  { kind: 'Currency', check: 'currency', about: 'Calculate a dollar or other currency amount and automatically format the field as a currency amount.', example: 'Amount - Cost__c' },
  { kind: 'Date', check: 'date', about: 'Calculate a date, for example, by adding or subtracting days to other dates.', example: 'CloseDate - 7' },
  { kind: 'DateTime', check: 'datetime', about: 'Calculate a date/time, for example, by adding a number of hours or days to another date/time.', example: 'NOW() + 1' },
  { kind: 'Number', check: 'double', about: 'Calculate a numeric value.', example: '1.8 * Celsius__c + 32' },
  { kind: 'Percent', check: 'percent', about: 'Calculate a percent and automatically add the percent sign to the number.', example: '(Amount - Discount__c) / Amount' },
  { kind: 'Text', check: 'string', about: 'Create a text string, for example, by concatenating other text fields.', example: 'LastName & ", " & FirstName' },
  { kind: 'Time', check: 'time', about: 'Calculate a time, for example, by adding a number of hours to another time.', example: 'TIMEVALUE(NOW()) + 1' },
];

const KIND_BY_TYPE: Partial<Record<FieldType, FieldKind>> = {
  autonumber: 'AutoNumber', formula: 'Formula', rollup: 'Summary', reference: 'Lookup', boolean: 'Checkbox', currency: 'Currency', date: 'Date', datetime: 'DateTime', email: 'Email', location: 'Location',
  double: 'Number', int: 'Number', percent: 'Percent', phone: 'Phone', picklist: 'Picklist', multipicklist: 'MultiselectPicklist', string: 'Text', textarea: 'TextArea', longtextarea: 'LongTextArea',
  richtext: 'Html', encryptedstring: 'EncryptedText', time: 'Time', url: 'Url',
};
const OTHER_NAMES: Partial<Record<FieldType, string>> = { id: 'Record ID', name: 'Name', address: 'Address' };

/** `Text(80)`, `Number(16, 2)`, `Lookup(User)`, `Formula (Text)`: the Data Type column. */
export function typeWords(field: FieldDef, labelOf: (object: string) => string = (o) => o): string {
  const kind = KIND_BY_TYPE[field.type];
  if (!kind) return OTHER_NAMES[field.type] ?? field.type;
  if (kind === 'Formula') return `Formula (${field.resultType ? kindLabel(KIND_BY_TYPE[field.resultType] ?? 'Text') : 'Text'})`;
  if (kind === 'Summary') return field.rollup ? `Roll-Up Summary (${field.rollup.operation.toUpperCase()} ${labelOf(field.rollup.childObject)})` : 'Roll-Up Summary';
  if (kind === 'Lookup') return `Lookup(${(field.referenceTo ?? []).map(labelOf).join(', ')})`;
  if (kind === 'Number' || kind === 'Currency' || kind === 'Percent') return `${kindLabel(kind)}(${(field.precision ?? 18) - (field.scale ?? 0)}, ${field.scale ?? 0})`;
  const sized = kind === 'Text' || kind === 'LongTextArea' || kind === 'Html' || kind === 'EncryptedText' || kind === 'TextArea';
  const flags = [field.externalId ? 'External ID' : '', field.unique ? 'Unique' : ''].filter(Boolean).map((f) => ` (${f})`).join('');
  return `${kindLabel(kind)}${sized && field.length ? `(${field.length})` : ''}${flags}`;
}

/** The kind of a field design; its body may use the describe names too. */
export function kindOfBody(body: JsonObject): FieldKind {
  if (typeof body['formula'] === 'string') return 'Formula';
  return resultKindOf(body);
}
const SAME: Readonly<Record<string, FieldKind>> = Object.fromEntries([
  ...FIELD_KINDS.map(({ kind }) => [kind.toLowerCase(), kind] as const),
  ['boolean', 'Checkbox'], ['double', 'Number'], ['int', 'Number'], ['long', 'Number'], ['string', 'Text'], ['combobox', 'Text'], ['multipicklist', 'MultiselectPicklist'], ['richtext', 'Html'],
  ['encryptedstring', 'EncryptedText'], ['reference', 'Lookup'], ['masterdetail', 'Lookup'],
]);
/** The same without looking at the formula: for a formula the type of its result. */
export const resultKindOf = (body: JsonObject): FieldKind => SAME[String(body['type'] ?? 'Text').toLowerCase()] ?? 'Text';

const TEXTS: readonly FieldKind[] = ['Text', 'TextArea', 'Email', 'Phone', 'Url'];
const LONG: readonly FieldKind[] = ['LongTextArea', 'Html'];
const FIXED: readonly FieldKind[] = ['Formula', 'Summary', 'Lookup', 'EncryptedText', 'Location'];
/** What "Change Field Type" offers. The server has the last word and says what would be lost. */
export function kindsToChangeTo(from: FieldKind): readonly FieldKind[] {
  if (FIXED.includes(from)) return [];
  return FIELD_KINDS.map((k) => k.kind).filter((to) => {
    if (to === from || FIXED.includes(to)) return false;
    if (LONG.includes(from) || LONG.includes(to)) return [...TEXTS, ...LONG].includes(from) && [...TEXTS, ...LONG].includes(to);
    return to !== 'AutoNumber' || from === 'Text';
  });
}

export const isPicklist = (kind: FieldKind): boolean => kind === 'Picklist' || kind === 'MultiselectPicklist';
export const isNumeric = (kind: FieldKind): boolean => kind === 'Number' || kind === 'Currency' || kind === 'Percent';
export const mayBeUnique = (kind: FieldKind): boolean => ['Text', 'Email', 'Number'].includes(kind);
export const mayBeExternal = (kind: FieldKind): boolean => ['Text', 'Email', 'Number', 'AutoNumber'].includes(kind);
export const mayBeRequired = (kind: FieldKind): boolean => !['AutoNumber', 'Formula', 'Summary', 'Checkbox', 'LongTextArea', 'Html', 'MultiselectPicklist'].includes(kind);
export const hasDefault = (kind: FieldKind): boolean => !['AutoNumber', 'Formula', 'Summary', 'Lookup', 'Checkbox', 'Location', 'Picklist', 'MultiselectPicklist', 'EncryptedText', 'Html'].includes(kind);
export const checkTypeOf = (kind: FieldKind): FieldType => (Object.entries(KIND_BY_TYPE).find(([, k]) => k === kind)?.[0] ?? 'string') as FieldType;
