import type { Evaluator } from '../evaluate.js';
import type { CallNode, Node } from '../nodes.js';
import type { Compiler } from '../compiler.js';
import type { Sql } from '../sql.js';
import type { FormulaKind, StaticType, Value } from '../types.js';

export type FunctionCategory = 'Date & Time' | 'Logical' | 'Math' | 'Text' | 'Advanced';

/** `literal` is text typed into the formula itself. */
export type ParamType = StaticType | 'literal';

export interface CallCheck {
  readonly owner: string;
  readonly args: readonly Node[];
  readonly kind: FormulaKind | undefined;
  /** Both stop the check of this call; the error is placed at `at`, or at the whole call. */
  fail(message: string, at?: Node): never;
  /** Fails unless the argument has one of these types (null fits everywhere). */
  need(arg: Node, ...types: ParamType[]): void;
}

/**
 * One function or operator: its type rule, its value for one record, and the same thing in SQL. The two forms sit side
 * by side because they must always give the same answer.
 */
export interface FunctionSpec {
  readonly name: string;
  readonly params?: readonly ParamType[];
  /** How many of `params`, from the end, may be left out. */
  readonly optional?: number;
  /** The type of any number of further arguments. */
  readonly rest?: ParamType;
  readonly result: StaticType;
  /** For rules that `params` cannot say; returns the result type. */
  check?(call: CallCheck): StaticType;
  /** Picklist types that the first argument may have. */
  readonly picklists?: readonly ('picklist' | 'multipicklist')[];
  /**
   * `change`: about the save itself (ISNEW, PRIORVALUE); `output`: encoders for links and pages, and REGEX. Neither
   * is allowed in formula fields, and they have no SQL form.
   */
  readonly only?: 'change' | 'output';
  /** Can end in #Error! by itself, whatever its arguments do. */
  readonly canFail?: boolean | ((args: readonly Node[]) => boolean);
  readonly html?: boolean;

  /** Exactly one of these two: the second decides itself which arguments it works out. */
  evaluate?(args: readonly Value[], evaluator: Evaluator, node: CallNode): Value;
  evaluateNode?(node: CallNode, evaluator: Evaluator): Value;

  /** The type a bare NULL takes in this place, where `params` does not say. */
  nullAs?(node: CallNode, index: number): StaticType;
  sql?(args: readonly Sql[], compiler: Compiler, node: CallNode): Sql;
  sqlNode?(node: CallNode, compiler: Compiler): Sql;
}
