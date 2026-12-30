import { messages, typeLabel } from '../messages.js';
import { compareText } from '../text.js';
import { isReference, type CallNode, type Node } from '../nodes.js';
import type { Compiler } from '../compiler.js';
import { Decimal } from '../decimal.js';
import { both, either, sqlOf, truth, type Sql } from '../sql.js';
import type { StaticType, Value } from '../types.js';
import type { CallCheck, FunctionSpec } from './spec.js';

/** The type two results share; null when they do not go together. */
export function commonType(a: StaticType, b: StaticType): StaticType | null {
  if (a === 'any' || b === 'any') return 'any';
  if (a === 'null') return b;
  return b === 'null' || a === b ? a : null;
}

export function sameValue(a: Value, b: Value): boolean {
  if (a instanceof Decimal && b instanceof Decimal) return a.compare(b) === 0;
  return a === b;
}

export function compareValues(a: Exclude<Value, null>, b: Exclude<Value, null>): number {
  if (a instanceof Decimal) return a.compare(b as Decimal);
  if (typeof a === 'string') return compareText(a, b as string);
  return Number(a) - Number(b);
}

const AND: FunctionSpec = {
  name: 'AND', params: ['boolean'], rest: 'boolean', result: 'boolean',
  evaluateNode: (node, evaluator) => node.args.every((arg) => evaluator.isTrue(arg)),
  sqlNode: (node, compiler) => conditions(node.args, compiler, 'AND'),
};

const OR: FunctionSpec = {
  name: 'OR', params: ['boolean'], rest: 'boolean', result: 'boolean',
  evaluateNode: (node, evaluator) => node.args.some((arg) => evaluator.isTrue(arg)),
  sqlNode: (node, compiler) => conditions(node.args, compiler, 'OR'),
};

/**
 * A blank condition counts as false. The first argument that settles the answer ends the work, so an error in a later one
 * does not count.
 */
function conditions(args: readonly Node[], compiler: Compiler, word: 'AND' | 'OR'): Sql {
  const settles = word === 'AND' ? 'false' : 'true';
  const parts: { text: string; error: string | null }[] = [];
  for (const arg of args) {
    const sql = compiler.compile(arg);
    const text = truth(sql);
    if (text === settles && sql.error === null) {
      if (!parts.some((p) => p.error)) return compiler.constant(word === 'OR', 'boolean', true);
      parts.push({ text, error: null });
      break;
    }
    if (sql.known) continue;
    parts.push({ text, error: sql.error });
  }
  if (parts.length === 0) return compiler.constant(word === 'AND', 'boolean', true);

  let error: string | null = null;
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i]!;
    if (error !== null) {
      part.text = compiler.holdText(part.text);
      error = both(word === 'AND' ? part.text : `(NOT ${part.text})`, error);
    }
    error = either(part.error, error);
  }
  const text = parts.length === 1 ? parts[0]!.text : `(${parts.map((p) => p.text).join(` ${word} `)})`;
  return sqlOf('boolean', text, [], { notNull: true, error });
}

const NOT: FunctionSpec = {
  name: 'NOT', params: ['boolean'], result: 'boolean',
  // NOT of a blank condition stays blank, which then counts as false: NOT(Amount > 5) is false when Amount is blank.
  evaluate: ([value]) => (value === null ? null : value !== true),
  sql: ([value]) => sqlOf('boolean', `(NOT ${value!.text})`, [value!], { notNull: value!.notNull }),
};

const IF: FunctionSpec = {
  name: 'IF', result: 'any',
  check(call) {
    if (call.args.length !== 3) call.fail(messages.argCount(call.owner, 3, call.args.length));
    const [condition, yes, no] = call.args as [Node, Node, Node];
    call.need(condition, 'boolean');
    return commonType(yes.type, no.type)
      ?? call.fail(messages.argType(call.owner, typeLabel(yes.type), typeLabel(no.type)), no);
  },
  evaluateNode(node, evaluator) {
    const value = evaluator.evaluate(node.args[evaluator.isTrue(node.args[0]!) ? 1 : 2]!);
    return node.type === 'boolean' ? value === true : value;
  },
  sqlNode(node, compiler) {
    const condition = compiler.compile(node.args[0]!);
    const branch = (index: 1 | 2): Sql => {
      const sql = compiler.compileAs(node.args[index]!, node.type);
      return node.type === 'boolean' && !sql.notNull ? { ...sql, text: truth(sql), known: undefined, notNull: true } : sql;
    };
    if (condition.known) return branch(condition.known.value === true ? 1 : 2);
    const yes = branch(1);
    const no = branch(2);
    const test = yes.error || no.error ? compiler.holdText(truth(condition)) : condition.text;
    const text = `CASE WHEN ${test} THEN ${yes.text} ELSE ${no.text} END`;
    const error = either(condition.error, both(test, yes.error), both(`(NOT ${test})`, no.error));
    return { ...sqlOf(node.type, `(${text})`, [yes, no], { notNull: yes.notNull && no.notNull }), error };
  },
};

const CASE: FunctionSpec = {
  name: 'CASE', result: 'any', picklists: ['picklist'],
  check(call) {
    const { args } = call;
    if (args.length < 4 || args.length % 2 !== 0) {
      call.fail(messages.argCount(call.owner, Math.max(4, args.length - (args.length % 2)), args.length));
    }
    const refuse = (arg: Node): void => {
      if (arg.type === 'boolean') call.fail(messages.argKind(call.owner), arg);
    };
    refuse(args[0]!);
    let compared = args[0]!.type;
    let result: StaticType = 'null';
    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i]!;
      const isValue = i % 2 === 1 && i < args.length - 1;
      refuse(arg);
      if (isValue && compared === 'picklist') {
        call.need(arg, 'literal');
      } else if (isValue) {
        compared = commonType(compared, arg.type) ?? wrongType(call, compared, arg);
      } else {
        result = commonType(result, arg.type) ?? wrongType(call, result, arg);
      }
    }
    return result;
  },
  evaluateNode(node, evaluator) {
    // Every argument is worked out first, so an error anywhere in the CASE counts.
    const { args } = node;
    const worked = args.map((arg) => (arg.canFail ? evaluator.evaluate(arg) : undefined));
    const valueOf = (index: number): Value => {
      const known = worked[index];
      return known === undefined ? evaluator.evaluate(args[index]!) : known;
    };
    const value = valueOf(0);
    for (let i = 1; i < args.length - 1; i += 2) {
      if (sameValue(value, valueOf(i)) && (value !== null || comparesText(node))) return valueOf(i + 1);
    }
    return valueOf(args.length - 1);
  },
  sqlNode(node, compiler) {
    const { args } = node;
    const asText = comparesText(node);
    const comparedType = args.find((arg, i) => (i === 0 || i % 2 === 1) && i < args.length - 1 && arg.type !== 'null')?.type ?? 'text';
    const isResult = (index: number): boolean => index === args.length - 1 || (index > 0 && index % 2 === 0);
    // Each argument is compiled once: twice at every level would double the work with each CASE inside another.
    const compiled = new Map<number, Sql>();
    const sqlAt = (index: number): Sql => {
      const sql = compiled.get(index) ?? compiler.compileAs(args[index]!, isResult(index) ? node.type : comparedType);
      compiled.set(index, sql);
      return sql;
    };
    const value = sqlAt(0);
    const error = either(...args.map((arg, i) => (arg.canFail ? sqlAt(i).error : null)));

    const branches: { when: Sql; then: Sql }[] = [];
    let otherwise: Sql | null = null;
    for (let i = 1; i < args.length - 1 && !otherwise; i += 2) {
      const when = sqlAt(i);
      const never = when.known && when.known.value === null && !asText;
      if (never) continue;
      if (value.known && when.known) {
        const matches = sameValue(value.known.value, when.known.value) && (value.known.value !== null || asText);
        if (matches) otherwise = sqlAt(i + 1);
        continue;
      }
      branches.push({ when, then: sqlAt(i + 1) });
    }
    otherwise ??= sqlAt(args.length - 1);
    if (branches.length === 0) return { ...otherwise, error };

    const blankMatches = asText && branches.some((b) => !b.when.notNull);
    const shown = (sql: Sql): string => (blankMatches && !sql.notNull ? `COALESCE(${sql.text}, '')` : sql.text);
    const lines = branches.map((b) => ` WHEN ${shown(b.when)} THEN ${b.then.text}`).join('');
    const results = [...branches.map((b) => b.then), otherwise];
    return {
      ...sqlOf(node.type, `(CASE ${shown(value)}${lines} ELSE ${otherwise.text} END)`, results, {
        notNull: results.every((r) => r.notNull),
      }),
      error,
    };
  },
};

function wrongType(call: CallCheck, expected: StaticType, arg: Node): never {
  return call.fail(messages.argType(call.owner, typeLabel(expected), typeLabel(arg.type)), arg);
}

function comparesText(node: CallNode): boolean {
  return node.args.some(
    (arg, i) => (i === 0 || (i % 2 === 1 && i < node.args.length - 1)) && (arg.type === 'text' || arg.type === 'picklist'),
  );
}

function refuseBoolean(call: CallCheck): void {
  if (call.args[0]?.type === 'boolean') call.fail(messages.argKind(call.owner), call.args[0]);
}

const isBlank = {
  params: ['any'], result: 'boolean', picklists: ['picklist', 'multipicklist'],
  check(call: CallCheck): StaticType {
    refuseBoolean(call);
    return 'boolean';
  },
} as const;

const blankTest = (value: Sql): Sql =>
  sqlOf('boolean', value.notNull ? 'false' : `(${value.text} IS NULL)`, [value], { notNull: true });

const ISBLANK: FunctionSpec = {
  name: 'ISBLANK', ...isBlank,
  evaluate: ([value]) => value === null,
  sql: ([value]) => blankTest(value!),
};

/** Text is never null, so ISNULL of text is always false and NULLVALUE of text changes nothing. */
const ISNULL: FunctionSpec = {
  name: 'ISNULL', ...isBlank,
  evaluate: ([value], _, node) => node.args[0]!.type !== 'text' && value === null,
  sql: ([value]) => (value!.type === 'text' ? sqlOf('boolean', 'false', [value!], { notNull: true }) : blankTest(value!)),
};

const substitute = {
  params: ['any', 'any'], result: 'any', nullAs: (node: CallNode) => node.type,
  check(call: CallCheck): StaticType {
    refuseBoolean(call);
    const [value, other] = call.args as [Node, Node];
    return commonType(value.type, other.type)
      ?? call.fail(messages.argType(call.owner, typeLabel(value.type), typeLabel(other.type)), other);
  },
} as const;

function firstPresent(args: readonly Sql[], _: Compiler, node: CallNode): Sql {
  const [value, other] = args as [Sql, Sql];
  const error = either(value.error, other.error);
  if (value.known) return { ...(value.known.value === null ? other : value), error };
  if (value.notNull) return { ...value, error };
  return sqlOf(node.type, `COALESCE(${value.text}, ${other.text})`, [value, other], { notNull: other.notNull });
}

const BLANKVALUE: FunctionSpec = {
  name: 'BLANKVALUE', ...substitute,
  evaluate: ([value, other]) => value ?? other!,
  sql: firstPresent,
};

const NULLVALUE: FunctionSpec = {
  name: 'NULLVALUE', ...substitute,
  evaluate: ([value, other], _, node) => (node.type === 'text' ? value! : value ?? other!),
  sql(args, compiler, node) {
    if (node.type !== 'text') return firstPresent(args, compiler, node);
    const [value, other] = args as [Sql, Sql];
    return { ...value, error: either(value.error, other.error) };
  },
};

/** The field that PRIORVALUE and ISCHANGED look at: a field of the record itself, not of a related one. */
function ownField(call: CallCheck): StaticType {
  const arg = call.args[0]!;
  if (arg.type === 'any') return 'any';
  if (!isReference(arg) || arg.kind === 'global') call.fail(messages.argKind(call.owner), arg);
  const path = (arg as { path: string }).path.replace(/^\$Record\./i, '');
  if (path.includes('.')) call.fail(messages.noFieldForFunction(call.owner, path), arg);
  return arg.type;
}

const PRIORVALUE: FunctionSpec = {
  name: 'PRIORVALUE', params: ['any'], result: 'any', picklists: ['picklist', 'multipicklist'], only: 'change',
  check: ownField,
  // A record that is being created has no earlier values: the function then gives the current one.
  evaluateNode: (node, evaluator) => (evaluator.prior() ?? evaluator).evaluate(node.args[0]!),
};

const ISCHANGED: FunctionSpec = {
  name: 'ISCHANGED', params: ['any'], result: 'boolean', picklists: ['picklist', 'multipicklist'], only: 'change',
  check(call) {
    ownField(call);
    return 'boolean';
  },
  evaluateNode(node, evaluator) {
    const prior = evaluator.prior();
    if (!prior) return false;
    const plain = (value: Value): Value => (typeof value === 'string' ? value.replaceAll('\r\n', '\n') : value);
    return !sameValue(plain(prior.evaluate(node.args[0]!)), plain(evaluator.evaluate(node.args[0]!)));
  },
};

const ISNEW: FunctionSpec = {
  name: 'ISNEW', params: [], result: 'boolean', only: 'change',
  evaluate: (_, evaluator) => evaluator.context.isNew === true,
};

const ISCLONE: FunctionSpec = {
  name: 'ISCLONE', params: [], result: 'boolean', only: 'change',
  evaluate: (_, evaluator) => evaluator.context.isClone === true,
};

export const LOGICAL = [
  AND, BLANKVALUE, CASE, IF, ISBLANK, ISCLONE, ISNEW, ISNULL, NOT, NULLVALUE, OR, PRIORVALUE, ISCHANGED,
];
