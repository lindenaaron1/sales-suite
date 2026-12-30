import type { FieldDef, Json, JsonObject } from '../../engine';
import { MOST_CONTROLLING_VALUES } from '../../engine';

export interface Choice { readonly value: string; readonly label: string }

const activeValues = (f: FieldDef): readonly Choice[] => (f.picklist ?? []).filter((p) => p.active !== false).map(({ value, label }) => ({ value, label }));

/** The columns of the matrix: a checkbox has two. */
export const controllingValues = (f: FieldDef): readonly Choice[] => (f.type === 'boolean' ? [{ value: 'unchecked', label: 'Unchecked' }, { value: 'checked', label: 'Checked' }] : activeValues(f));
export const dependentValues = activeValues;

const isWorkedOut = (f: FieldDef): boolean => f.formula !== undefined || f.rollup !== undefined;

/** Fields that can control another one: picklists of at least one and at most 300 values, and checkboxes. */
export const mayControl = (f: FieldDef): boolean => !isWorkedOut(f) && (f.type === 'boolean' || (f.type === 'picklist' && activeValues(f).length > 0 && activeValues(f).length <= MOST_CONTROLLING_VALUES));
/** Fields that can depend on another one: the object's own picklists, except those the program fills in itself. A field depends on one field at most. */
export const mayDepend = (f: FieldDef): boolean => f.custom === true && !f.locked && !f.usedByProgram && !f.controllingField && !isWorkedOut(f) && (f.type === 'picklist' || f.type === 'multipicklist');

export function choiceProblem(controlling: FieldDef | undefined, dependent: FieldDef | undefined, fields: readonly FieldDef[]): string | null {
  if (!controlling || !dependent) return 'Select a controlling field and a dependent field.';
  if (controlling.name === dependent.name) return 'A field can\'t control itself. Select two different fields.';
  const byName = new Map(fields.map((f) => [f.name, f]));
  for (let at: FieldDef | undefined = controlling, steps = 0; at?.controllingField && steps < 50; at = byName.get(at.controllingField), steps++) {
    if (at.controllingField === dependent.name) return `"${controlling.label}" depends on "${dependent.label}" already, so it can't control it as well.`;
  }
  return null;
}

/** For each value of the dependent field the controlling values it is offered for. */
export type Matrix = Readonly<Record<string, readonly string[]>>;

const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const valueSetOf = (body: JsonObject): JsonObject => (isObject(body['valueSet']) ? body['valueSet'] : {});

export function matrixOf(body: JsonObject): Matrix {
  const settings = valueSetOf(body)['valueSettings'];
  const matrix: Record<string, string[]> = {};
  for (const s of Array.isArray(settings) ? settings : []) {
    if (!isObject(s) || typeof s['valueName'] !== 'string') continue;
    const by = s['controllingFieldValue'];
    (matrix[s['valueName']] ??= []).push(...(Array.isArray(by) ? by : [by]).filter((v): v is string => typeof v === 'string'));
  }
  return matrix;
}

export const isIncluded = (matrix: Matrix, controlling: string, dependent: string): boolean => matrix[dependent]?.includes(controlling) ?? false;

export interface Cell { readonly controlling: string; readonly dependent: string }
/** "Include Values" and "Exclude Values" for the marked cells. */
export function withCells(matrix: Matrix, cells: readonly Cell[], included: boolean): Matrix {
  const next: Record<string, readonly string[]> = { ...matrix };
  for (const { controlling, dependent } of cells) {
    const others = (next[dependent] ?? []).filter((c) => c !== controlling);
    next[dependent] = included ? [...others, controlling] : others;
  }
  return next;
}

/** The field's design with its dependency. */
export function withDependency(body: JsonObject, controllingField: string, matrix: Matrix): JsonObject {
  const valueSettings = Object.entries(matrix).filter(([, by]) => by.length > 0).map(([valueName, by]) => ({ controllingFieldValue: [...by], valueName }));
  return { ...body, valueSet: { ...valueSetOf(body), controllingField, valueSettings } };
}

export function withoutDependency(body: JsonObject): JsonObject {
  const { controllingField: _c, valueSettings: _v, ...valueSet } = valueSetOf(body);
  return { ...body, valueSet };
}
