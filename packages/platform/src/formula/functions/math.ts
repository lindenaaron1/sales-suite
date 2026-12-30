import { Decimal, MAX_SCALE } from '../decimal.js';
import { messages } from '../messages.js';
import type { Compiler } from '../compiler.js';
import type { Evaluator } from '../evaluate.js';
import type { CallNode, Node } from '../nodes.js';
import { sqlOf, type Sql } from '../sql.js';
import { FormulaRuntimeError, type Value } from '../types.js';
import type { FunctionSpec } from './spec.js';

/** Runs `work` only when no argument is blank; a blank argument makes the result blank. */
export function present(work: (...args: Decimal[]) => Value): (args: readonly Value[]) => Value {
  return (args) => (args.some((arg) => arg === null) ? null : work(...(args as Decimal[])));
}

export function isKnownNumber(node: Node | undefined): Decimal | null {
  return node?.kind === 'const' && node.value instanceof Decimal ? node.value : null;
}

/** `a / b` to 39 places, with a blank in place of a failure. */
export function divide(a: string, b: string): string {
  return `round(round(${a}, ${MAX_SCALE}) / NULLIF(${b}, 0), ${MAX_SCALE})`;
}

function unary(name: string, evaluate: (x: Decimal) => Decimal, sql: (x: Sql, compiler: Compiler) => string, scale?: number): FunctionSpec {
  return {
    name, params: ['number'], result: 'number',
    evaluate: present((x) => evaluate(x!)),
    sql: ([x], compiler) => sqlOf('number', sql(x!, compiler), [x!], { scale: scale ?? x!.scale, digits: x!.digits + 1 }),
  };
}

/** Drops digits past the 33rd first, so that 1/3*3 counts as a whole number. */
const NEAR = 33;
const near = (x: Sql): string => (x.scale <= NEAR ? x.text : `round(${x.text}, ${NEAR})`);

/** Numbers beyond this do not fit the approximate arithmetic of logarithms and angles. */
const DOUBLE_LIMIT = Decimal.parse('1e300')!;

interface Approximate {
  readonly name: string;
  readonly evaluate: (x: number) => number;
  readonly sql: string;
  /** Where the function has a value; elsewhere it is #Error!, or blank when `blankOutside`. */
  readonly domain?: { readonly test: (x: number) => boolean; readonly sql: (x: string) => string };
  readonly blankOutside?: boolean;
}

function approximate({ name, evaluate, sql, domain, blankOutside }: Approximate): FunctionSpec {
  return {
    name, params: ['number'], result: 'number', canFail: (args) => isKnownNumber(args[0]) === null,
    evaluate: present((x) => {
      const outside = x!.abs().compare(DOUBLE_LIMIT) >= 0;
      if (outside || (domain && !domain.test(x!.toNumber()))) {
        if (blankOutside && !outside) return null;
        throw new FormulaRuntimeError(`${name} has no value for this number`);
      }
      return Decimal.fromDouble(evaluate(x!.toNumber()));
    }),
    sql([arg], compiler) {
      const x = compiler.hold(arg!);
      const size = `abs(${x.text}) < 1e300`;
      const ok = domain ? `(${size} AND ${domain.sql(x.text)})` : `(${size})`;
      const text = `CASE WHEN ${ok} THEN round(${sql.replaceAll('$x', () => `${x.text}::float8`)}::numeric, ${MAX_SCALE}) END`;
      const error = blankOutside ? `COALESCE(NOT ${size}, false)` : `COALESCE(NOT ${ok}, false)`;
      return sqlOf('number', `(${text})`, [x], { scale: MAX_SCALE, digits: 310, error });
    },
  };
}

/** An exponent that is not whole passes Check Syntax, but gives an error (4 ^ 0.5). */
const POWER: FunctionSpec = {
  name: 'POWER', params: ['number', 'number'], result: 'number',
  canFail: true,
  evaluate: present((base, exponent) => {
    const power = exponent!.toNumber();
    const whole = exponent!.truncate().compare(exponent!) === 0;
    const fits = Math.abs(power) <= 99_999
      && (base!.sign === 0 ? power >= 0 : Math.log10(base!.abs().toNumber()) * power <= 64);
    if (!whole || !fits) throw new FormulaRuntimeError('Out of range argument to POWER() function');
    return base!.power(power);
  }),
  sql(args, compiler) {
    const [base, exponent] = args.map((arg) => compiler.hold(arg)) as [Sql, Sql];
    const [a, b] = [base.text, exponent.text];
    const ok = compiler.holdText(
      `(trunc(${b}) = ${b} AND abs(${b}) <= 99999 AND CASE WHEN ${a} = 0 THEN ${b} >= 0 ELSE log(abs(${a})) * ${b} <= 64 END)`,
    );
    return sqlOf('number', `(CASE WHEN ${ok} THEN round(power(round(${a}, ${MAX_SCALE}), ${b}), 30) END)`, [base, exponent], {
      scale: 30, digits: 66, error: `COALESCE(${a} IS NOT NULL AND ${b} IS NOT NULL AND NOT ${ok}, false)`,
    });
  },
};

const MOD: FunctionSpec = {
  name: 'MOD', params: ['number', 'number'], result: 'number',
  canFail: (args) => (isKnownNumber(args[1])?.sign ?? 0) === 0,
  evaluate: present((a, b) => {
    if (b!.sign === 0) throw new FormulaRuntimeError('Division by zero');
    return a!.remainder(b!);
  }),
  sql: ([a, b]) => sqlOf('number', `mod(${a!.text}, ${nonZero(b!)})`, [a!, b!], { error: zeroError(a!, b!) }),
};

const nonZero = (b: Sql): string => (b.known && b.known.value !== null && (b.known.value as Decimal).sign !== 0 ? b.text : `NULLIF(${b.text}, 0)`);

/** Dividing by zero is #Error!, but a blank dividend stays blank. */
function zeroError(a: Sql, b: Sql): string | null {
  if (b.known) return b.known.value !== null && (b.known.value as Decimal).sign === 0 ? (a.notNull ? 'true' : `(${a.text} IS NOT NULL)`) : null;
  const zero = b.notNull ? `(${b.text} = 0)` : `COALESCE(${b.text} = 0, false)`;
  return a.notNull ? zero : `(${zero} AND ${a.text} IS NOT NULL)`;
}

export const DIVIDE: FunctionSpec = {
  name: '/', params: ['number', 'number'], result: 'number', canFail: MOD.canFail!,
  evaluate: present((a, b) => {
    if (b!.sign === 0) throw new FormulaRuntimeError('Division by zero');
    return a!.dividedBy(b!);
  }),
  sql(args, compiler) {
    const [a, b] = args.map((arg) => compiler.hold(arg)) as [Sql, Sql];
    return sqlOf('number', divide(a.text, b.text), [a, b], {
      scale: MAX_SCALE, digits: a.digits + b.scale + 1, error: zeroError(a, b),
    });
  },
};

export const MULTIPLY: FunctionSpec = {
  name: '*', params: ['number', 'number'], result: 'number',
  evaluate: present((a, b) => a!.times(b!)),
  sql([a, b]) {
    const scale = a!.scale + b!.scale;
    const product = `(${a!.text} * ${b!.text})`;
    return sqlOf('number', scale > MAX_SCALE ? `round(${product}, ${MAX_SCALE})` : product, [a!, b!], {
      scale: Math.min(scale, MAX_SCALE), digits: a!.digits + b!.digits, notNull: a!.notNull && b!.notNull,
    });
  },
};

export { POWER };

function rounding(name: 'ROUND' | 'TRUNC', evaluate: (x: Decimal, places: number) => Decimal): FunctionSpec {
  return {
    name, params: ['number', 'number'], result: 'number',
    evaluate: present((x, places) => evaluate(x!, Math.min(Math.max(places!.truncate().toNumber(), -100), MAX_SCALE))),
    sql: ([x, places], compiler) =>
      sqlOf('number', `${name.toLowerCase()}(${x!.text}, ${compiler.integer(places!, -100, MAX_SCALE)})`, [x!, places!], {
        scale: places!.known?.value instanceof Decimal ? Math.max(0, Math.min(x!.scale, places!.known.value.truncate().toNumber())) : x!.scale,
        digits: x!.digits + 1, notNull: x!.notNull && places!.notNull,
      }),
  };
}

/** Unlike PostgreSQL's LEAST and GREATEST, which skip blanks, a blank argument makes the result blank. */
function extreme(name: 'MAX' | 'MIN'): FunctionSpec {
  const wanted = name === 'MAX' ? 1 : -1;
  return {
    name, params: ['number'], rest: 'number', result: 'number',
    evaluate: present((...values) => values.reduce((best, x) => (Math.sign(x.compare(best)) === wanted ? x : best))),
    sql: (args) =>
      sqlOf(
        'number',
        args.map((a) => a.text).reduce((all, x) => `${name === 'MAX' ? 'numeric_larger' : 'numeric_smaller'}(${all}, ${x})`),
        args, { notNull: args.every((a) => a.notNull) },
      ),
  };
}

/** The earth's radius. */
const EARTH = { mi: 3958.761, km: 6371.009 } as const;

/** Latitude and longitude, from GEOLOCATION(...) or from a geolocation field's two stored parts. */
function coordinates(node: Node): [Node, Node] | null {
  if (node.kind === 'call') return node.args as unknown as [Node, Node];
  if (node.kind !== 'field') return null;
  const part = (name: string): Node => ({
    ...node, type: 'number', def: null, percent: false, blankAsZero: false, path: node.path.replace(/__c$/, '') + name,
  });
  return [part('__Latitude__s'), part('__Longitude__s')];
}

function distancePoints(node: CallNode): Node[] {
  return [...coordinates(node.args[0]!)!, ...coordinates(node.args[1]!)!];
}

function distanceUnit(node: CallNode): number {
  return EARTH[(node.args[2] as { value: string }).value.toLowerCase() as 'mi' | 'km'];
}

/** The largest latitude and longitude of each of the two points. */
const FARTHEST = [90, 180, 90, 180] as const;

/** A point outside the globe or with one of its two numbers blank is #Error!; a blank point is blank. */
const DISTANCE: FunctionSpec = {
  name: 'DISTANCE', result: 'number', canFail: true,
  check(call) {
    if (call.args.length !== 3) call.fail(messages.argCount(call.owner, 3, call.args.length));
    call.need(call.args[0]!, 'location');
    call.need(call.args[1]!, 'location');
    const unit = call.args[2]!;
    call.need(unit, 'literal');
    if (unit.kind === 'const' && !/^(mi|km)$/i.test(String(unit.value))) call.fail(messages.argValue(call.owner), unit);
    for (const point of call.args.slice(0, 2)) {
      if (point.type !== 'any' && !coordinates(point)) call.fail(messages.argValue(call.owner), point);
    }
    return 'number';
  },
  evaluateNode(node, evaluator: Evaluator) {
    const values = distancePoints(node).map((part) => evaluator.evaluate(part) as Decimal | null);
    const outside = values.some((v, i) => v !== null && v.abs().compare(Decimal.from(FARTHEST[i]!)) > 0);
    if (outside || (values[0] === null) !== (values[1] === null) || (values[2] === null) !== (values[3] === null)) {
      throw new FormulaRuntimeError('DISTANCE got a point that is not on the globe');
    }
    if (values.includes(null)) return null;
    const [lat1, lon1, lat2, lon2] = values.map((v) => (v!.toNumber() * Math.PI) / 180) as [number, number, number, number];
    const half = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
    return Decimal.fromDouble(2 * distanceUnit(node) * Math.asin(Math.min(1, Math.sqrt(half)))).round(6);
  },
  sqlNode(node, compiler) {
    const parts = distancePoints(node).map((part) => compiler.hold(compiler.compileAs(part, 'number')));
    const [lat1, lon1, lat2, lon2] = parts.map((p) => `radians(${p.text}::float8)`);
    const half = `power(sin((${lat2} - ${lat1}) / 2), 2) + cos(${lat1}) * cos(${lat2}) * power(sin((${lon2} - ${lon1}) / 2), 2)`;
    const ok = `(${parts.map((p, i) => `abs(${p.text}) <= ${FARTHEST[i]}`).join(' AND ')})`;
    const text = `(CASE WHEN ${ok} THEN round((2 * ${distanceUnit(node)} * asin(LEAST(1, sqrt(${half}))))::numeric, 6) END)`;
    const halfBlank = ([a, b]: readonly Sql[]): string => `(${a!.text} IS NULL) <> (${b!.text} IS NULL)`;
    const error = `(COALESCE(NOT ${ok}, false) OR ${halfBlank(parts.slice(0, 2))} OR ${halfBlank(parts.slice(2))})`;
    return sqlOf('number', text, parts, { scale: 6, digits: 6, error });
  },
};

const GEOLOCATION: FunctionSpec = {
  name: 'GEOLOCATION', params: ['number', 'number'], result: 'location',
  evaluate: () => null,
};

const PI: FunctionSpec = {
  name: 'PI', params: [], result: 'number',
  evaluate: () => Decimal.parse('3.14159265358979323846'),
};

const PICKLISTCOUNT: FunctionSpec = {
  name: 'PICKLISTCOUNT', params: ['multipicklist'], result: 'number', picklists: ['multipicklist'],
  evaluate: ([value]) => Decimal.from(value === null ? 0 : (value as string).split(';').length),
  sql: ([value], compiler) => {
    const x = compiler.hold(value!);
    const count = `length(${x.text}) - length(replace(${x.text}, ';', '')) + 1`;
    return sqlOf('number', `COALESCE(${count}, 0)::numeric`, [x], { notNull: true, scale: 0, digits: 6 });
  },
};

const POSITIVE = { test: (x: number) => x > 0, sql: (x: string) => `${x} > 0` };
const UNIT = { test: (x: number) => Math.abs(x) <= 1, sql: (x: string) => `abs(${x}) <= 1` };

export const MATH: readonly FunctionSpec[] = [
  unary('ABS', (x) => x.abs(), (x) => `abs(${x.text})`),
  approximate({ name: 'ACOS', evaluate: Math.acos, sql: 'acos($x)', domain: UNIT, blankOutside: true }),
  approximate({ name: 'ASIN', evaluate: Math.asin, sql: 'asin($x)', domain: UNIT, blankOutside: true }),
  approximate({ name: 'ATAN', evaluate: Math.atan, sql: 'atan($x)' }),
  {
    name: 'ATAN2', params: ['number', 'number'], result: 'number',
    evaluate: present((y, x) => {
      const huge = [y!, x!].some((n) => n.abs().compare(DOUBLE_LIMIT) >= 0);
      return huge ? null : Decimal.fromDouble(Math.atan2(y!.toNumber(), x!.toNumber()));
    }),
    sql(args, compiler) {
      const [y, x] = args.map((arg) => compiler.hold(arg)) as [Sql, Sql];
      const text = `(CASE WHEN abs(${y.text}) < 1e300 AND abs(${x.text}) < 1e300 THEN round(atan2(${y.text}::float8, ${x.text}::float8)::numeric, ${MAX_SCALE}) END)`;
      return sqlOf('number', text, [y, x], { scale: MAX_SCALE, digits: 2 });
    },
  },
  unary('CEILING', (x) => {
    const n = x.round(NEAR);
    return n.sign >= 0 ? n.ceil() : n.floor();
  }, (x, compiler) => {
    const n = compiler.holdText(near(x));
    return `(CASE WHEN ${n} >= 0 THEN ceil(${n}) ELSE floor(${n}) END)`;
  }, 0),
  approximate({ name: 'COS', evaluate: Math.cos, sql: 'cos($x)' }),
  DISTANCE,
  approximate({
    name: 'EXP', evaluate: (x) => (x < -200 ? 0 : Math.exp(x)), sql: '(CASE WHEN $x < -200 THEN 0 ELSE exp($x) END)',
    domain: { test: (x) => x <= 690, sql: (x) => `${x} <= 690` },
  }),
  unary('FLOOR', (x) => x.round(NEAR).truncate(), (x) => `trunc(${near(x)})`, 0),
  GEOLOCATION,
  approximate({ name: 'LN', evaluate: Math.log, sql: 'ln($x)', domain: POSITIVE }),
  approximate({ name: 'LOG', evaluate: Math.log10, sql: 'log($x)', domain: POSITIVE }),
  extreme('MAX'),
  unary('MCEILING', (x) => x.round(NEAR).ceil(), (x) => `ceil(${near(x)})`, 0),
  unary('MFLOOR', (x) => x.round(NEAR).floor(), (x) => `floor(${near(x)})`, 0),
  extreme('MIN'),
  MOD, PI, PICKLISTCOUNT, POWER,
  rounding('ROUND', (x, places) => x.round(places)),
  approximate({ name: 'SIN', evaluate: Math.sin, sql: 'sin($x)' }),
  approximate({
    name: 'SQRT', evaluate: Math.sqrt, sql: 'sqrt($x)', domain: { test: (x) => x >= 0, sql: (x) => `${x} >= 0` },
  }),
  approximate({ name: 'TAN', evaluate: Math.tan, sql: 'tan($x)' }),
  rounding('TRUNC', (x, places) => x.truncate(places)),
];
