import type { FieldDef, Json } from '../contracts.js';
import type { FlowScreenField } from './metadata.js';
import { partInput, TEXT, type PartDesign, type PartOutputs, type ScreenPart } from './screen-part.js';
import type { Scope } from './scope.js';
import type { FlowValue } from './types.js';

/** The screen component that finds a record. It works like one lookup field of one object. */
export const LOOKUP_COMPONENT = 'flowruntime:lookup';

export const isLookup = (field: Pick<FlowScreenField, 'extensionName'>): boolean => field.extensionName?.toLowerCase() === LOOKUP_COMPONENT;

/** The lookup field whose records it offers. Null when the object or the field is not there, or is no lookup. */
export function lookupField(field: FlowScreenField, catalog: PartDesign['catalog']): FieldDef | null {
  const found = catalog.field(partInput(field, 'objectApiName')?.stringValue ?? '', partInput(field, 'fieldApiName')?.stringValue ?? '');
  return found?.referenceTo?.length ? found : null;
}

/** The record with this id, when the field may hold it and the person may see it. */
async function chosen(field: FlowScreenField, scope: Scope, id: Json | FlowValue | undefined): Promise<PartOutputs> {
  const { catalog } = scope.program.deps;
  const target = typeof id === 'string' && /^[A-Za-z0-9]{15,18}$/.test(id) ? catalog.ofId(id)?.def : undefined;
  const record = target && lookupField(field, catalog)?.referenceTo?.includes(target.name) ? await scope.run.deps.records.get(scope.run.ctx, target.name, id as string, [target.nameField]) : null;
  return record && target ? { recordId: record.id, recordName: String(record.values[target.nameField] ?? '') } : { recordId: null, recordName: null };
}

export const lookupPart: ScreenPart = {
  extension: LOOKUP_COMPONENT, outputs: [{ name: 'recordId', label: 'Record ID' }, { name: 'recordName', label: 'Record Name' }],
  /** `My_Lookup.recordId` is an id that knows its object. */
  outputType: (field, name, { catalog }) => {
    if (name === 'recordName') return TEXT;
    if (name !== 'recordId') return null;
    const object = lookupField(field, catalog)?.referenceTo?.[0];
    return { type: 'reference', collection: false, ...(object && { object }) };
  },
  problems: (field, { catalog }) => {
    const [object, name] = [partInput(field, 'objectApiName')?.stringValue, partInput(field, 'fieldApiName')?.stringValue];
    if (!object) return [`${field.name}: choose an object.`];
    if (!name) return [`${field.name}: choose a field.`];
    if (!catalog.find(object)) return [`${field.name}: the object ${object} doesn't exist.`];
    return lookupField(field, catalog) ? [] : [`${field.name}: ${name} is not a lookup field of ${object}.`];
  },
  start: (field, scope) => chosen(field, scope, scope.given(partInput(field, 'recordId'))),
  /** Only the id counts. The name a browser sends along is not believed. */
  take: async (field, answer, scope) => {
    const outputs = await chosen(field, scope, answer['recordId']);
    return answer['recordId'] && !outputs['recordId'] ? { outputs, problem: 'Select an option from the list.' } : { outputs };
  },
  isEmpty: (outputs) => !outputs['recordId'],
};
