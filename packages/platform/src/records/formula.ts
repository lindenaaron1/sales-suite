/** The one place where records meet the formula engine (`../formula`). */
import type { FieldValue, RunContext } from '../contracts.js';
import {
  checkFormula, evaluateFormulaDetailed, planFormulaFields, type CompileContext, type ComputedFunction, type FormulaEnv, type FormulaError, type FormulaKind, type ResultType,
} from '../formula/index.js';
import { resolvePath, valueType, type FieldModel, type Model, type ObjectModel, type ValidationRule } from './model.js';
import type { PathReader } from './save/lookups.js';

export interface FormulaOptions {
  /** The locked functions that fields name in `computedBy`. */
  readonly computed?: Readonly<Record<string, ComputedFunction>>;
  /** `$Label` texts. */
  readonly labels?: Readonly<Record<string, string>>;
}

export type FormulaIssue = FormulaError;

export const CIRCLE = 'Formula cannot use another formula field that directly or indirectly refers to itself.';

export interface EnvChoice {
  readonly kind: FormulaKind;
  readonly blankAsZero?: boolean;
  readonly result?: { readonly type: ResultType; readonly scale?: number };
}

const FIELD_ENV: EnvChoice = { kind: 'formulaField' };

/** The engine remembers its work per environment object, so there is one for each use of an object in a model. */
const environments = new WeakMap<ObjectModel, Map<string, FormulaEnv>>();

export function formulaEnv(model: Model, object: ObjectModel, options: FormulaOptions, choice: EnvChoice = FIELD_ENV): FormulaEnv {
  const known = environments.get(object) ?? new Map<string, FormulaEnv>();
  environments.set(object, known);
  const key = `${choice.kind}|${choice.blankAsZero}|${choice.result?.type}|${choice.result?.scale}`;
  let env = known.get(key);
  if (!env) {
    env = {
      object: object.def.name, kind: choice.kind, blankAsZero: choice.blankAsZero ?? false, result: choice.result, computed: options.computed, labels: options.labels,
      field: (path) => fieldAt(model, object, choice.kind === 'flow' ? path.replace(/^\$Record\./i, '') : path),
    };
    known.set(key, env);
  }
  return env;
}

/** The field a path in a formula of this object leads to, also from `$User`. */
export function fieldAt(model: Model, object: ObjectModel, path: string): FieldModel | null {
  const user = /^\$User\.(.+)$/i.exec(path);
  const from = user ? model.find('User') : object;
  const rest = user ? user[1]! : path;
  if (!from || rest.startsWith('$')) return null;
  const field = resolvePath(model, from, rest)?.field;
  // `Owner` alone is the lookup, not a field.
  return field && field.name.toLowerCase() === rest.slice(rest.lastIndexOf('.') + 1).toLowerCase() ? field : null;
}

/** Several formula fields for one statement: the SQL of each, and the steps they share. */
export function compileFields(paths: readonly string[], env: FormulaEnv, context: CompileContext, alias: string): { readonly sql: ReadonlyMap<string, string>; readonly joins: string } {
  const plan = planFormulaFields(paths, env, context, alias);
  return { sql: new Map([...plan.fields].map(([path, f]) => [path, `(${f.sql})`])), joins: plan.joins };
}

export interface RuleValues {
  readonly values: PathReader;
  readonly prior: PathReader | null;
  readonly isNew: boolean;
}

/** True when the rule refuses the record; null when its formula cannot be used. */
export function evaluateRule(ctx: RunContext, model: Model, object: ObjectModel, rule: ValidationRule, options: FormulaOptions, record: RuleValues): boolean | null {
  try {
    const { value, error } = evaluateFormulaDetailed(rule.formula, formulaEnv(model, object, options, { kind: 'validationRule', result: { type: 'boolean' } }), {
      values: record.values, prior: record.prior ?? undefined, isNew: record.isNew, user: ctx.user, now: ctx.now, timeZone: ctx.user.timeZone,
    });
    return error ? null : value === true;
  } catch {
    return null;
  }
}

/** A field's default value formula. It may use $User and today's date, but no field of the record. */
export function evaluateDefault(ctx: RunContext, model: Model, object: ObjectModel, field: FieldModel, options: FormulaOptions): FieldValue {
  const type = field.type === 'picklist' || field.type === 'multipicklist' ? 'string' : valueType(field);
  const { value } = evaluateFormulaDetailed(field.defaultValueFormula!, formulaEnv(model, object, options, { kind: 'defaultValue', result: { type, scale: field.scale } }), {
    values: () => null, isNew: true, user: ctx.user, now: ctx.now, timeZone: ctx.user.timeZone,
  });
  return value;
}

export interface CheckChoice {
  readonly kind: FormulaKind;
  readonly type: ResultType;
  readonly scale?: number;
  readonly blankAsZero: boolean;
  /** The field the formula is for: it may not use itself. */
  readonly own?: string;
}

export function checkFormulaErrors(model: Model, object: ObjectModel, source: string, options: FormulaOptions, choice: CheckChoice): readonly FormulaIssue[] {
  if (source.trim() === '') return [{ message: 'Error: Enter a formula.', start: 0, end: 0, line: 1, column: 1 }];
  // A new environment: the formula may be of a design that is not saved, which must not be remembered.
  const env: FormulaEnv = { ...formulaEnv(model, object, options, { kind: choice.kind, blankAsZero: choice.blankAsZero }), result: { type: choice.type, scale: choice.scale } };
  const { errors, fields } = checkFormula(source, env, choice.type);
  if (errors.length > 0 || !choice.own) return errors;
  const itself = fields.find((f) => f.toLowerCase() === choice.own!.toLowerCase());
  return itself ? [{ message: `Error: ${CIRCLE}`, start: 0, end: source.length, line: 1, column: 1 }] : [];
}

/** The paths a formula field names itself, without what those use in turn. */
export function pathsOf(model: Model, object: ObjectModel, field: FieldModel, options: FormulaOptions): readonly string[] {
  return checkFormula(field.formula ?? '', formulaEnv(model, object, options)).fields;
}

export function checkSource(model: Model, object: ObjectModel, source: string, options: FormulaOptions, choice: CheckChoice): string[] {
  return checkFormulaErrors(model, object, source, options, choice).map((e) => e.message);
}
