import type { FieldType, FieldValue, FilterItem, JsonObject, LookupFilter } from '../../contracts.js';
import { comparedKind, sourcePath } from '../../field-rules.js';
import { flag, startsElsewhere } from '../model-fields.js';
import { resolvePath, targetsOf, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { condition, FilterError } from '../query/conditions.js';
import { applyLogic, LogicError } from '../query/logic.js';

/** The limits: criteria in one filter, and active required filters on one object. */
const MOST_CRITERIA = 10;
const MOST_REQUIRED = 5;
const WORDS = 255;

/** Why a filter can't be used on this field, or null. The filter is asked at every save, so one that can't be worked out would stop them all. */
export function filterProblem(model: Model, child: ObjectModel, filter: FilterItem): string | null {
  const found = filter.field ? resolvePath(model, child, filter.field) : null;
  if (!found || found.field.name.toLowerCase() !== filter.field.slice(filter.field.lastIndexOf('.') + 1).toLowerCase()) return `Choose a field of ${child.def.label} for each filter.`;
  try {
    condition({ sql: 'x', field: found.field }, filter, { now: new Date(), timeZone: 'UTC', param: () => 'x' });
    return null;
  } catch (error) {
    if (error instanceof FilterError) return error.message;
    throw error;
  }
}

export function lookupFilterProblems(model: Model, object: ObjectModel, field: FieldModel, body: JsonObject): string[] {
  const raw = body['lookupFilter'] as JsonObject | null | undefined;
  if (!raw || typeof raw !== 'object') return [];
  if (field.type !== 'reference') return ['Only a lookup can have a lookup filter.'];
  const target = targetsOf(model, field)[0];
  if (!target) return [];
  if (field.name === 'OwnerId' || (field.referenceTo ?? []).length !== 1) return ["This lookup can't have a filter: it can point at several kinds of records."];

  const problems: string[] = [];
  if (String(raw['errorMessage'] ?? '').length > WORDS) problems.push(`The error message of the lookup filter can have ${WORDS} characters at most.`);
  if (String(raw['infoMessage'] ?? '').length > WORDS) problems.push(`The text on the lookup window can have ${WORDS} characters at most.`);
  // An inactive filter may be half finished.
  if (!flag(raw['active']) || startsElsewhere(raw)) return problems;
  const filter = field.lookupFilter;
  if (!filter) return [...problems, 'Enter at least one criterion for the lookup filter.'];
  if (filter.items.length > MOST_CRITERIA) problems.push(`A lookup filter can have ${MOST_CRITERIA} criteria at most.`);
  problems.push(...criteriaProblems(model, object, target, filter));
  try {
    applyLogic(filter.logic, filter.items.map(() => 'true'));
  } catch (error) {
    if (!(error instanceof LogicError)) throw error;
    problems.push(`Lookup filter: ${error.message}`);
  }
  if (filter.optional) return problems;
  if (field.usedByProgram) problems.push("The program itself fills in this lookup, so its filter can only be optional: a required one could stop the program's own saves.");
  const required = object.fields.filter((f) => f !== field && f.lookupFilter && !f.lookupFilter.optional);
  if (required.length >= MOST_REQUIRED) problems.push(`An object can have ${MOST_REQUIRED} active required lookup filters at most.`);
  return problems;
}

/** What is wrong with the fields that a lookup's filter names, on the target and on the object that has the lookup. */
export function criteriaProblems(model: Model, object: ObjectModel, target: ObjectModel, { items }: LookupFilter): string[] {
  return items.flatMap(({ field: path, operator, value, valueField }) => {
    const wrong = filterProblem(model, target, valueField ? { field: path, operator: 'equals', value: null } : { field: path, operator, value })
      ?? (valueField ? comparedProblem(model, object, target, { field: path, operator, value: null }, valueField) : null);
    return wrong ? [`Lookup filter: ${wrong}`] : [];
  });
}

function comparedProblem(model: Model, object: ObjectModel, target: ObjectModel, item: FilterItem, valueField: string): string | null {
  const { field } = resolvePath(model, target, item.field)!;
  const path = sourcePath(valueField);
  const user = valueField.startsWith('$User.') ? valueField.slice(6) : null;
  const end = path !== null ? resolvePath(model, object, path)?.field
    : user !== null && !user.includes('.') ? model.find('User')?.byName.get(user.toLowerCase()) : undefined;
  if (!end) return `choose the field that "${field.label}" is compared with.`;
  if (valueType(end) === 'encryptedstring') return `"${end.label}" is encrypted and can't be compared.`;
  if (comparedKind(valueType(end)) !== comparedKind(valueType(field))) return `"${field.label}" and "${end.label}" are different kinds of fields, so they can't be compared.`;
  return filterProblem(model, target, { ...item, value: exampleOf(valueType(end)), literal: true });
}

/** A value such a field may have, to try the operator with: whether it can be used shows only with a value. */
function exampleOf(type: FieldType): FieldValue {
  if (type === 'date') return '2026-01-15';
  if (type === 'datetime') return '2026-01-15T15:00:00.000Z';
  return { number: 1, checkbox: true, time: '10:00:00.000' }[comparedKind(type)] ?? 'a';
}
