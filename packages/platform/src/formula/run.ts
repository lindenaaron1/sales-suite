import type { FieldValue } from '../contracts.js';
import { bindAst, bindField, bindFormula, type Bound } from './bind.js';
import { Evaluator } from './evaluate.js';
import { markupToHtml } from './markup.js';
import { givenForm, usable } from './plan.js';
import { FormulaRuntimeError, type Ast, type EvaluationContext, type FormulaEnv } from './types.js';
import { resultForm, toFieldValue, type ResultForm } from './values.js';

export interface FormulaResult {
  readonly value: FieldValue;
  /** The page shows #Error! here; `value` is then null. */
  readonly error: boolean;
}

/** The value of a formula for one record. A formula that fails (a division by zero) gives null. */
export function evaluateFormula(source: string | Ast, env: FormulaEnv, context: EvaluationContext): FieldValue {
  return evaluateFormulaDetailed(source, env, context).value;
}

/** The same, telling a failure from a blank. */
export function evaluateFormulaDetailed(source: string | Ast, env: FormulaEnv, context: EvaluationContext): FormulaResult {
  const bound = usable(typeof source === 'string' ? bindFormula(source, env) : bindAst(source, env));
  return evaluate(bound, new Evaluator(env, context, bound.node.html), givenForm(env));
}

/** Several fields of one record, each in its own scale. What they share is worked out once. */
export function evaluateFormulaFields(
  paths: readonly string[], env: FormulaEnv, context: EvaluationContext,
): Map<string, FormulaResult> {
  const evaluators = { html: new Evaluator(env, context, true), plain: new Evaluator(env, context, false) };
  return new Map(paths.map((path) => {
    const bound = usable(bindField(path, env));
    const def = env.field(path);
    return [path, evaluate(bound, bound.node.html ? evaluators.html : evaluators.plain, def ? resultForm(def) : {})];
  }));
}

function evaluate({ node }: Bound, evaluator: Evaluator, form: ResultForm): FormulaResult {
  try {
    const value = evaluator.evaluate(node);
    return { value: toFieldValue(node.html && node.type === 'text' && value !== null ? markupToHtml(value as string) : value, node.type, form), error: false };
  } catch (error) {
    if (!(error instanceof FormulaRuntimeError)) throw error;
    return { value: null, error: true };
  }
}
