import type { FieldType, FilterOperator, Json, JsonObject, LookupFilter, PicklistValue } from '../contracts.js';
import { columnName } from '../db/names.js';
import { htmlUse } from '../formula/index.js';
import type { FieldModel } from './model.js';

/** Metadata API type names, and the describe names standard fields may be written with. */
const TYPES: Readonly<Record<string, FieldType>> = {
  autonumber: 'autonumber', checkbox: 'boolean', boolean: 'boolean', currency: 'currency', date: 'date', datetime: 'datetime',
  email: 'email', location: 'location', number: 'double', double: 'double', int: 'int', long: 'int', percent: 'percent',
  phone: 'phone', picklist: 'picklist', combobox: 'string', multiselectpicklist: 'multipicklist', multipicklist: 'multipicklist',
  text: 'string', string: 'string', textarea: 'textarea', longtextarea: 'longtextarea', html: 'richtext', richtext: 'richtext',
  encryptedtext: 'encryptedstring', encryptedstring: 'encryptedstring', time: 'time', url: 'url', lookup: 'reference',
  masterdetail: 'reference', reference: 'reference', summary: 'rollup', address: 'address', name: 'name', personname: 'name', id: 'id',
};

export function fieldType(metadataType: string): FieldType | null {
  return TYPES[metadataType.toLowerCase()] ?? null;
}

const str = (v: Json | undefined): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: Json | undefined): number | undefined => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
const obj = (v: Json | undefined): JsonObject | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : undefined);
const list = (v: Json | undefined): JsonObject[] => (Array.isArray(v) ? v : obj(v) ? [v as JsonObject] : []).filter((i): i is JsonObject => !!obj(i));

const MEANINGS = ['closed', 'won', 'converted', 'responded'] as const;

/** The values of a global value set body, or of a field's own definition. */
export function picklistValues(definition: JsonObject | undefined): { values: PicklistValue[]; settings: Record<string, JsonObject> } {
  const settings: Record<string, JsonObject> = {};
  const raw = list(definition?.['customValue'] ?? definition?.['value'] ?? definition?.['standardValue']);
  const values = raw.map((v) => {
    const value = str(v['valueName']) ?? str(v['fullName']) ?? str(v['value']) ?? '';
    settings[value] = v;
    return { value, label: str(v['label']) ?? value, default: v['default'] === true, active: v['isActive'] !== false, ...Object.fromEntries(MEANINGS.filter((name) => v[name] === true).map((name) => [name, true])) };
  });
  if (definition?.['sorted'] === true) values.sort((a, b) => a.label.localeCompare(b.label));
  return { values, settings };
}

export interface FieldSource {
  readonly object: string;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
  readonly locked: boolean;
  readonly designId: string | null;
  readonly usedByProgram?: string;
}

/** A field design's body as the engines' field. */
export function fieldFromDesign(source: FieldSource, valueSet: (name: string) => JsonObject | undefined): FieldModel {
  const { body, name } = source;
  const custom = body['custom'] === undefined ? name.endsWith('__c') : body['custom'] === true;
  const formula = str(body['formula']);
  const declared = fieldType(str(body['type']) ?? 'Text') ?? 'string';
  const type: FieldType = formula !== undefined ? 'formula' : declared;
  const scale = num(body['scale']) ?? (declared === 'int' ? 0 : !formula && (declared === 'currency' || declared === 'percent') ? 2 : undefined);
  const set = obj(body['valueSet']);
  const setName = str(set?.['valueSetName']);
  const isPicklist = declared === 'picklist' || declared === 'multipicklist' || !!set;
  const picklist = isPicklist ? picklistValues(setName ? valueSet(setName) : obj(set?.['valueSetDefinition']) ?? obj(body['picklist'])) : undefined;
  const computed = type === 'formula' || type === 'rollup';
  const worked = computed || type === 'address' || type === 'name' || type === 'location';
  const writeable = !worked && type !== 'autonumber' && type !== 'id';
  const references = Array.isArray(body['referenceTo']) ? body['referenceTo'].filter((r): r is string => typeof r === 'string') : str(body['referenceTo']);
  const access = obj(body['access']);

  return {
    object: source.object, name, label: source.label, type, custom, designId: source.designId,
    ...(computed && { resultType: (type === 'rollup' ? rollupType(body) : declared) as never }),
    length: num(body['length']) ?? (declared === 'textarea' ? 255 : undefined),
    precision: num(body['precision']), scale,
    required: body['required'] === true, unique: body['unique'] === true, externalId: body['externalId'] === true,
    caseSensitive: body['caseSensitive'] === true,
    description: str(body['description']) ?? null, helpText: str(body['inlineHelpText']) ?? null,
    defaultValueFormula: !worked && str(body['defaultValue']) !== undefined ? str(body['defaultValue'])! : null,
    defaultValue: typeof body['defaultValue'] === 'boolean' || typeof body['defaultValue'] === 'number' ? body['defaultValue'] : undefined,
    formula, blankAsZero: str(body['formulaTreatBlanksAs']) !== 'BlankAsBlank' && formula !== undefined,
    computedBy: str(body['computedBy']),
    picklist: picklist?.values, valueSettings: picklist?.settings, restrictedPicklist: set?.['restricted'] === true || setName !== undefined,
    controllingField: str(set?.['controllingField']) ?? null, ...(isPicklist && str(set?.['controllingField']) && Array.isArray(set?.['valueSettings']) && { dependentValues: dependency(set['valueSettings']) }),
    ...(type === 'reference' && lookupFilter(references, obj(body['lookupFilter']))),
    referenceTo: typeof references === 'string' ? [references] : references,
    relationshipName: relationship(name, str(body['relationshipName']), type),
    deleteConstraint: type === 'reference' ? constraint(source, body) : undefined,
    ...(type === 'reference' && str(body['type'])?.toLowerCase() === 'masterdetail' && { masterDetail: true }),
    rollup: type === 'rollup' ? rollup(body) : undefined,
    createable: writeable && body['createable'] !== false, updateable: writeable && body['updateable'] !== false,
    // A formula that names an HTML formula is HTML too: `markHtmlFormulas` finds those once every field is known.
    htmlFormatted: declared === 'richtext' || (declared === 'string' && formula !== undefined && !str(body['computedBy']) && htmlUse(formula).calls),
    trackHistory: body['trackHistory'] === true, locked: source.locked, ...(source.usedByProgram && { usedByProgram: source.usedByProgram }),
    access: access as FieldModel['access'], displayFormat: str(body['displayFormat']), startingNumber: num(body['startingNumber']),
    mask: declared === 'encryptedstring' ? { type: str(body['maskType']) ?? 'all', character: str(body['maskChar']) === 'X' ? 'X' : '*' } : undefined,
    compoundField: str(body['compoundField']), parts: undefined, indexed: body['indexed'] === true,
    column: worked ? null : columnName(name),
  };
}

/** A design lists for each value of the dependent picklist the controlling values it belongs to; the engines ask the other way round. */
function dependency(settings: Json): Record<string, string[]> {
  const offered: Record<string, string[]> = {};
  for (const setting of list(settings)) {
    const value = str(setting['valueName']);
    const by = setting['controllingFieldValue'];
    if (value === undefined) continue;
    for (const controlling of Array.isArray(by) ? by : [by]) if (typeof controlling === 'string') (offered[controlling] ??= []).push(value);
  }
  return offered;
}

/** A yes or no of the metadata, which its XML form writes as text. */
export const flag = (v: Json | undefined): boolean => v === true || v === 'true';

/**
 * A criterion may also start from the record that has the lookup or from the person (`$Source.Type equals …`).
 * These engines can't work that out. Such a filter stays in the design as it is and filters nothing.
 */
export const startsElsewhere = (body: JsonObject): boolean => list(body['filterItems']).some((i) => str(i['field'])?.startsWith('$'));

/** The filter of a lookup to one object, as the design keeps it: its fields are written `Contact.AccountId`. */
function lookupFilter(references: Json | undefined, body: JsonObject | undefined): { lookupFilter: LookupFilter } | undefined {
  const target = Array.isArray(references) ? references.length === 1 ? references[0] : undefined : references;
  const items = list(body?.['filterItems']);
  if (!body || typeof target !== 'string' || !flag(body['active']) || items.length === 0 || startsElsewhere(body)) return undefined;
  const own = `${target}.`.toLowerCase();
  const short = (path: string): string => (path.toLowerCase().startsWith(own) ? path.slice(own.length) : path);
  return {
    lookupFilter: {
      optional: flag(body['isOptional']), logic: str(body['booleanFilter']) ?? null, errorMessage: str(body['errorMessage']) ?? null, infoMessage: str(body['infoMessage']) ?? null,
      items: items.map((i) => {
        const valueField = str(i['valueField']);
        return { field: short(str(i['field']) ?? ''), operator: (str(i['operation']) ?? 'equals') as FilterOperator, value: str(i['value']) ?? null, ...(valueField && { valueField }) };
      }),
    },
  };
}

/** In a design a custom lookup's `relationshipName` is the child side's name; its own path always is `__r`. */
function relationship(name: string, declared: string | undefined, type: FieldType): string | null {
  if (type !== 'reference') return null;
  if (name.endsWith('__c')) return name.replace(/c$/, 'r');
  return declared ?? name.replace(/Id$/, '');
}

/** What becomes of a record when the one that this lookup names is deleted. */
export function constraint(source: Pick<FieldSource, 'object' | 'name'>, body: JsonObject): 'SetNull' | 'Restrict' | 'Cascade' {
  const declared = str(body['deleteConstraint']);
  if (declared === 'Restrict' || declared === 'Cascade' || declared === 'SetNull') return declared;
  if (str(body['type']) === 'MasterDetail') return 'Cascade';
  // Activities go with the record they are about.
  const isActivity = (source.object === 'Task' || source.object === 'Event') && (source.name === 'WhoId' || source.name === 'WhatId');
  return isActivity ? 'Cascade' : 'SetNull';
}

function lastPart(path: string | undefined): string {
  return (path ?? '').split('.').at(-1)!;
}

function rollup(body: JsonObject): FieldModel['rollup'] {
  const foreignKey = str(body['summaryForeignKey']) ?? '';
  const operation = str(body['summaryOperation']) ?? 'count';
  return {
    childObject: foreignKey.split('.')[0]!, childField: lastPart(foreignKey), operation: operation as 'count',
    summarizedField: body['summarizedField'] ? lastPart(str(body['summarizedField'])) : undefined,
    filters: list(body['summaryFilterItems']).map((f) => ({
      field: lastPart(str(f['field'])), operator: (str(f['operation']) ?? 'equals') as 'equals', value: (f['value'] ?? null) as string | null,
    })),
  };
}

/** A sum is as its field; a count is a whole number. The summarized field's own type is filled in by the model. */
function rollupType(body: JsonObject): FieldType {
  return str(body['summaryOperation']) === 'count' || !body['summarizedField'] ? 'int' : 'double';
}

interface SystemField {
  readonly name: string;
  readonly label: string;
  readonly type: FieldType;
  readonly referenceTo?: readonly string[];
  readonly settable?: boolean;
}

const SYSTEM_FIELDS: readonly SystemField[] = [
  { name: 'Id', label: 'Record ID', type: 'id' },
  { name: 'OwnerId', label: 'Owner', type: 'reference', referenceTo: ['User'], settable: true },
  { name: 'IsDeleted', label: 'Deleted', type: 'boolean' },
  { name: 'CreatedDate', label: 'Created Date', type: 'datetime' },
  { name: 'CreatedById', label: 'Created By', type: 'reference', referenceTo: ['User'] },
  { name: 'LastModifiedDate', label: 'Last Modified Date', type: 'datetime' },
  { name: 'LastModifiedById', label: 'Last Modified By', type: 'reference', referenceTo: ['User'] },
  { name: 'SystemModstamp', label: 'Last Modified by the System', type: 'datetime' },
];

/** The fields every object has. A design of the same name gives the label, the help text and the access. */
export function systemFields(object: string, designed: ReadonlyMap<string, FieldModel>): FieldModel[] {
  return SYSTEM_FIELDS.map((f) => {
    const design = designed.get(f.name.toLowerCase());
    const settable = f.settable === true;
    return {
      ...design, object, name: f.name, label: design?.label ?? f.label, type: f.type, custom: false, designId: design?.designId ?? null,
      column: columnName(f.name), referenceTo: design?.referenceTo ?? f.referenceTo, relationshipName: f.type === 'reference' ? f.name.replace(/Id$/, '') : null,
      createable: settable, updateable: settable, system: !settable, required: settable, length: f.type === 'id' || f.type === 'reference' ? 18 : undefined,
      ...(f.name === 'OwnerId' && { deleteConstraint: 'Restrict' as const }),
    };
  });
}
