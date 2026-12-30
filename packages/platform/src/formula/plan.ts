import type { FieldType } from '../contracts.js';
import { bindAst, bindField, bindFormula, type Bound } from './bind.js';
import { Compiler } from './compiler.js';
import { layOut, stepToSql, stepsToSql, type Layout, type Step } from './layout.js';
import { resultFieldType } from './resolve.js';
import { FormulaCompileError, type Ast, type CompileContext, type FormulaEnv, type ResultType } from './types.js';
import { resultForm, type ResultForm } from './values.js';

export interface PlannedField {
  /** The finished value, in the field's own form; null when it is #Error!. */
  readonly sql: string;
  /** True when the page shows #Error!; null when that cannot happen. */
  readonly error: string | null;
  readonly type: Exclude<FieldType, 'formula' | 'rollup'>;
  /** The value is HTML that the engine made and escaped. */
  readonly html: boolean;
}

export interface FormulaPlan {
  readonly fields: ReadonlyMap<string, PlannedField>;
  /** Each step needs only the record and the steps before it. */
  readonly steps: readonly Step[];
  /** The steps as SQL, to put after the FROM clause and its joins; '' when there are none. */
  readonly joins: string;
}

/**
 * Compiles several formula fields for one query, and works out what they share once per record. Without this, a formula
 * that uses another one in ten places would repeat it ten times, and so on down the line.
 *
 * @param alias The steps are named `fx1`, `fx2`...; give another word when that name is taken in the query.
 */
export function planFormulaFields(
  paths: readonly string[], env: FormulaEnv, context: CompileContext, alias = 'fx',
): FormulaPlan {
  const compiler = new Compiler(env, context);
  const unique = [...new Set(paths)];
  const compiled = unique.map((path) => {
    const { node } = usable(bindField(path, env));
    const def = env.field(path);
    return { ...compiler.root(node, def ? resultForm(def) : {}), type: def ? resultFieldType(def) : 'string' as const, html: node.html };
  });
  const texts = compiled.flatMap((c) => (c.error === null ? [c.text] : [c.text, c.error]));
  const { roots, steps } = finished(layOut(texts, compiler.shared, alias), compiler);

  const fields = new Map<string, PlannedField>();
  let at = 0;
  compiled.forEach(({ error, type, html }, i) => {
    const sql = roots[at++]!;
    fields.set(unique[i]!, { sql, error: error === null ? null : roots[at++]!, type, html });
  });
  return { fields, steps, joins: stepsToSql(steps) };
}

/** One formula as one PostgreSQL expression. Several fields in one query are better off with `planFormulaFields`. */
export function compileFormula(source: string | Ast, env: FormulaEnv, context: CompileContext): string {
  const bound = usable(typeof source === 'string' ? bindFormula(source, env) : bindAst(source, env));
  return single(bound, env, context, givenForm(env));
}

/** One field of the environment as one expression, in the field's own scale. */
export function compileFormulaField(path: string, env: FormulaEnv, context: CompileContext): string {
  const def = env.field(path);
  return single(usable(bindField(path, env)), env, context, def ? resultForm(def) : {});
}

function single(bound: Bound, env: FormulaEnv, context: CompileContext, form: ResultForm): string {
  const compiler = new Compiler(env, context);
  const { roots: [sql], steps } = finished(layOut([compiler.root(bound.node, form).text], compiler.shared, 'fx'), compiler);
  if (steps.length === 0) return `(${sql!})`;
  return `(SELECT ${sql!} FROM ${stepToSql(steps[0]!)}${stepsToSql(steps.slice(1))})`;
}

function finished({ roots, steps }: Layout, compiler: Compiler): Layout {
  return {
    roots: roots.map((sql) => compiler.withParams(sql)),
    steps: steps.map((step) => ({
      ...step, columns: step.columns.map((column) => ({ ...column, sql: compiler.withParams(column.sql) })),
    })),
  };
}

export function givenForm(env: FormulaEnv): ResultForm {
  return { scale: env.result?.scale, percent: env.result?.type === ('percent' satisfies ResultType) };
}

/** Stops a formula that has errors before it is used. */
export function usable(bound: Bound): Bound {
  if (bound.errors.length > 0) throw new FormulaCompileError(bound.errors);
  return bound;
}
