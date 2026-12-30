import { DAY_MS, clampDay, clampInstant, modulo } from '../datetime.js';
import { Decimal } from '../decimal.js';
import { messages, typeLabel } from '../messages.js';
import type { CallNode, Node } from '../nodes.js';
import { sqlOf, sqlText, truth, type Sql } from '../sql.js';
import type { StaticType, Value } from '../types.js';
import { addDaysSql, addMsSql, addSecondsSql, daysBetweenSql } from './datetime.js';
import { commonType, compareValues, sameValue } from './logical.js';
import { DIVIDE, MULTIPLY, POWER, present } from './math.js';
import type { CallCheck, FunctionSpec } from './spec.js';

const SECONDS_PER_DAY = Decimal.from(86_400);
const DAY = Decimal.from(DAY_MS);

const isMoment = (type: StaticType): boolean => type === 'date' || type === 'datetime' || type === 'time';

/** Text joins; numbers add; a date/time takes days, a time takes milliseconds; two of one kind can only be subtracted. */
function sumType(call: CallCheck, minus: boolean): StaticType {
  const [left, right] = call.args as [Node, Node];
  const [a, b] = [left.type, right.type];
  if (a === 'any' || b === 'any') return 'any';
  const expect = (arg: Node, type: StaticType): never =>
    call.fail(messages.argType(call.owner, typeLabel(type), typeLabel(arg.type)), arg);

  if (a === 'text' || b === 'text') {
    if (minus) return expect(a === 'text' ? left : right, 'number');
    if (a !== 'text' && a !== 'null') return expect(right, a);
    return b === 'text' || b === 'null' ? 'text' : expect(right, 'text');
  }
  if (a === 'boolean' || b === 'boolean') return expect(a === 'boolean' ? left : right, 'number');
  if (isMoment(a)) {
    if (b === 'number' || b === 'null') return a;
    return minus && a === b ? 'number' : expect(right, minus && isMoment(b) ? a : 'number');
  }
  if (isMoment(b)) return minus ? expect(right, 'number') : b;
  return 'number';
}

/** Whole days for a date; whole seconds for a date/time; whole milliseconds, around the clock, for a time. */
function shift(moment: number, by: Decimal, type: StaticType): number {
  if (type === 'date') return clampDay(moment + by.truncate().toNumber());
  if (type === 'datetime') return clampInstant(moment + by.times(SECONDS_PER_DAY).round(0).toNumber() * 1000);
  return modulo(moment + by.remainder(DAY).truncate().toNumber(), DAY_MS);
}

function difference(a: number, b: number, type: StaticType): Decimal {
  if (type === 'date') return Decimal.from(a - b);
  return type === 'time' ? Decimal.from(modulo(a - b, DAY_MS)) : Decimal.from(a - b).dividedBy(DAY);
}

function evaluateSum([a, b]: readonly Value[], node: CallNode, minus: boolean): Value {
  const [left, right] = node.args as [Node, Node];
  if (node.type === 'text') return (a ?? '') + ((b ?? '') as string) || null;
  if (a === null || b === null) return null;
  if (isMoment(left.type) && isMoment(right.type)) return difference(a as number, b as number, left.type);
  if (isMoment(node.type)) {
    const [moment, by] = (isMoment(left.type) ? [a, b] : [b, a]) as [number, Decimal];
    return shift(moment, minus ? by.negate() : by, node.type);
  }
  return minus ? (a as Decimal).minus(b as Decimal) : (a as Decimal).plus(b as Decimal);
}

function sum(op: '+' | '-'): FunctionSpec {
  const minus = op === '-';
  return {
    name: op, params: ['any', 'any'], result: 'number',
    check: (call) => sumType(call, minus),
    evaluate: (args, _, node) => evaluateSum(args, node, minus),
    nullAs: (node) => (node.type === 'text' ? 'text' : 'number'),
    sql(args, compiler, node) {
      if (node.type === 'text') return join(args);
      const [a, b] = args as [Sql, Sql];
      if (isMoment(a.type) && isMoment(b.type)) return daysBetweenSql(a, b, a.type);
      if (isMoment(node.type)) {
        const [moment, by] = isMoment(a.type) ? [a, b] : [b, a];
        if (node.type === 'date') return addDaysSql(moment, by, minus, compiler);
        return node.type === 'datetime' ? addSecondsSql(moment, by, minus) : addMsSql(moment, by, minus);
      }
      return sqlOf('number', `(${a.text} ${op} ${b.text})`, [a, b], {
        notNull: a.notNull && b.notNull, digits: Math.max(a.digits, b.digits) + 1,
      });
    },
  };
}

/** Blank text adds nothing. */
function join(args: readonly Sql[]): Sql {
  const present = args.filter((arg) => !arg.known || arg.known.value !== null || arg.error);
  if (present.length === 1) return present[0]!;
  if (present.length === 0) return args[0]!;
  const text = present.map((arg) => (arg.notNull ? arg.text : `COALESCE(${arg.text}, '')`)).join(' || ');
  const notNull = present.some((arg) => arg.notNull);
  return notNull ? sqlOf('text', `(${text})`, args, { notNull }) : sqlText(text, args);
}

const CONCAT: FunctionSpec = {
  name: '&', params: ['text'], rest: 'text', result: 'text',
  evaluate: (args) => args.map((arg) => arg ?? '').join('') || null,
  sql: (args) => join(args),
};

function comparable(call: CallCheck, ...refused: StaticType[]): StaticType {
  const [left, right] = call.args as [Node, Node];
  for (const arg of [left, right]) if (refused.includes(arg.type)) call.fail(messages.argKind(call.owner), arg);
  if (commonType(left.type, right.type) === null) {
    call.fail(messages.argType(call.owner, typeLabel(left.type), typeLabel(right.type)), right);
  }
  return 'boolean';
}

/** Two bare NULLs are compared as blank text. */
function comparedType(node: CallNode): StaticType {
  const type = commonType(node.args[0]!.type, node.args[1]!.type);
  return type === null || type === 'null' ? 'text' : type;
}

/** Blank text equals blank text. For every other type a comparison with a blank is itself blank. */
function equality(op: '=' | '<>'): FunctionSpec {
  const wanted = op === '=';
  return {
    name: op, params: ['any', 'any'], result: 'boolean',
    check: (call) => comparable(call),
    evaluate([a, b], _, node) {
      const type = comparedType(node);
      if (type === 'boolean') return ((a === true) === (b === true)) === wanted;
      if (type !== 'text' && (a === null || b === null)) return null;
      return sameValue(a!, b!) === wanted;
    },
    nullAs: comparedType,
    sql(args, _, node) {
      const type = comparedType(node);
      const [a, b] = args as [Sql, Sql];
      if (type === 'boolean') return sqlOf('boolean', `(${truth(a)} ${op} ${truth(b)})`, [a, b], { notNull: true });
      const notNull = a.notNull && b.notNull;
      if (type !== 'text') return sqlOf('boolean', `(${a.text} ${op} ${b.text})`, [a, b], { notNull });
      for (const [x, y] of [[a, b], [b, a]] as const) {
        if (y.known && y.known.value === null) {
          return sqlOf('boolean', `(${x.text} IS ${wanted ? '' : 'NOT '}NULL)`, [a, b], { notNull: true });
        }
      }
      const test = notNull ? op : `IS ${wanted ? 'NOT ' : ''}DISTINCT FROM`;
      return sqlOf('boolean', `(${a.text} ${test} ${b.text})`, [a, b], { notNull: true });
    },
  };
}

function comparison(op: '<' | '>' | '<=' | '>=', holds: (order: number) => boolean): FunctionSpec {
  return {
    name: op, params: ['any', 'any'], result: 'boolean',
    check: (call) => comparable(call, 'boolean'),
    evaluate: ([a, b]) => (a === null || b === null ? null : holds(compareValues(a!, b!))),
    nullAs: comparedType,
    sql(args, _, node) {
      const [a, b] = args as [Sql, Sql];
      const order = comparedType(node) === 'text' ? ' COLLATE "C"' : '';
      return sqlOf('boolean', `(${a.text}${order} ${op} ${b.text})`, [a, b], { notNull: a.notNull && b.notNull });
    },
  };
}

export const OPERATORS: readonly FunctionSpec[] = [
  sum('+'), sum('-'), MULTIPLY, DIVIDE, { ...POWER, name: '^' }, CONCAT,
  equality('='), equality('<>'),
  comparison('<', (order) => order < 0), comparison('>', (order) => order > 0),
  comparison('<=', (order) => order <= 0), comparison('>=', (order) => order >= 0),
  {
    name: 'unary-', params: ['number'], result: 'number',
    evaluate: present((x) => x!.negate()),
    sql: ([x]) => sqlOf('number', `(- ${x!.text})`, [x!], { notNull: x!.notNull }),
  },
  { name: 'unary+', params: ['number'], result: 'number', evaluate: ([x]) => x!, sql: ([x]) => x! },
];
