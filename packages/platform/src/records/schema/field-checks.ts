import type { FieldType, JsonObject } from '../../contracts.js';
import { MOST_CONTROLLING_VALUES } from '../../field-rules.js';
import { autoNumberProblem } from '../autonumber.js';
import { checkSource, CIRCLE, pathsOf, type FormulaOptions } from '../formula.js';
import { fieldType } from '../model-fields.js';
import { resolvePath, targetsOf, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { filterProblem, lookupFilterProblems } from './lookup-filter-checks.js';

/** The rule for API names, without the `__c`. */
export function apiNameProblem(name: string, suffix: string): string | null {
  const base = suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
  if (suffix && base === name) return `The API name of a custom one ends with ${suffix}.`;
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(base) || base.includes('__') || base.endsWith('_')) {
    return 'The API name can only contain underscores and alphanumeric characters. It must be unique, begin with a letter, not include spaces, not end with an underscore, and not contain two consecutive underscores.';
  }
  return base.length > 40 ? 'The API name can have 40 characters at most.' : null;
}

const NEEDS_LENGTH: Partial<Record<FieldType, readonly [number, number]>> = { string: [1, 255], encryptedstring: [1, 175], longtextarea: [256, 131_072], richtext: [256, 131_072] };

/** Everything wrong with one field's design, in plain words. An empty list means it can be saved. */
export function fieldProblems(model: Model, object: ObjectModel, field: FieldModel, body: JsonObject, options: FormulaOptions): string[] {
  const problems: string[] = [];
  const say = (problem: string | null | false | undefined): void => { if (problem) problems.push(problem); };
  if (field.custom) say(apiNameProblem(field.name, '__c'));
  say(field.label.trim() === '' && 'Give the field a label.');
  say(field.label.length > 40 && field.custom && 'The label can have 40 characters at most.');
  if (typeof body['type'] === 'string' && !fieldType(body['type'])) return [...problems, `There is no field type "${body['type']}".`];
  say((field.helpText ?? '').length > 510 && 'The help text can have 510 characters at most.');
  say((field.description ?? '').length > 1000 && 'The description can have 1,000 characters at most.');

  const length = NEEDS_LENGTH[field.type];
  if (length && field.custom) {
    const given = field.length ?? (field.type === 'longtextarea' || field.type === 'richtext' ? 32_768 : 0);
    say((given < length[0] || given > length[1]) && `The length must be between ${length[0].toLocaleString('en-US')} and ${length[1].toLocaleString('en-US')}.`);
  }
  if (['currency', 'double', 'percent'].includes(valueType(field))) {
    const [precision, scale] = [field.precision ?? 18, field.scale ?? 0];
    say((precision < 1 || precision > 18) && 'A number can have 18 digits at most, decimal places included.');
    say((scale < 0 || scale > 17 || scale > precision) && 'Check the number of decimal places.');
  }
  if (field.type === 'autonumber') say(autoNumberProblem(field.displayFormat ?? object.def.nameAutoNumberFormat ?? ''));
  if (field.type === 'picklist' || field.type === 'multipicklist') {
    say(picklistProblem(field));
    say(dependencyProblem(object, field));
  }
  for (const problem of lookupFilterProblems(model, object, field, body)) say(problem);
  if (field.type === 'reference') {
    say((field.referenceTo ?? []).length === 0 && 'Choose the object that the lookup is related to.');
    say((field.referenceTo ?? []).length > 0 && targetsOf(model, field).length === 0 && `There is no object named "${field.referenceTo!.join(', ')}".`);
    say(field.required === true && field.deleteConstraint === 'SetNull' && "A required lookup can't be cleared when the record it points at is deleted. Choose \"Don't allow deletion\".");
  }
  say(field.unique && !['string', 'email', 'double', 'int', 'reference'].includes(field.type) && 'Only text, e-mail and number fields can be unique.');
  say(field.externalId && !['string', 'email', 'double', 'int', 'autonumber', 'reference'].includes(field.type) && 'Only text, e-mail, number and auto-number fields can be an external ID.');
  for (const error of formulaProblems(model, object, field, options)) say(error);
  if (field.type === 'rollup') say(rollupProblem(model, object, field));
  // The formula engine sees a circle of formulas itself, but takes a roll-up for a plain field.
  if (problems.length === 0) say(comesBack(model, object, field, options) && CIRCLE);
  return problems;
}

/** Whether a formula or a roll-up needs its own value, through any number of other formulas and roll-ups. */
function comesBack(model: Model, object: ObjectModel, field: FieldModel, options: FormulaOptions): boolean {
  const seen = new Set<FieldModel>();
  const needs = (from: ObjectModel, of: FieldModel): boolean => {
    const { rollup } = of;
    const on = rollup ? model.find(rollup.childObject) : from;
    if (!on || (!rollup && of.type !== 'formula')) return false;
    const paths = rollup ? [...rollup.summarizedField ? [rollup.summarizedField] : [], ...(rollup.filters ?? []).map((f) => f.field)] : pathsOf(model, from, of, options);
    return paths.some((path) => {
      const end = path.startsWith('$') ? null : resolvePath(model, on, path);
      if (!end) return false;
      if (end.object.def.name === object.def.name && end.field.name === field.name) return true;
      if (seen.has(end.field)) return false;
      seen.add(end.field);
      return needs(end.object, end.field);
    });
  };
  return needs(object, field);
}

function formulaProblems(model: Model, object: ObjectModel, field: FieldModel, options: FormulaOptions): string[] {
  if (field.type === 'formula') {
    return checkSource(model, object, field.formula ?? '', options, { kind: 'formulaField', type: valueType(field), scale: field.scale, blankAsZero: field.blankAsZero ?? false, own: field.name });
  }
  if (!field.defaultValueFormula) return [];
  const type = field.type === 'picklist' || field.type === 'multipicklist' ? 'string' : valueType(field);
  return checkSource(model, object, field.defaultValueFormula, options, { kind: 'defaultValue', type, scale: field.scale, blankAsZero: false }).map((e) => `Default value: ${e}`);
}

function picklistProblem(field: FieldModel): string | null {
  const values = field.picklist ?? [];
  if (values.length === 0) return 'Enter at least one picklist value.';
  if (values.length > 1000) return 'A picklist can have 1,000 values at most.';
  const seen = new Set<string>();
  for (const { value } of values) {
    if (value.trim() === '' || value.length > 255) return 'Each picklist value needs 1 to 255 characters.';
    if (field.type === 'multipicklist' && value.includes(';')) return `A value of a multi-select picklist can't contain a semicolon: "${value}".`;
    if (seen.has(value.toLowerCase())) return `The picklist has "${value}" twice.`;
    seen.add(value.toLowerCase());
  }
  return null;
}

/** The rules for a picklist that depends on another field. */
function dependencyProblem(object: ObjectModel, field: FieldModel): string | null {
  const name = field.controllingField;
  if (!name) return null;
  if (!field.custom) return "A standard picklist can't depend on another field.";
  if (field.usedByProgram) return "The program itself fills in this picklist, so it can't depend on another field. It can control one.";
  const controlling = object.byName.get(name.toLowerCase());
  if (!controlling || (controlling.type !== 'picklist' && controlling.type !== 'boolean') || controlling === field) return 'The controlling field must be a picklist or a checkbox of the same object.';
  if ((controlling.picklist ?? []).filter((p) => p.active !== false).length > MOST_CONTROLLING_VALUES) return `A controlling picklist can have ${MOST_CONTROLLING_VALUES} values at most.`;
  for (let at: FieldModel | undefined = controlling, steps = 0; at?.controllingField && steps < 50; at = object.byName.get(at.controllingField.toLowerCase()), steps++) {
    if (at.controllingField.toLowerCase() === field.name.toLowerCase()) return `"${controlling.label}" depends on "${field.label}" already, so it can't control it as well.`;
  }
  return null;
}

function rollupProblem(model: Model, object: ObjectModel, field: FieldModel): string | null {
  const { childObject, childField, operation, summarizedField, filters = [] } = field.rollup!;
  const child = model.find(childObject);
  const lookup = child?.byName.get(childField.toLowerCase());
  if (!child || lookup?.type !== 'reference' || !lookup.referenceTo?.some((o) => o.toLowerCase() === object.def.name.toLowerCase())) {
    return 'Choose the related object to summarize: it needs a lookup to this object.';
  }
  for (const filter of filters) {
    const wrong = filterProblem(model, child, filter);
    if (wrong) return wrong;
  }
  if (operation === 'count') return null;
  if (!['sum', 'min', 'max'].includes(operation)) return 'Choose COUNT, SUM, MIN or MAX.';
  const over = summarizedField ? child.byName.get(summarizedField.toLowerCase()) : undefined;
  if (!over) return 'Choose the field to aggregate.';
  const allowed = operation === 'sum' ? ['currency', 'double', 'int', 'percent'] : ['currency', 'double', 'int', 'percent', 'date', 'datetime'];
  return allowed.includes(valueType(over)) ? null : `${operation.toUpperCase()} can't be used on ${over.label}.`;
}
