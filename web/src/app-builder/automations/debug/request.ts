import type { FieldValue, JsonObject } from '../../engine';
import { flowType, isObject, nameOf, objects, startOf, text } from '../model/body';

/** What a person chose in the Debug panel. */
export interface DebugChoices {
  /** Input variables; one that was left blank is absent. */
  readonly inputs: { readonly [name: string]: FieldValue };
  readonly recordId: string | null;
  /** The record is created or updated in this run. */
  readonly as: 'created' | 'updated';
  readonly values: readonly { readonly field: string; readonly value: FieldValue | undefined }[];
  /** A scheduled path in place of the immediate one. */
  readonly path: string | null;
  readonly skipEntryConditions: boolean;
  readonly rollback: boolean;
}
export const FIRST_CHOICES: DebugChoices = { inputs: {}, recordId: null, as: 'updated', values: [], path: null, skipEntryConditions: false, rollback: true };

export interface DebugInput { readonly name: string; readonly type: string; readonly usual: string; readonly can: boolean }
/** The flow's input variables. Collections and records can't be given a value here. */
export const inputsOf = (body: JsonObject): readonly DebugInput[] => objects(body['variables']).filter((v) => v['isInput'] === true).map((v) => {
  const [usual] = isObject(v['value']) ? Object.values(v['value']) : [];
  return { name: nameOf(v), type: text(v['dataType']), usual: usual === undefined || usual === null ? '' : String(usual), can: v['isCollection'] !== true && v['dataType'] !== 'SObject' && v['dataType'] !== 'Apex' };
});

export const takesRecord = (body: JsonObject): boolean => flowType(body) === 'record' || text(startOf(body)['object']) !== '';
/** `created` is the only way for a flow that starts when a record is created, and so on. */
export const waysOf = (body: JsonObject): readonly DebugChoices['as'][] => {
  const on = startOf(body)['recordTriggerType'];
  return on === 'Create' ? ['created'] : on === 'CreateAndUpdate' ? ['updated', 'created'] : ['updated'];
};
export const ASYNC_PATH = 'AsyncAfterCommit';
export const pathsOf = (body: JsonObject): readonly { readonly value: string; readonly label: string }[] =>
  objects(startOf(body)['scheduledPaths']).map((p) => (p['pathType'] === ASYNC_PATH ? { value: ASYNC_PATH, label: 'Run Asynchronously' } : { value: nameOf(p), label: text(p['label']) || nameOf(p) }));

/** Why Run can't be pressed yet. */
export function missingChoice(body: JsonObject, { recordId, rollback }: DebugChoices, as: DebugChoices['as']): string | null {
  if (!takesRecord(body)) return null;
  if (as === 'created') return rollback ? null : 'Only Debug in rollback mode can run the automation as if a record is created.';
  return recordId ? null : 'Choose a record.';
}

interface Flow { readonly name: string; readonly label: string; readonly body: JsonObject; /** Null: as it is on the canvas. */ readonly version: number | null }
export function requestOf({ name, label, body, version }: Flow, c: DebugChoices, as: DebugChoices['as']): JsonObject {
  const values = Object.fromEntries(c.values.filter((v) => v.field && v.value !== undefined).map((v) => [v.field, v.value!]));
  return {
    name, ...(version === null ? { label, body } : { version }), inputs: c.inputs as JsonObject, rollback: c.rollback,
    ...(takesRecord(body) && { record: { ...(as === 'updated' && c.recordId && { id: c.recordId }), values: values as JsonObject }, skipEntryConditions: c.skipEntryConditions, ...(c.path && { path: c.path }) }),
  };
}
