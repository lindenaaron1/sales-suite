import type { JsonObject, ObjectDef } from '../contracts.js';
import { columnName, tableName } from '../db/names.js';
import type { KindSnapshot } from '../design-store/snapshots.js';
import { markHtmlFormulas } from './html-formulas.js';
import { UnknownNameError, relationshipOf, type ChildLookup, type FieldModel, type Model, type ObjectModel, type ValidationRule } from './model.js';
import { fieldFromDesign, systemFields } from './model-fields.js';

const ADDRESS_PARTS = ['Street', 'City', 'State', 'PostalCode', 'Country'];
/** Salutation is not part of a record's full name. */
const NAME_PARTS = ['FirstName', 'MiddleName', 'LastName', 'Suffix'];

export interface ModelSources {
  readonly objects: KindSnapshot;
  readonly fields: KindSnapshot;
  readonly rules: KindSnapshot;
  readonly valueSets: KindSnapshot;
  readonly searchLayouts?: KindSnapshot;
}

export function buildModel(sources: ModelSources): Model {
  const valueSet = (name: string): JsonObject | undefined => sources.valueSets.get(name.toLowerCase())?.newest.body;
  const fieldsOf = new Map<string, FieldModel[]>();
  for (const { newest, lockedParts } of sources.fields.values()) {
    const dot = newest.name.indexOf('.');
    const object = newest.name.slice(0, dot);
    const field = fieldFromDesign({ object, name: newest.name.slice(dot + 1), label: newest.label, body: newest.body, locked: newest.locked, designId: newest.id, usedByProgram: lockedParts.find((p) => p.path === 'type')?.reason }, valueSet);
    fieldsOf.set(object.toLowerCase(), [...(fieldsOf.get(object.toLowerCase()) ?? []), field]);
  }

  const children = new Map<string, ChildLookup[]>();
  const objects = new Map<string, ObjectModel>();
  for (const { newest } of sources.objects.values()) {
    const key = newest.name.toLowerCase();
    const def = objectDef(newest.name, newest.label, newest.body);
    const fields = withCompounds(def, withoutLostControl(completeFields(def, newest.body, fieldsOf.get(key) ?? [])));
    const own: ChildLookup[] = [];
    children.set(key, own);
    objects.set(key, {
      def, table: tableName(newest.name), fields,
      byName: new Map(fields.map((f) => [f.name.toLowerCase(), f])),
      byRelationship: new Map(fields.flatMap((f) => { const r = relationshipOf(f); return r ? [[r.toLowerCase(), f]] : []; })),
      rules: rulesOf(sources.rules, key), searchFields: searchFieldsOf(sources.searchLayouts, key, fields), children: own,
    });
  }
  openToCustomObjects(objects);
  for (const object of objects.values()) {
    for (const field of object.fields) {
      if (field.type !== 'reference') continue;
      for (const target of field.referenceTo ?? []) children.get(target.toLowerCase())?.push({ object: object.def.name, field });
    }
  }
  resolveRollupTypes(objects);

  const find = (name: string): ObjectModel | null => objects.get(name.toLowerCase()) ?? null;
  const model: Model = {
    objects, find,
    object(name) {
      const found = find(name);
      if (!found) throw new UnknownNameError('INVALID_TYPE', `There is no object named "${name}".`);
      return found;
    },
  };
  markHtmlFormulas(model);
  return model;
}

export const keyPrefixIn = (body: JsonObject): string => (typeof body['keyPrefix'] === 'string' ? body['keyPrefix'] : 'a00');

function objectDef(name: string, label: string, body: JsonObject): ObjectDef {
  const text = (key: string): string | undefined => (typeof body[key] === 'string' ? body[key] as string : undefined);
  const nameField = body['nameField'] as JsonObject | undefined;
  const custom = name.endsWith('__c');
  return {
    name, label, labelPlural: text('pluralLabel') ?? `${label}s`, keyPrefix: keyPrefixIn(body), custom,
    nameField: typeof nameField?.['name'] === 'string' ? nameField['name'] : 'Name',
    nameAutoNumberFormat: nameField?.['type'] === 'AutoNumber' ? String(nameField['displayFormat'] ?? '{0}') : null,
    description: text('description') ?? null, icon: text('icon') ?? (custom ? 'custom:custom1' : `standard:${name.toLowerCase()}`),
    searchable: body['enableSearch'] !== false, allowActivities: body['enableActivities'] === true, trackHistory: body['enableHistory'] === true,
    trackFeed: body['enableFeeds'] === true, hasOwner: name !== 'User' && body['hasOwner'] !== false,
  };
}

function completeFields(def: ObjectDef, body: JsonObject, designed: readonly FieldModel[]): FieldModel[] {
  const byName = new Map(designed.map((f) => [f.name.toLowerCase(), f]));
  const system = systemFields(def.name, byName).filter((f) => def.hasOwner || f.name !== 'OwnerId');
  const systemNames = new Set(system.map((f) => f.name.toLowerCase()));
  const own = designed.filter((f) => !systemNames.has(f.name.toLowerCase()));
  if (!byName.has(def.nameField.toLowerCase())) own.unshift(nameField(def, body));
  return [...system, ...own];
}

/** A custom object's record name is part of the object's design, not a field design of its own. */
function nameField(def: ObjectDef, body: JsonObject): FieldModel {
  const design = (body['nameField'] ?? {}) as JsonObject;
  const auto = design['type'] === 'AutoNumber';
  return fieldFromDesign({
    object: def.name, name: def.nameField, label: String(design['label'] ?? `${def.label} Name`), locked: false, designId: null,
    body: {
      type: design['type'] === 'PersonName' ? 'Name' : auto ? 'AutoNumber' : 'Text', length: design['length'] ?? 80, required: !auto && design['required'] !== false, custom: false,
      displayFormat: design['displayFormat'] ?? null, startingNumber: design['startingNumber'] ?? null, trackHistory: design['trackHistory'] ?? false,
    },
  }, () => undefined);
}

/** A picklist depends only on a picklist or a checkbox that is there. Without one it offers every value, as before it depended on it. */
function withoutLostControl(fields: readonly FieldModel[]): FieldModel[] {
  const types = new Map(fields.map((f) => [f.name.toLowerCase(), f.type]));
  return fields.map((f) => (f.dependentValues && !['picklist', 'boolean'].includes(types.get(f.controllingField!.toLowerCase()) ?? '') ? { ...f, dependentValues: undefined } : f));
}

function withCompounds(def: ObjectDef, fields: readonly FieldModel[]): FieldModel[] {
  const names = new Set(fields.map((f) => f.name));
  const partOf = new Map<string, string>();
  const partsOf = new Map<string, string[]>();
  const extra: FieldModel[] = [];
  for (const field of fields) {
    let parts: string[] = [];
    if (field.type === 'address') {
      const prefix = field.name.replace(/Address$/, '');
      parts = ADDRESS_PARTS.map((p) => `${prefix}${p}`).filter((p) => names.has(p));
    } else if (field.type === 'name') {
      parts = NAME_PARTS.filter((p) => names.has(p));
    } else if (field.type === 'location') {
      // `Office__c` is read and written as `Office__Latitude__s` and `Office__Longitude__s`.
      const base = field.name.replace(/__c$/, '');
      for (const [part, limit] of [['Latitude', 90], ['Longitude', 180]] as const) {
        const name = `${base}__${part}__s`;
        parts.push(name);
        extra.push({
          object: def.name, name, label: `${field.label} (${part})`, type: 'double', custom: true, designId: field.designId, column: columnName(name),
          precision: String(limit).length + (field.scale ?? 6), scale: field.scale ?? 6, required: field.required, createable: true, updateable: true, access: field.access,
          trackHistory: field.trackHistory,
        });
      }
    }
    if (parts.length > 0) {
      partsOf.set(field.name, parts);
      for (const part of parts) partOf.set(part, field.name);
    }
  }
  return [...fields, ...extra].map((f) => ({ ...f, parts: partsOf.get(f.name), compoundField: partOf.get(f.name) ?? f.compoundField }));
}

function rulesOf(rules: KindSnapshot, object: string): ValidationRule[] {
  return [...rules].filter(([name]) => name.startsWith(`${object}.`)).map(([, d]) => d.newest).filter((d) => d.body['active'] !== false).map((d) => ({
    name: d.name.slice(d.name.indexOf('.') + 1), formula: String(d.body['errorConditionFormula'] ?? ''), message: String(d.body['errorMessage'] ?? ''),
    errorField: typeof d.body['errorDisplayField'] === 'string' && d.body['errorDisplayField'] !== '' ? d.body['errorDisplayField'] : null, locked: d.locked,
  })).filter((r) => r.formula !== '');
}

/** A compound field such as a person's name stands for its parts. */
function searchFieldsOf(layouts: KindSnapshot | undefined, object: string, fields: readonly FieldModel[]): ReadonlySet<string> | null {
  const named = layouts?.get(`${object}.search`)?.newest.body['searchFields'];
  if (!Array.isArray(named) || named.length === 0) return null;
  const names = new Set(named.map((n) => String(n).toLowerCase()));
  for (const { name, parts } of fields) if (names.has(name.toLowerCase())) for (const part of parts ?? []) names.add(part.toLowerCase());
  return names;
}

/** The lookups to "any record". Activities and e-mails go only on objects with Allow Activities. */
export const TO_ANY_RECORD: Readonly<Record<string, 'all' | 'with activities'>> = {
  'Task.WhatId': 'with activities', 'Event.WhatId': 'with activities', 'EmailMessage.RelatedToId': 'with activities',
  'ContentDocumentLink.LinkedEntityId': 'all', 'Note.ParentId': 'all', 'FeedItem.ParentId': 'all', 'EntitySubscription.ParentId': 'all',
  'TopicAssignment.EntityId': 'all', 'UserDefinedLabelAssignment.RecordId': 'all',
};

/** Their designs name the standard objects; a custom object is a target of them by itself. */
function openToCustomObjects(objects: Map<string, ObjectModel>): void {
  const custom = [...objects.values()].map((o) => o.def).filter((def) => def.custom);
  for (const [path, which] of Object.entries(TO_ANY_RECORD)) {
    const [object, name] = path.toLowerCase().split('.') as [string, string];
    const field = objects.get(object)?.byName.get(name);
    if (field?.type !== 'reference') continue;
    const more = custom.filter((def) => which === 'all' || def.allowActivities).map((def) => def.name);
    Object.assign(field, { referenceTo: [...new Set([...field.referenceTo ?? [], ...more])] });
  }
}

/** A sum, a smallest or a largest value has the type of the field it is over. */
function resolveRollupTypes(objects: Map<string, ObjectModel>): void {
  for (const object of objects.values()) {
    for (const field of object.fields) {
      const over = field.rollup?.summarizedField;
      if (!field.rollup || !over || field.rollup.operation === 'count') continue;
      const child = objects.get(field.rollup.childObject.toLowerCase())?.byName.get(over.toLowerCase());
      if (child) Object.assign(field, { resultType: child.type === 'formula' ? child.resultType : child.type, precision: child.precision, scale: child.scale });
    }
  }
}
