import {
  addMonths, civilFromDays, clampDay, clampInstant, dateFromParts, DAY_MS, dayInZone, dayOfYear, FIRST_MONTH,
  isoWeek, LAST_MONTH, MAX_DAY, MIN_DAY, modulo, parseDateText, parseInstantText, parseTimeText, weekday,
} from '../datetime.js';
import type { Compiler } from '../compiler.js';
import { Decimal } from '../decimal.js';
import type { Node } from '../nodes.js';
import { quote, sqlOf, type Sql } from '../sql.js';
import { FormulaRuntimeError, type StaticType } from '../types.js';
import { divide } from './math.js';
import type { FunctionSpec } from './spec.js';

const FIRST_DATE = "DATE '0001-01-01'";
const LAST_DATE = "DATE '9999-12-31'";
const FIRST_SECOND = clampInstant(-Infinity) / 1000;
const LAST_SECOND = clampInstant(Infinity) / 1000;

const between = (sql: string, least: number, most: number): string =>
  `numeric_smaller(numeric_larger(${sql}, ${least}), ${most})`;

/** Dates and date/times stop at the first day of year 1 and the last day of year 9999. */
export function addDaysSql(date: Sql, days: Sql, minus: boolean, compiler: Compiler): Sql {
  const facts = { notNull: date.notNull && days.notNull };
  const known = days.known?.value instanceof Decimal ? days.known.value.truncate().toNumber() * (minus ? -1 : 1) : null;
  if (known !== null && Math.abs(known) <= 100_000) {
    const from = compiler.hold(date);
    const [edge, limit] = known >= 0 ? [`> ${LAST_DATE} - ${known}`, LAST_DATE] : [`< ${FIRST_DATE} + ${-known}`, FIRST_DATE];
    const moved = `${from.text} ${known >= 0 ? '+' : '-'} ${Math.abs(known)}`;
    return sqlOf('date', `(CASE WHEN ${from.text} ${edge} THEN ${limit} ELSE ${moved} END)`, [from, days], facts);
  }
  const total = `(${date.text} - ${FIRST_DATE}) ${minus ? '-' : '+'} trunc(${days.text})`;
  return sqlOf('date', `(${FIRST_DATE} + ${between(total, 0, MAX_DAY - MIN_DAY)}::integer)`, [date, days], facts);
}

function instantSql(seconds: string): string {
  return `to_timestamp(${between(seconds, FIRST_SECOND, LAST_SECOND)}::float8)`;
}

export function addSecondsSql(instant: Sql, days: Sql, minus: boolean): Sql {
  const seconds = `extract(epoch FROM ${instant.text}) ${minus ? '-' : '+'} round(${days.text} * 86400)`;
  return sqlOf('datetime', instantSql(seconds), [instant, days], { notNull: instant.notNull && days.notNull });
}

export function msOfTimeSql(time: string): string {
  return `trunc(extract(epoch FROM ${time}) * 1000)`;
}

export function addMsSql(time: Sql, ms: Sql, minus: boolean): Sql {
  const total = `${msOfTimeSql(time.text)} ${minus ? '-' : '+'} trunc(mod(${ms.text}, ${DAY_MS})) + ${DAY_MS}`;
  const text = `(TIME '00:00' + make_interval(secs => (mod(${total}, ${DAY_MS}) / 1000)::float8))`;
  return sqlOf('time', text, [time, ms], { notNull: time.notNull && ms.notNull });
}

/** Days between two dates or date/times; milliseconds, around the clock, between two times. */
export function daysBetweenSql(a: Sql, b: Sql, type: StaticType): Sql {
  const facts = { notNull: a.notNull && b.notNull };
  if (type === 'date') return sqlOf('number', `(${a.text} - ${b.text})::numeric`, [a, b], { ...facts, scale: 0, digits: 7 });
  if (type === 'time') {
    const ms = `mod(${msOfTimeSql(a.text)} - ${msOfTimeSql(b.text)} + ${DAY_MS}, ${DAY_MS})`;
    return sqlOf('number', ms, [a, b], { ...facts, scale: 0, digits: 8 });
  }
  const seconds = `(extract(epoch FROM ${a.text}) - extract(epoch FROM ${b.text}))`;
  return sqlOf('number', divide(seconds, '86400'), [a, b], { ...facts, scale: 39, digits: 7 });
}

const number = (value: number): Decimal => Decimal.from(value);

/** One part of a date or a time, as a number. */
function part(name: string, of: 'date' | 'time', evaluate: (value: number) => number, sql: string): FunctionSpec {
  return {
    name, params: [of], result: 'number',
    evaluate: ([value]) => (value === null ? null : number(evaluate(value as number))),
    sql: ([value]) =>
      sqlOf('number', `(${sql.replace('$x', () => value!.text)})`, [value!], { notNull: value!.notNull, scale: 0, digits: 5 }),
  };
}

/** Is this a day of the calendar? The three parts are whole numbers. */
function isDaySql(year: string, month: string, day: string): string {
  const february = `CASE WHEN mod(${year}, 4) = 0 AND (mod(${year}, 100) <> 0 OR mod(${year}, 400) = 0) THEN 29 ELSE 28 END`;
  const length = `CASE WHEN ${month} = 2 THEN ${february} WHEN ${month} IN (4, 6, 9, 11) THEN 30 ELSE 31 END`;
  return `(${year} BETWEEN 1 AND 9999 AND ${month} BETWEEN 1 AND 12 AND ${day} BETWEEN 1 AND ${length})`;
}

const makeDate = (parts: readonly string[]): string => `make_date(${parts.map((p) => `${p}::integer`).join(', ')})`;

const DATE: FunctionSpec = {
  name: 'DATE', params: ['number', 'number', 'number'], result: 'date', canFail: true,
  evaluate(args) {
    if (args.some((arg) => arg === null)) return null;
    const [year, month, day] = args.map((arg) => (arg as Decimal).truncate().toNumber()) as [number, number, number];
    return dateFromParts(year, month, day) ?? fail('DATE');
  },
  sql(args, compiler) {
    const parts = args.map((arg) => compiler.holdText(arg.scale === 0 ? arg.text : `trunc(${arg.text})`)) as [string, string, string];
    const ok = compiler.holdText(isDaySql(...parts));
    const given = args.flatMap((arg, i) => (arg.notNull ? [] : [`${parts[i]!} IS NOT NULL AND `])).join('');
    return sqlOf('date', `(CASE WHEN ${ok} THEN ${makeDate(parts)} END)`, args, {
      error: `COALESCE(${given}NOT ${ok}, false)`,
    });
  },
};

function fail(name: string): never {
  throw new FormulaRuntimeError(`${name} got a value it cannot use`);
}

const DATE_TEXT = '[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}';
const TWO = '[0-9]{1,2}';

/** Reads text that must have an exact form. Anything else is #Error!, never a failed query. */
function fromTextSql(text: Sql, type: 'date' | 'datetime' | 'time', compiler: Compiler): Sql {
  const x = compiler.hold(text);
  if (type === 'time') {
    const ok = `(${x.text} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}$')`;
    return sqlOf('time', `(CASE WHEN ${ok} THEN ${x.text}::time END)`, [x], { error: `COALESCE(NOT ${ok}, false)` });
  }
  const withTime = type === 'datetime';
  const pattern = withTime ? `^${DATE_TEXT} ${TWO}:${TWO}:${TWO}Z?$` : `^${DATE_TEXT}$`;
  const dateText = withTime ? `split_part(${x.text}, ' ', 1)` : x.text;
  const timeText = `rtrim(split_part(${x.text}, ' ', 2), 'Z')`;
  const dateParts = [1, 2, 3].map((n) => `split_part(${dateText}, '-', ${n})::integer`) as [string, string, string];
  const timeParts = [1, 2, 3].map((n) => `split_part(${timeText}, ':', ${n})::integer`);
  const inRange = withTime ? ` AND ${timeParts.map((p, i) => `${p} <= ${i === 0 ? 23 : 59}`).join(' AND ')}` : '';
  const ok = compiler.holdText(`(CASE WHEN ${x.text} ~ '${pattern}' THEN ${isDaySql(...dateParts)}${inRange} ELSE false END)`);
  const value = withTime
    ? `make_timestamptz(${[...dateParts, ...timeParts].join(', ')}::float8, 'UTC')`
    : makeDate(dateParts);
  const error = x.notNull ? `(NOT ${ok})` : `(${x.text} IS NOT NULL AND NOT ${ok})`;
  return sqlOf(type, `(CASE WHEN ${ok} THEN ${value} END)`, [x], { error });
}

function conversion(
  name: string, result: 'date' | 'datetime' | 'time', from: readonly StaticType[],
  evaluate: (value: number, type: StaticType, timeZone: string) => number, sql: (value: string, type: StaticType, compiler: Compiler) => string,
): FunctionSpec {
  const parse = { date: parseDateText, datetime: parseInstantText, time: parseTimeText }[result];
  return {
    name, params: ['any'], result,
    check(call) {
      call.need(call.args[0]!, 'text', ...from);
      return result;
    },
    canFail: ([arg]) => arg!.type === 'text',
    evaluate([value], evaluator, node) {
      if (value === null) return null;
      if (typeof value === 'string') return parse(value) ?? fail(name);
      return evaluate(value as number, node.args[0]!.type, evaluator.context.timeZone);
    },
    sql([value], compiler, node) {
      const { type } = node.args[0]!;
      if (type === 'null') return compiler.constant(null, result);
      if (type === 'text') return fromTextSql(value!, result, compiler);
      return sqlOf(result, type === result ? value!.text : sql(value!.text, type, compiler), [value!], { notNull: value!.notNull });
    },
  };
}

/** The moment of the save or the query. */
function clock(name: string, result: StaticType, evaluate: (now: number, timeZone: string) => number): FunctionSpec {
  return { name, params: [], result, evaluate: (_, { context }) => evaluate(context.now.getTime(), context.timeZone) };
}

const ADDMONTHS: FunctionSpec = {
  name: 'ADDMONTHS', params: ['any', 'number'], result: 'date', nullAs: (_, index) => (index === 0 ? 'date' : 'number'),
  check(call) {
    call.need(call.args[0]!, 'date', 'datetime');
    return call.args[0]!.type === 'datetime' ? 'datetime' : 'date';
  },
  evaluate([value, months], _, node) {
    if (value === null || months === null) return null;
    const by = (months as Decimal).truncate().toNumber();
    if (node.type !== 'datetime') return addMonths(value as number, by);
    const day = Math.floor((value as number) / DAY_MS);
    return addMonths(day, by) * DAY_MS + modulo(value as number, DAY_MS);
  },
  sql([value, months], compiler, node) {
    const facts = { notNull: value!.notNull && months!.notNull };
    const instant = node.type === 'datetime' ? compiler.hold(value!) : null;
    const date = compiler.holdText(instant ? `(${instant.text} AT TIME ZONE 'UTC')::date` : value!.text);
    const total = `extract(year FROM ${date}) * 12 + extract(month FROM ${date}) - 1 + trunc(${months!.text})`;
    const month = compiler.holdText(`${between(total, FIRST_MONTH, LAST_MONTH)}::integer`);
    const first = compiler.holdText(`make_date(${month} / 12, ${month} % 12 + 1, 1)`);
    const last = compiler.holdText(`extract(day FROM ${first} + INTERVAL '1 month' - INTERVAL '1 day')`);
    const day = `extract(day FROM ${date})`;
    const wasLast = `extract(day FROM ${date} + 1) = 1`;
    const moved = `(${first} + (CASE WHEN ${wasLast} THEN ${last} ELSE LEAST(${day}, ${last}) END)::integer - 1)`;
    if (!instant) return sqlOf(node.type, moved, [value!, months!], facts);
    const time = `(${instant.text} AT TIME ZONE 'UTC')::time`;
    return sqlOf('datetime', `((${moved} + ${time}) AT TIME ZONE 'UTC')`, [value!, months!], facts);
  },
};

const UNIXTIMESTAMP: FunctionSpec = {
  name: 'UNIXTIMESTAMP', params: ['any'], result: 'number', nullAs: () => 'date',
  check(call) {
    call.need(call.args[0]!, 'date', 'datetime', 'time');
    return 'number';
  },
  evaluate([value], _, node) {
    if (value === null) return null;
    return number(node.args[0]!.type === 'date' ? (value as number) * 86_400 : Math.trunc((value as number) / 1000));
  },
  sql: ([value], _, node) => {
    const moment = node.args[0]!.type === 'date' ? `${value!.text}::timestamp` : value!.text;
    return sqlOf('number', `trunc(extract(epoch FROM ${moment}))`, [value!], { notNull: value!.notNull, scale: 0, digits: 12 });
  },
};

const FROMUNIXTIME: FunctionSpec = {
  name: 'FROMUNIXTIME', params: ['number'], result: 'datetime',
  evaluate: ([value]) =>
    value === null ? null : clampInstant((value as Decimal).times(Decimal.from(1000)).truncate().toNumber()),
  sql: ([value]) => sqlOf('datetime', instantSql(`trunc(${value!.text}, 3)`), [value!], { notNull: value!.notNull }),
};

function durationText(seconds: number, withDays: boolean): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const clockPart = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  return withDays ? `${Math.floor(hours / 24)}:${pad(hours % 24)}:${clockPart}` : `${pad(hours)}:${clockPart}`;
}

const isKindOfTime = (type: StaticType): type is 'datetime' | 'time' => type === 'datetime' || type === 'time';

const MOST_SECONDS = 1e12;

const FORMATDURATION: FunctionSpec = {
  name: 'FORMATDURATION', params: ['any', 'any'], optional: 1, result: 'text',
  nullAs: ({ args: [first] }, index) => (index === 1 && isKindOfTime(first!.type) ? first!.type : index === 1 ? 'boolean' : 'number'),
  check(call) {
    const [first, second] = call.args as [Node, Node | undefined];
    if (!second) {
      call.need(first, 'number');
    } else if (isKindOfTime(first.type)) {
      call.need(second, first.type);
    } else {
      call.need(first, 'number', 'time', 'datetime');
      call.need(second, 'boolean');
    }
    return 'text';
  },
  evaluate([first, second], _, node) {
    if (first === null || first === undefined) return null;
    if (first instanceof Decimal) {
      const seconds = Math.min(first.abs().truncate().toNumber(), MOST_SECONDS);
      return durationText(seconds, second === true);
    }
    if (second === null) return null;
    const seconds = Math.trunc(Math.abs((second as number) - (first as number)) / 1000);
    return durationText(seconds, node.args[0]!.type === 'datetime');
  },
  sql([first, second], compiler, node) {
    const { type } = node.args[0]!;
    const args = second ? [first!, second] : [first!];
    const amount = !isKindOfTime(type) ? first!.text
      : `extract(epoch FROM ${second!.text}) - extract(epoch FROM ${first!.text})`;
    const seconds = compiler.holdText(`numeric_smaller(trunc(abs(${amount})), ${MOST_SECONDS})::bigint`);
    const two = (sql: string): string => `lpad((${sql})::text, 2, '0')`;
    const rest = `':' || ${two(`${seconds} / 60 % 60`)} || ':' || ${two(`${seconds} % 60`)}`;
    const hours = `(${seconds} / 3600)`;
    const plain = `(lpad(${hours}::text, GREATEST(2, length(${hours}::text)), '0') || ${rest})`;
    const withDays = `((${hours} / 24)::text || ':' || ${two(`${hours} % 24`)} || ${rest})`;
    const days = isKindOfTime(type) ? null : second;
    const text = type === 'datetime' ? withDays : !days ? plain
      : days.known ? (days.known.value === true ? withDays : plain)
      : `(CASE WHEN ${days.text} THEN ${withDays} ELSE ${plain} END)`;
    return sqlOf('text', text, args, { notNull: first!.notNull && (!isKindOfTime(type) || second!.notNull) });
  },
};

/** The text form of a date, date/time or time. */
export function momentTextSql(value: string, type: StaticType): string {
  if (type === 'date') return `to_char(${value}::timestamp, 'YYYY-MM-DD')`;
  if (type === 'datetime') return `to_char(${value} AT TIME ZONE 'UTC', ${quote('YYYY-MM-DD HH24:MI:SS"Z"')})`;
  return `to_char(${value}::interval, 'HH24:MI:SS.MS')`;
}

const dayPart = (name: 'year' | 'month' | 'day') => (value: number): number => civilFromDays(value)[name];

export const DATE_TIME: readonly FunctionSpec[] = [
  ADDMONTHS, DATE,
  conversion('DATEVALUE', 'date', ['date', 'datetime'],
    (value, type, zone) => (type === 'date' ? value : clampDay(dayInZone(value, zone))),
    (value, _, compiler) => `(${value} AT TIME ZONE ${compiler.timeZone()})::date`),
  conversion('DATETIMEVALUE', 'datetime', ['date', 'datetime'],
    (value, type) => (type === 'date' ? value * DAY_MS : value),
    (value) => `(${value}::timestamp AT TIME ZONE 'UTC')`),
  part('DAY', 'date', dayPart('day'), 'extract(day FROM $x)'),
  part('DAYOFYEAR', 'date', dayOfYear, 'extract(doy FROM $x)'),
  FORMATDURATION, FROMUNIXTIME,
  part('HOUR', 'time', (ms) => Math.floor(ms / 3_600_000), 'extract(hour FROM $x)'),
  part('ISOWEEK', 'date', (day) => isoWeek(day).week, 'extract(week FROM $x)'),
  part('ISOYEAR', 'date', (day) => isoWeek(day).year, 'extract(isoyear FROM $x)'),
  part('MILLISECOND', 'time', (ms) => ms % 1000, 'trunc(mod(extract(epoch FROM $x), 1) * 1000)'),
  part('MINUTE', 'time', (ms) => Math.floor(ms / 60_000) % 60, 'extract(minute FROM $x)'),
  part('MONTH', 'date', dayPart('month'), 'extract(month FROM $x)'),
  clock('NOW', 'datetime', (now) => now),
  part('SECOND', 'time', (ms) => Math.floor(ms / 1000) % 60, 'trunc(extract(second FROM $x))'),
  clock('TIMENOW', 'time', (now) => modulo(now, DAY_MS)),
  conversion('TIMEVALUE', 'time', ['datetime', 'time'],
    (value, type) => (type === 'time' ? value : modulo(value, DAY_MS)),
    (value) => `(${value} AT TIME ZONE 'UTC')::time`),
  clock('TODAY', 'date', dayInZone),
  UNIXTIMESTAMP,
  part('WEEKDAY', 'date', weekday, 'extract(dow FROM $x) + 1'),
  part('YEAR', 'date', dayPart('year'), 'extract(year FROM $x)'),
];
