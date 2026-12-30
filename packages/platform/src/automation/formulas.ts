import type { FieldValue } from '../contracts.js';
import { checkFormula, evaluateFormulaDetailed, FormulaCompileError, type EvaluationContext, type FormulaEnv, type ResultType } from '../formula/index.js';
import { roundTo } from './values.js';

/** The one place where automations meet the formula engine. */

export class FormulaFault extends Error {}

export function formulaErrors(expression: string, env: FormulaEnv, expected?: ResultType): readonly string[] {
  return checkFormula(expression, env, expected).errors.map((e) => e.message);
}

export function runFormula(expression: string, env: FormulaEnv, context: EvaluationContext, scale?: number | null): FieldValue {
  try {
    const { value, error } = evaluateFormulaDetailed(expression, env, context);
    if (error) throw new FormulaFault(`The formula "${expression.slice(0, 100)}" can't be worked out.`);
    return typeof value === 'number' ? roundTo(value, scale ?? undefined) : value;
  } catch (error) {
    if (error instanceof FormulaCompileError) throw new FormulaFault(error.message);
    throw error;
  }
}
