import { apiNameProblem } from '../../designs/names';
import type { Json, JsonObject } from '../../engine';
import { lookupFilterBody, lookupFilterOf, lookupFilterProblem, type LookupFilterDraft } from './lookup-filter';
import { hasDefault, isNumeric, isPicklist, kindOfBody, mayBeExternal, mayBeRequired, mayBeUnique, resultKindOf, type FieldKind } from './types';

export interface PickRow {
  /** Stays the same while the row is edited. */
  readonly key: string;
  readonly value: string;
  readonly label: string;
  readonly isDefault: boolean;
  readonly active: boolean;
  /** Everything else the value has, such as "this stage is closed". */
  readonly rest: JsonObject;
}
export interface SummaryFilter { readonly field: string; readonly operation: string; readonly value: string }
export type Access = 'hidden' | 'readonly';

/** A field as the wizard and the Edit page change it. Numbers are texts until they are saved, so a box may be empty. */
export interface FieldDraft {
  readonly kind: FieldKind;
  readonly label: string;
  /** Without the `__c`. */
  readonly name: string;
  readonly description: string;
  readonly helpText: string;
  readonly required: boolean;
  readonly unique: boolean;
  readonly caseSensitive: boolean;
  readonly externalId: boolean;
  readonly defaultValue: string;
  readonly length: string;
  /** Digits before the decimal point: the Length of a number. */
  readonly digits: string;
  readonly scale: string;
  readonly visibleLines: string;
  readonly displayFormat: string;
  readonly startingNumber: string;
  readonly valuesFrom: 'own' | 'global';
  readonly globalSet: string | null;
  readonly values: readonly PickRow[];
  readonly restricted: boolean;
  readonly sorted: boolean;
  readonly resultKind: FieldKind;
  readonly formula: string;
  readonly blankAsZero: boolean;
  readonly relatedTo: string | null;
  readonly relationshipName: string;
  readonly whenDeleted: 'SetNull' | 'Restrict' | 'Cascade';
  readonly lookupFilter: LookupFilterDraft | null;
  /** False for an owner and for a lookup to several objects, which can have no filter. */
  readonly mayFilter: boolean;
  /** `Task.WhoId`: the related records and the lookup they come through. */
  readonly summaryOf: string | null;
  readonly summaryOperation: 'count' | 'sum' | 'min' | 'max';
  readonly summaryField: string | null;
  readonly summaryFilters: readonly SummaryFilter[];
  readonly maskType: string;
  readonly maskChar: 'asterisk' | 'X';
}

const str = (v: Json | undefined, or = ''): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : or);
const obj = (v: Json | undefined): JsonObject => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {});
const list = (v: Json | undefined): readonly JsonObject[] => (Array.isArray(v) ? v.filter((x): x is JsonObject => typeof x === 'object' && x !== null && !Array.isArray(x)) : []);

let made = 0;
export const newKey = (): string => `v${++made}`;
export const pickRow = (label: string, value = label): PickRow => ({ key: newKey(), value, label, isDefault: false, active: true, rest: {} });

const START_LENGTH: Partial<Record<FieldKind, string>> = { LongTextArea: '32768', Html: '32768' };
const START_LINES: Partial<Record<FieldKind, string>> = { LongTextArea: '3', Html: '25', MultiselectPicklist: '4' };

/** Money and percentages are given two decimal places to begin with. */
export const withCents = (kind: FieldKind): boolean => kind === 'Currency' || kind === 'Percent';

/** A new field of a type, with its usual settings filled in. Words already typed stay when the person picks another type. */
export function startDraft(kind: FieldKind, typed: Partial<Pick<FieldDraft, 'label' | 'name' | 'description' | 'helpText'> > = {}): FieldDraft {
  return {
    kind, label: '', name: '', description: '', helpText: '', required: false, unique: false, caseSensitive: false, externalId: false, defaultValue: kind === 'Checkbox' ? 'false' : '',
    length: START_LENGTH[kind] ?? '', digits: withCents(kind) ? '16' : '18', scale: kind === 'Location' ? '6' : withCents(kind) ? '2' : '0', visibleLines: START_LINES[kind] ?? '',
    displayFormat: '', startingNumber: '1', valuesFrom: 'own', globalSet: null, values: [], restricted: true, sorted: false, resultKind: 'Text', formula: '', blankAsZero: true,
    relatedTo: null, relationshipName: '', whenDeleted: 'SetNull', lookupFilter: null, mayFilter: kind === 'Lookup', summaryOf: null, summaryOperation: 'count', summaryField: null, summaryFilters: [], maskType: 'all', maskChar: 'asterisk',
    ...typed,
  };
}

export function draftOf(name: string, label: string, body: JsonObject): FieldDraft {
  const kind = kindOfBody(body);
  const set = obj(body['valueSet']);
  const setName = str(set['valueSetName']);
  const definition = obj(set['valueSetDefinition']);
  const precision = Number(str(body['precision'], '18'));
  const scale = Number(str(body['scale'], '0'));
  const operation = str(body['summaryOperation'], 'count');
  const related = Array.isArray(body['referenceTo']) ? str(body['referenceTo'][0]) : str(body['referenceTo']);
  const mayFilter = kind === 'Lookup' && related !== '' && name !== 'OwnerId' && !(Array.isArray(body['referenceTo']) && body['referenceTo'].length > 1);
  return {
    ...startDraft(kind), label, name: name.replace(/__c$/, ''), description: str(body['description']), helpText: str(body['inlineHelpText']),
    required: body['required'] === true, unique: body['unique'] === true, caseSensitive: body['caseSensitive'] === true, externalId: body['externalId'] === true,
    defaultValue: str(body['defaultValue'], kind === 'Checkbox' ? 'false' : ''), length: str(body['length'], START_LENGTH[kind] ?? ''), digits: String(precision - scale), scale: String(scale),
    visibleLines: str(body['visibleLines'], START_LINES[kind] ?? ''), displayFormat: str(body['displayFormat']), startingNumber: str(body['startingNumber'], '1'),
    valuesFrom: setName ? 'global' : 'own', globalSet: setName || null, values: rowsOf(definition['value']), restricted: set['restricted'] === true || setName !== '', sorted: definition['sorted'] === true,
    resultKind: resultKindOf(body), formula: str(body['formula']), blankAsZero: body['formulaTreatBlanksAs'] !== 'BlankAsBlank', relatedTo: related || null, relationshipName: str(body['relationshipName']),
    whenDeleted: (['Restrict', 'Cascade'] as const).find((c) => c === body['deleteConstraint']) ?? 'SetNull', mayFilter, lookupFilter: mayFilter ? lookupFilterOf(body, related) : null,
    summaryOf: str(body['summaryForeignKey']) || null, summaryOperation: (['sum', 'min', 'max'] as const).find((o) => o === operation) ?? 'count', summaryField: str(body['summarizedField']) || null,
    summaryFilters: list(body['summaryFilterItems']).map((f) => ({ field: str(f['field']), operation: str(f['operation'], 'equals'), value: str(f['value']) })),
    maskType: str(body['maskType'], 'all'), maskChar: str(body['maskChar']) === 'X' ? 'X' : 'asterisk',
  };
}

export const rowsOf = (values: Json | undefined): readonly PickRow[] => list(values).map(({ valueName, fullName, label, default: isDefault, isActive, ...rest }) => {
  const value = str(valueName) || str(fullName) || str(rest['value']) || str(label);
  return { key: newKey(), value, label: str(label) || value, isDefault: isDefault === true, active: isActive !== false, rest };
});
/** `name` is `valueName` in a field and `fullName` in a global value set. */
export const valuesOf = (rows: readonly PickRow[], name: 'valueName' | 'fullName' = 'valueName'): JsonObject[] =>
  rows.map((r) => ({ ...r.rest, [name]: r.value, label: r.label, default: r.isDefault, ...(!r.active && { isActive: false }) }));

const OWN_KEYS = [
  'label', 'type', 'description', 'inlineHelpText', 'required', 'unique', 'caseSensitive', 'externalId', 'defaultValue', 'length', 'precision', 'scale', 'visibleLines', 'displayFormat', 'startingNumber',
  'valueSet', 'formula', 'formulaTreatBlanksAs', 'referenceTo', 'relationshipName', 'deleteConstraint', 'summaryForeignKey', 'summaryOperation', 'summarizedField', 'summaryFilterItems', 'maskType', 'maskChar', 'access',
];

const filterBody = (d: FieldDraft, before: JsonObject): JsonObject => (d.kind === 'Lookup' && d.lookupFilter && d.relatedTo ? { lookupFilter: lookupFilterBody(d.lookupFilter, d.relatedTo, before) } : {});
const withoutFilter = ({ lookupFilter: _, ...body }: JsonObject): JsonObject => body;

/** The design's body. What the Builder has no box for is kept from the body before. */
export function bodyOf(d: FieldDraft, before: JsonObject = {}): JsonObject {
  const { kind } = d;
  const known = d.kind === 'Lookup' && !d.mayFilter ? before : withoutFilter(before);
  const kept = Object.fromEntries(Object.entries(known).filter(([key]) => !OWN_KEYS.includes(key)));
  const type = kind === 'Formula' ? d.resultKind : kind;
  const sameType = before['type'] !== undefined && resultKindOf(before) === type;
  const body: JsonObject = { ...kept, label: d.label.trim(), type: sameType ? before['type']! : type };
  if (d.description.trim()) body['description'] = d.description.trim();
  if (d.helpText.trim()) body['inlineHelpText'] = d.helpText.trim();
  if (mayBeRequired(kind) && d.required) body['required'] = true;
  if (mayBeUnique(kind) && d.unique) Object.assign(body, { unique: true, ...(kind === 'Text' && { caseSensitive: d.caseSensitive }) });
  if (mayBeExternal(kind) && d.externalId) body['externalId'] = true;
  if (kind === 'Checkbox') body['defaultValue'] = d.defaultValue === 'true' ? 'true' : 'false';
  else if (hasDefault(kind) && d.defaultValue.trim()) body['defaultValue'] = d.defaultValue.trim();
  if (['Text', 'LongTextArea', 'Html', 'EncryptedText'].includes(kind)) body['length'] = Number(d.length);
  else if (kind === 'TextArea' && before['length'] !== undefined) body['length'] = before['length'];
  if (isNumeric(type)) Object.assign(body, { precision: kind === 'Formula' ? 18 : Number(d.digits) + Number(d.scale), scale: Number(d.scale) });
  if (kind === 'Location') body['scale'] = Number(d.scale);
  if (['LongTextArea', 'Html', 'MultiselectPicklist'].includes(kind) && d.visibleLines) body['visibleLines'] = Number(d.visibleLines);
  if (kind === 'AutoNumber') Object.assign(body, { displayFormat: d.displayFormat.trim(), startingNumber: Number(d.startingNumber || '1') });
  if (isPicklist(kind)) body['valueSet'] = valueSetOf(d, obj(before['valueSet']));
  if (kind === 'Formula') Object.assign(body, { formula: d.formula, formulaTreatBlanksAs: d.blankAsZero ? 'BlankAsZero' : 'BlankAsBlank' });
  if (kind === 'Lookup') Object.assign(body, { referenceTo: Array.isArray(before['referenceTo']) ? before['referenceTo'] : d.relatedTo, relationshipName: d.relationshipName, deleteConstraint: d.whenDeleted }, filterBody(d, before));
  if (kind === 'Summary') {
    Object.assign(body, { summaryForeignKey: d.summaryOf, summaryOperation: d.summaryOperation, ...(d.summaryOperation !== 'count' && { summarizedField: d.summaryField }) });
    if (d.summaryFilters.length) body['summaryFilterItems'] = d.summaryFilters.map((f) => ({ ...f }));
  }
  if (kind === 'EncryptedText') Object.assign(body, { maskType: d.maskType, maskChar: d.maskChar });
  return body;
}

/** A standard field keeps what it is made of: only its words, its picklist values, its lookup filter and who sees it change. */
export function standardBodyOf(d: FieldDraft, before: JsonObject): JsonObject {
  const { description: _d, inlineHelpText: _h, ...body } = d.mayFilter ? withoutFilter(before) : before;
  return {
    ...body, ...filterBody(d, before), label: d.label.trim(), ...(d.description.trim() && { description: d.description.trim() }), ...(d.helpText.trim() && { inlineHelpText: d.helpText.trim() }),
    ...((mayBeRequired(d.kind) && (d.required || before['required'] !== undefined)) && { required: d.required }), ...(isPicklist(d.kind) && { valueSet: valueSetOf(d, obj(before['valueSet'])) }),
  };
}

/** A value that is gone from the list is gone from the field's dependency too. */
function settingsOf(d: FieldDraft, settings: Json): Json {
  if (d.valuesFrom === 'global' || !Array.isArray(settings)) return settings;
  const there = new Set(d.values.map((v) => v.value));
  return settings.filter((s) => there.has(str(obj(s)['valueName'])));
}

function valueSetOf(d: FieldDraft, before: JsonObject): JsonObject {
  const dependency = { ...(before['controllingField'] !== undefined && { controllingField: before['controllingField'] }), ...(before['valueSettings'] !== undefined && { valueSettings: settingsOf(d, before['valueSettings']) }) };
  if (d.valuesFrom === 'global') return { ...dependency, restricted: true, valueSetName: d.globalSet };
  return { ...dependency, restricted: d.restricted, valueSetDefinition: { sorted: d.sorted, value: valuesOf(d.values) } };
}

export type Problems = Partial<Record<keyof FieldDraft, string>>;
const NEEDED = 'Complete this field.';
const whole = (text: string, from: number, to: number): string | null => {
  if (text.trim() === '') return NEEDED;
  return /^\d+$/.test(text.trim()) && Number(text) >= from && Number(text) <= to ? null : `Enter a whole number from ${from.toLocaleString('en-US')} to ${to.toLocaleString('en-US')}.`;
};

/** What the Details step still lacks. The server checks everything again, formulas included. */
export function detailProblems(d: FieldDraft, options: { readonly nameLocked?: boolean; readonly standard?: boolean; readonly taken?: ReadonlySet<string> } = {}): Problems {
  const found: Found = {};
  if (options.standard) {
    const { label, helpText, values, globalSet, lookupFilter } = detailProblems({ ...d, length: '255', digits: '18', scale: '0', visibleLines: '10', displayFormat: '{0}', startingNumber: '1', relationshipName: 'Any', whenDeleted: 'Restrict' }, { nameLocked: true });
    return clean({ label, helpText, values, globalSet, lookupFilter });
  }
  if (!d.label.trim()) found.label = NEEDED;
  else if (d.label.trim().length > 40 && !options.nameLocked) found.label = 'The label can have 40 characters at most.';
  if (!options.nameLocked) {
    found.name = apiNameProblem(d.name) ?? (d.name.length > 40 ? 'The API name can have 40 characters at most.' : options.taken?.has(`${d.name}__c`.toLowerCase()) ? `There is already a field named ${d.name}__c on this object.` : null);
  }
  if (d.helpText.length > 510) found.helpText = 'The help text can have 510 characters at most.';
  if (d.kind === 'Text') found.length = whole(d.length, 1, 255);
  if (d.kind === 'EncryptedText') found.length = whole(d.length, 1, 175);
  if (d.kind === 'LongTextArea' || d.kind === 'Html') found.length = whole(d.length, 256, 131_072);
  if (isNumeric(d.kind)) {
    found.digits = whole(d.digits, 1, 18);
    found.scale = whole(d.scale, 0, 17) ?? (Number(d.digits) + Number(d.scale) > 18 ? 'Length and Decimal Places together can be 18 at most.' : null);
  }
  if (d.kind === 'Location') found.scale = whole(d.scale, 0, 15);
  if (d.kind === 'Formula' && isNumeric(d.resultKind)) found.scale = whole(d.scale, 0, 17);
  if (['LongTextArea', 'Html', 'MultiselectPicklist'].includes(d.kind)) found.visibleLines = whole(d.visibleLines, d.kind === 'Html' ? 10 : 2, 50);
  if (d.kind === 'AutoNumber') {
    found.displayFormat = !d.displayFormat.trim() ? NEEDED : (d.displayFormat.match(/\{0+\}/g) ?? []).length === 1 ? null : 'The display format needs one number place, such as {0000}.';
    found.startingNumber = whole(d.startingNumber, 0, 1_000_000_000);
  }
  if (isPicklist(d.kind)) {
    if (d.valuesFrom === 'global') found.globalSet = d.globalSet ? null : 'Select a picklist value set.';
    else found.values = valuesProblem(d.values, d.kind === 'MultiselectPicklist');
  }
  if (d.kind === 'Lookup') Object.assign(found, { relationshipName: apiNameProblem(d.relationshipName), lookupFilter: lookupFilterProblem(d.lookupFilter) });
  if (d.kind === 'Lookup' && d.required && d.whenDeleted === 'SetNull') found.whenDeleted = "A required lookup can't be cleared when the record it points at is deleted. Choose \"Don't allow deletion\".";
  return clean(found);
}

export const relatedProblems = (d: FieldDraft): Problems => (d.relatedTo ? {} : { relatedTo: 'Select an object.' });

export function summaryProblems(d: FieldDraft): Problems {
  return clean({
    summaryOf: d.summaryOf ? null : 'Select the object to summarize.', summaryField: d.summaryOperation === 'count' || d.summaryField ? null : 'Select the field to aggregate.',
    summaryFilters: d.summaryFilters.some((f) => !f.field) ? 'Every filter needs a field.' : null,
  });
}

export function valuesProblem(rows: readonly PickRow[], multi: boolean): string | null {
  if (rows.length === 0) return 'Enter at least one picklist value.';
  if (rows.length > 1000) return 'A picklist can have 1,000 values at most.';
  const seen = new Set<string>();
  for (const { value, label } of rows) {
    if (!value.trim() || !label.trim() || value.length > 255) return 'Each value needs a label and an API name of 1 to 255 characters.';
    if (multi && value.includes(';')) return `A value of a multi-select picklist can't contain a semicolon: "${value}".`;
    if (seen.has(value.toLowerCase())) return `"${value}" is in the list twice.`;
    seen.add(value.toLowerCase());
  }
  return null;
}

/** What the Replace window still lacks. `from` is compared letter for letter, spaces too. */
export function replaceProblems(from: string, to: string | null, blank: boolean): { readonly from?: string; readonly to?: string } {
  if (from === '') return { from: NEEDED, ...(!blank && to === null && { to: 'Select a value.' }) };
  if (blank) return {};
  return to === null ? { to: 'Select a value.' } : to === from ? { to: 'Pick another value than the one to replace.' } : {};
}

type Found = { -readonly [K in keyof FieldDraft]?: string | null };
const clean = (found: Found): Problems => Object.fromEntries(Object.entries(found).filter(([, v]) => v)) as Problems;

/** One value per line, as the wizard's box takes them. Lines that are there already are left out. */
export function rowsFromLines(text: string, there: readonly PickRow[] = []): readonly PickRow[] {
  const seen = new Set(there.map((r) => r.value.toLowerCase()));
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !seen.has(l.toLowerCase()) && Boolean(seen.add(l.toLowerCase()))).map((l) => pickRow(l));
}

/** The lines that `rowsFromLines` leaves out, each once. */
export function linesLeftOut(text: string, there: readonly PickRow[] = []): readonly string[] {
  const seen = new Set(there.map((r) => r.value.toLowerCase()));
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return [...new Set(lines.filter((l) => seen.has(l.toLowerCase()) || !seen.add(l.toLowerCase())))];
}

/** One default at most. */
export const withDefault = (rows: readonly PickRow[], key: string | null): readonly PickRow[] => rows.map((r) => (r.isDefault === (r.key === key) ? r : { ...r, isDefault: r.key === key }));
export const sortedRows = (rows: readonly PickRow[]): readonly PickRow[] => [...rows].sort((a, b) => a.label.localeCompare(b.label));
