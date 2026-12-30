import type { FieldType } from '../contracts.js';
import { bindFormula } from './bind.js';
import { MAX_FORMULA_LENGTH } from './limits.js';
import { errorAt, messages, typeLabel } from './messages.js';
import { staticType } from './resolve.js';
import type { FormulaEnv, FormulaError, ResultType, StaticType } from './types.js';

export interface FormulaCheck {
  /** Null when the formula has errors. */
  readonly type: ResultType | null;
  /** In the order found. */
  readonly errors: readonly FormulaError[];
  /** The paths written in the formula, without what its formula fields use in turn. */
  readonly fields: string[];
  readonly functions: string[];
}

const RESULT_TYPES: Record<StaticType, ResultType> = {
  number: 'double', text: 'string', date: 'date', datetime: 'datetime', time: 'time', boolean: 'boolean',
  picklist: 'string', multipicklist: 'string', location: 'location', null: 'string', any: 'string',
};

/** Check Syntax: everything that is wrong with a formula. */
export function checkFormula(source: string, env: FormulaEnv, expected?: ResultType): FormulaCheck {
  const { node, errors: found, fields, functions } = bindFormula(source, env);
  const errors = [...found];
  if (source.length > MAX_FORMULA_LENGTH) {
    errors.push(errorAt(source, messages.tooLong(source.length, MAX_FORMULA_LENGTH), 0, source.length));
  }
  if (expected && errors.length === 0 && node.type !== 'null' && node.type !== 'any') {
    const wanted = expectedType(expected);
    if (wanted !== node.type) {
      errors.push(errorAt(source, messages.resultType(typeLabel(wanted), typeLabel(node.type)), 0, source.length));
    }
  }
  const type = expected && node.type === 'null' ? expected : RESULT_TYPES[node.type];
  return { type: errors.length > 0 ? null : type, errors, fields: [...fields], functions: [...functions] };
}

function expectedType(expected: Exclude<FieldType, 'formula' | 'rollup'>): StaticType {
  const type = staticType(expected, undefined);
  return typeof type === 'object' || type === 'picklist' || type === 'multipicklist' ? 'text' : type;
}
