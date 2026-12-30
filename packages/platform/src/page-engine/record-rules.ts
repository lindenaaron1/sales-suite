import type { JsonObject } from '../contracts.js';
import { listSettingObject } from './list-settings.js';

/** One line of the lead conversion: this field of the lead goes to that field of a new record. */
export interface MappedField {
  readonly field: string;
  /** With its object: `Account.BillingCity`. */
  readonly mapsTo: string;
}
export type ConvertedObject = 'Account' | 'Contact' | 'Opportunity';
export const CONVERTED_OBJECTS: readonly ConvertedObject[] = ['Account', 'Contact', 'Opportunity'];

/** The setting `Lead_Conversion`: what "Convert" copies, and what its last screen shows. What the person types in the window wins. */
export interface LeadConversion {
  readonly mapping: readonly MappedField[];
  readonly stage: string;
  /** Days until the close date of the new opportunity; null: the last day of the quarter, */
  readonly closeInDays: number | null;
  /** `Account.Phone`, in the order of the last screen. */
  readonly shown: readonly string[];
  /** `Account.Phone`: what stands under the name of a record that is there already, where the window offers it instead of a new one. */
  readonly matches: readonly string[];
}
export const CONVERSION_SETTING = 'Lead_Conversion';

const same = (object: ConvertedObject, fields: readonly string[]): readonly MappedField[] => fields.map((field) => ({ field, mapsTo: `${object}.${field}` }));
const address = (object: ConvertedObject, prefix: string): readonly MappedField[] => ['Street', 'City', 'State', 'PostalCode', 'Country'].map((part) => ({ field: part, mapsTo: `${object}.${prefix}${part}` }));
export const USUAL_CONVERSION: LeadConversion = {
  mapping: [
    { field: 'Company', mapsTo: 'Account.Name' }, ...address('Account', 'Billing'), ...same('Account', ['Phone', 'Website', 'Industry', 'AnnualRevenue', 'NumberOfEmployees']), { field: 'LeadSource', mapsTo: 'Account.AccountSource' },
    ...same('Contact', ['Salutation', 'FirstName', 'LastName', 'Title', 'Email', 'Phone', 'LeadSource', 'Description', 'HasOptedOutOfEmail']), ...address('Contact', 'Mailing'),
    { field: 'Company', mapsTo: 'Opportunity.Name' }, ...same('Opportunity', ['LeadSource']),
  ],
  stage: 'Prospecting', closeInDays: null,
  shown: ['Account.Name', 'Account.Phone', 'Account.Website', 'Account.OwnerId', 'Contact.Name', 'Contact.Title', 'Contact.Email', 'Contact.Phone', 'Opportunity.Name', 'Opportunity.StageName', 'Opportunity.CloseDate', 'Opportunity.Amount'],
  matches: ['Account.BillingCity', 'Account.Phone', 'Contact.AccountId', 'Contact.Email', 'Contact.Phone', 'Opportunity.StageName', 'Opportunity.CloseDate'],
};

const texts = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
export const onObject = (paths: readonly string[], object: string): readonly string[] => paths.filter((p) => p.startsWith(`${object}.`)).map((p) => p.slice(object.length + 1));

/** What a design says, and the usual where it says nothing. */
export function conversionOf(body: Readonly<Record<string, unknown>> | null | undefined): LeadConversion {
  const { mapping, stage, closeInDays, shown, matches } = body ?? {};
  return {
    mapping: Array.isArray(mapping) ? (mapping as readonly Partial<MappedField>[]).filter((m): m is MappedField => typeof m?.field === 'string' && typeof m.mapsTo === 'string') : USUAL_CONVERSION.mapping,
    stage: typeof stage === 'string' && stage ? stage : USUAL_CONVERSION.stage,
    closeInDays: typeof closeInDays === 'number' && closeInDays >= 0 ? closeInDays : null,
    shown: Array.isArray(shown) ? texts(shown) : USUAL_CONVERSION.shown,
    matches: Array.isArray(matches) ? texts(matches) : USUAL_CONVERSION.matches,
  };
}
/** The lead's field that gives a new record this field. */
export const mappedFrom = ({ mapping }: Pick<LeadConversion, 'mapping'>, target: string): string | null => mapping.find((m) => m.mapsTo === target)?.field ?? null;

/** The setting `Duplicate_Rules_<object>`: a record is a possible duplicate when all the fields of one rule are the same. It only warns. */
export interface DuplicateRules {
  readonly rules: readonly { readonly fields: readonly string[] }[];
  /** The columns in which the records found are shown. */
  readonly columns: readonly string[];
}
export const duplicateSetting = (object: string): string => `Duplicate_Rules_${object}`;
/** They match on the same e-mail address, or on the same name together with the company or the account. */
export const USUAL_DUPLICATE_RULES: Readonly<Record<string, DuplicateRules>> = {
  Lead: { rules: [{ fields: ['Email'] }, { fields: ['FirstName', 'LastName', 'Company'] }, { fields: ['LastName', 'Company', 'City'] }], columns: ['Name', 'Company', 'City', 'Email', 'Phone', 'Status', 'OwnerId'] },
  Contact: { rules: [{ fields: ['Email'] }, { fields: ['FirstName', 'LastName', 'AccountId'] }, { fields: ['FirstName', 'LastName', 'Phone'] }], columns: ['Name', 'AccountId', 'Email', 'Phone', 'OwnerId'] },
  Account: { rules: [{ fields: ['Name', 'BillingCity'] }, { fields: ['Name', 'Phone'] }, { fields: ['Name', 'Website'] }], columns: ['Name', 'BillingCity', 'Phone', 'Website', 'OwnerId'] },
};
export function duplicateRulesOf(object: string, body: Readonly<Record<string, unknown>> | null | undefined): DuplicateRules {
  const usual = USUAL_DUPLICATE_RULES[object] ?? { rules: [], columns: ['Name'] };
  const { rules, columns } = body ?? {};
  return {
    rules: Array.isArray(rules) ? (rules as readonly { readonly fields?: unknown }[]).map((r) => ({ fields: texts(r?.fields) })).filter((r) => r.fields.length > 0) : usual.rules,
    columns: texts(columns).length > 0 ? texts(columns) : usual.columns,
  };
}

/** The settings with a page of their own in the Builder, and the page: `/objects/<object>/<page>`. */
export const settingPage = (name: string): { readonly object: string; readonly page: 'lead-conversion' | 'duplicate-rules' | 'list-settings' } | null => {
  const same = (other: string): boolean => other.toLowerCase() === name.toLowerCase();
  if (same(CONVERSION_SETTING)) return { object: 'Lead', page: 'lead-conversion' };
  const listed = listSettingObject(name);
  if (listed) return { object: listed, page: 'list-settings' };
  const object = Object.keys(USUAL_DUPLICATE_RULES).find((o) => same(duplicateSetting(o)));
  return object ? { object, page: 'duplicate-rules' } : null;
};

export const RECORD_SETTINGS: readonly { readonly name: string; readonly label: string; readonly body: JsonObject }[] = [
  { name: CONVERSION_SETTING, label: 'Lead conversion', body: { object: 'Lead', description: 'What "Convert" copies from the lead into the new account, contact and opportunity.', ...(structuredClone(USUAL_CONVERSION) as unknown as JsonObject) } },
  ...Object.entries(USUAL_DUPLICATE_RULES).map(([object, rules]) => ({
    name: duplicateSetting(object), label: `Duplicate rules: ${object}`, body: { object, description: 'When a record looks like one that is already here. It warns and never stops a save.', ...(structuredClone(rules) as unknown as JsonObject) },
  })),
];
