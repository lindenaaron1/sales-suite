import { formatDate, formatInstant, formatTime } from '../datetime.js';
import { MAX_LENGTH, MAX_TEXT } from '../limits.js';
import { Decimal } from '../decimal.js';
import { messages } from '../messages.js';
import { isReference, type Node } from '../nodes.js';
import { quote, sqlOf, sqlText, type Sql } from '../sql.js';
import {
  caseSafeId, escapeScript, encodeUrl, find, initCap, isNumberText, isNumberTextSql, lengthOf, lower, MAX_PAD, pad, reverse,
  slice, upper,
} from '../text.js';
import { escapeHtml } from '../markup.js';
import { FormulaRuntimeError, type StaticType, type Value } from '../types.js';
import { momentTextSql } from './datetime.js';
import type { FunctionSpec } from './spec.js';

/** A text position or length as the functions use it: cut to a whole number and kept in bounds. */
function count(value: Value | undefined, least: number, most = MAX_LENGTH): number {
  return Math.min(Math.max((value as Decimal).truncate().toNumber(), least), most);
}

const given = (...args: readonly (Value | undefined)[]): boolean => args.every((arg) => arg !== null && arg !== undefined);

/** Text in, text out, blank stays blank. */
function plain(name: string, evaluate: (text: string) => string, sql: string, mayEmpty = false, locale = false): FunctionSpec {
  return {
    name, params: locale ? ['text', 'text'] : ['text'], optional: locale ? 1 : 0, result: 'text',
    evaluate: ([text]) => (text === null ? null : evaluate(text as string) || null),
    sql: (args) => {
      const text = sql.replace('$x', () => args[0]!.text);
      return mayEmpty ? sqlText(text, args) : sqlOf('text', text, args, { notNull: args[0]!.notNull });
    },
  };
}

function outputOnly(name: string, evaluate: (text: string) => string): FunctionSpec {
  return {
    name, params: ['text'], result: 'text', only: 'output',
    evaluate: ([text]) => (text === null ? null : evaluate(text as string)),
  };
}

/** Looking for a blank finds it everywhere, and nothing is found in a blank: that answer is blank, not false. */
function search(name: 'BEGINS' | 'CONTAINS', evaluate: (text: string, part: string) => boolean, sql: string): FunctionSpec {
  return {
    name, params: ['text', 'text'], result: 'boolean',
    evaluate: ([text, part]) => (part === null ? true : text === null ? null : evaluate(text as string, part as string)),
    sql([text, part]) {
      if (part!.known && part!.known.value === null) return sqlOf('boolean', 'true', [text!, part!], { notNull: true });
      const test = sql.replace('$t', () => text!.text).replace('$p', () => part!.text);
      return sqlOf('boolean', part!.notNull ? test : `(${part!.text} IS NULL OR ${test})`, [text!, part!], {
        notNull: text!.notNull && part!.notNull,
      });
    },
  };
}

const FIND: FunctionSpec = {
  name: 'FIND', params: ['text', 'text', 'number'], optional: 1, result: 'number',
  evaluate: ([part, text, start]) =>
    Decimal.from(given(part, text) ? find(part as string, text as string, given(start) ? count(start, 1) : 1) : 0),
  sql(args, compiler) {
    const [part, text, start] = args as [Sql, Sql, Sql | undefined];
    const facts = { notNull: true, scale: 0, digits: 7 };
    if (!start) return sqlOf('number', `COALESCE(strpos(${text.text}, ${part.text}), 0)::numeric`, args, facts);
    const from = compiler.holdText(start.notNull ? compiler.integer(start, 1) : `COALESCE(${compiler.integer(start, 1)}, 1)`);
    const at = compiler.holdText(`COALESCE(strpos(substr(${text.text}, ${from}), ${part.text}), 0)`);
    return sqlOf('number', `(CASE WHEN ${at} > 0 THEN ${at} + ${from} - 1 ELSE 0 END)::numeric`, args, facts);
  },
};

function side(name: 'LEFT' | 'RIGHT', evaluate: (text: string, length: number) => string): FunctionSpec {
  return {
    name, params: ['text', 'number'], result: 'text',
    evaluate: ([text, length]) => (given(text, length) ? evaluate(text as string, count(length, 0)) || null : null),
    sql: (args, compiler) => sqlText(`${name.toLowerCase()}(${args[0]!.text}, ${compiler.integer(args[1]!)})`, args),
  };
}

const MID: FunctionSpec = {
  name: 'MID', params: ['text', 'number', 'number'], result: 'text',
  evaluate([text, start, length]) {
    if (!given(text, start, length)) return null;
    const from = count(start, 1) - 1;
    return slice(text as string, from, from + count(length, 0)) || null;
  },
  sql: (args, compiler) =>
    sqlText(`substr(${args[0]!.text}, ${compiler.integer(args[1]!, 1)}, ${compiler.integer(args[2]!)})`, args),
};

function padding(name: 'LPAD' | 'RPAD'): FunctionSpec {
  const where = name === 'LPAD' ? 'left' : 'right';
  return {
    name, params: ['text', 'number', 'text'], optional: 1, result: 'text',
    evaluate([text, length, filler]) {
      if (!given(text, length)) return null;
      return pad(text as string, count(length, 0, MAX_PAD), filler === undefined ? ' ' : ((filler ?? '') as string), where) || null;
    },
    sql(args, compiler) {
      const [text, length, filler] = args as [Sql, Sql, Sql | undefined];
      const fill = !filler ? "' '" : filler.notNull ? filler.text : `COALESCE(${filler.text}, '')`;
      return sqlText(`${name.toLowerCase()}(${text.text}, ${compiler.integer(length, 0, MAX_PAD)}, ${fill})`, args);
    },
  };
}

const SUBSTITUTE: FunctionSpec = {
  name: 'SUBSTITUTE', params: ['text', 'text', 'text'], result: 'text', canFail: ([, from, to]) => mayGrow(from!, to!),
  evaluate([text, from, to]) {
    if (text === null || from === null) return text!;
    const parts = (text as string).split(from as string);
    const by = (to ?? '') as string;
    if (lengthOf(text as string) + (parts.length - 1) * (lengthOf(by) - lengthOf(from as string)) > MAX_TEXT) throw new FormulaRuntimeError('SUBSTITUTE made a text that is too long');
    return parts.join(by) || null;
  },
  sql(args, compiler, node) {
    if (!mayGrow(node.args[1]!, node.args[2]!)) {
      const [text, from, to] = args.map((arg, i) => (i === 0 || arg.notNull ? arg.text : `COALESCE(${arg.text}, '')`));
      return sqlText(`replace(${text}, ${from}, ${to})`, args);
    }
    const held = args.map((arg) => compiler.hold(arg));
    const [text, from, to] = held.map((arg, i) => (i === 0 || arg.notNull ? arg.text : `COALESCE(${arg.text}, '')`));
    const times = `(length(${text}) - length(replace(${text}, ${from}, ''))) / NULLIF(length(${from}), 0)`;
    const long = `COALESCE(length(${text}) + (${times})::bigint * (length(${to}) - length(${from})) > ${MAX_TEXT}, false)`;
    return sqlText(`(CASE WHEN NOT ${long} THEN replace(${text}, ${from}, ${to}) END)`, held, { error: long });
  },
};

/** One SUBSTITUTE inside another multiplies its text, up to a size that no database holds. */
function mayGrow(from: Node, to: Node): boolean {
  const known = (node: Node): string | null => (node.kind === 'const' && (typeof node.value === 'string' || node.value === null) ? node.value ?? '' : null);
  const [old, by] = [known(from), known(to)];
  return by === null || (by !== '' && (old === null || lengthOf(by) > lengthOf(old)));
}

const VALUE: FunctionSpec = {
  name: 'VALUE', params: ['text'], result: 'number', canFail: true,
  evaluate([text]) {
    if (text === null) return null;
    if (!isNumberText(text as string)) throw new FormulaRuntimeError('VALUE got text that is not a number');
    return Decimal.parse(text as string);
  },
  sql([text], compiler) {
    const x = compiler.hold(text!);
    const ok = isNumberTextSql(x.text);
    return sqlOf('number', `(CASE WHEN ${ok} THEN round(${x.text}::numeric, 39) END)`, [x], {
      scale: 39, digits: 300, error: `COALESCE(NOT ${ok}, false)`,
    });
  },
};

const ISNUMBER: FunctionSpec = {
  name: 'ISNUMBER', params: ['text'], result: 'boolean',
  evaluate: ([text]) => text !== null && isNumberText(text as string),
  sql([text], compiler) {
    const x = compiler.hold(text!);
    return sqlOf('boolean', `COALESCE(${isNumberTextSql(x.text)}, false)`, [x], { notNull: true });
  },
};

const TEXT_OF: readonly StaticType[] = ['number', 'date', 'datetime', 'time', 'picklist'];

const TEXT: FunctionSpec = {
  name: 'TEXT', params: ['any'], result: 'text', picklists: ['picklist'],
  check(call) {
    call.need(call.args[0]!, ...TEXT_OF);
    return 'text';
  },
  evaluate([value], _, node) {
    if (value === null || value === undefined) return null;
    if (value instanceof Decimal) return value.toString();
    const { type } = node.args[0]!;
    if (type === 'date') return formatDate(value as number);
    if (type === 'datetime') return formatInstant(value as number);
    return type === 'time' ? formatTime(value as number) : (value as string);
  },
  sql(args, compiler, node) {
    const { type } = node.args[0]!;
    const value = args[0]!;
    if (type === 'null') return compiler.constant(null, 'text');
    if (type === 'picklist') return { ...value, type: 'text' };
    const text = type === 'number' ? `trim_scale(${value.text})::text` : momentTextSql(value.text, type);
    return sqlOf('text', text, args, { notNull: value.notNull });
  },
};

const ISPICKVAL: FunctionSpec = {
  name: 'ISPICKVAL', params: ['picklist', 'literal'], result: 'boolean', picklists: ['picklist'],
  evaluate: ([value, wanted]) => value === wanted,
  sql(args) {
    const [value, wanted] = args as [Sql, Sql];
    const test = wanted.notNull ? `COALESCE(${value.text} = ${wanted.text}, false)` : `(${value.text} IS NULL)`;
    return sqlOf('boolean', test, args, { notNull: true });
  },
};

const INCLUDES: FunctionSpec = {
  name: 'INCLUDES', params: ['multipicklist', 'literal'], result: 'boolean', picklists: ['multipicklist'],
  check(call) {
    const [field, wanted] = call.args as [Node, Node];
    const values = isReference(field) ? field.def?.picklist : undefined;
    const known = !values || (wanted.kind === 'const' && values.some((v) => v.value === wanted.value));
    if (!known) call.fail(messages.includesValue(), wanted);
    return 'boolean';
  },
  evaluate: ([value, wanted]) => value !== null && (value as string).split(';').includes((wanted ?? '') as string),
  sql(args) {
    const [value, wanted] = args as [Sql, Sql];
    const part = `;${(wanted.known?.value as string | null) ?? ''};`;
    const test = `COALESCE(strpos(';' || ${value.text} || ';', ${quote(part)}) > 0, false)`;
    return sqlOf('boolean', test, args, { notNull: true });
  },
};

const CHR: FunctionSpec = {
  name: 'CHR', params: ['number'], result: 'text',
  evaluate([value]) {
    if (value === null) return null;
    const code = (value as Decimal).truncate().toNumber();
    return code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? null : String.fromCodePoint(code);
  },
  sql(args, compiler) {
    const code = compiler.holdText(`trunc(${args[0]!.text})`);
    return sqlOf('text', `(CASE WHEN ${code} BETWEEN 1 AND 55295 OR ${code} BETWEEN 57344 AND 1114111 THEN chr(${code}::integer) END)`, args);
  },
};

const CASESAFEID: FunctionSpec = {
  name: 'CASESAFEID', params: ['text'], result: 'text',
  evaluate: ([id]) => (id === null ? null : caseSafeId(id as string)),
  sql([id], compiler) {
    const x = compiler.hold(id!);
    const suffix = [0, 5, 10].map((from) => {
      const bits = [0, 1, 2, 3, 4].map((i) => `(ascii(substr(${x.text}, ${from + i + 1}, 1)) BETWEEN 65 AND 90)::integer * ${1 << i}`);
      return `substr('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', 1 + ${bits.join(' + ')}, 1)`;
    });
    return sqlOf('text', `(CASE WHEN length(${x.text}) = 15 THEN ${x.text} || ${suffix.join(' || ')} ELSE ${x.text} END)`, [x], {
      notNull: x.notNull,
    });
  },
};

const patterns = new Map<string, RegExp | null>();

/** A leading (?i) sets the flags. A pattern that cannot be read gives #Error!. */
function wholeText(source: string): RegExp {
  let pattern = patterns.get(source);
  if (pattern === undefined) {
    const lead = /^\(\?([ims]+)\)/.exec(source);
    try {
      pattern = new RegExp(`^(?:${lead ? source.slice(lead[0].length) : source})$`, lead?.[1] ?? '');
    } catch {
      pattern = null;
    }
    if (patterns.size >= 500) patterns.clear();
    patterns.set(source, pattern);
  }
  if (!pattern) throw new FormulaRuntimeError('REGEX got a pattern it cannot read');
  return pattern;
}

const MATCH_MS = 100;
/** Not an import: the browser reads this file too, for the names of the functions, and has no such module. */
const vm = typeof process === 'undefined' ? null : process.getBuiltinModule('node:vm');
const trial: { pattern: RegExp; text: string } = { pattern: /^$/, text: '' };
const trialContext = vm?.createContext(trial);
const TRY_IT = vm && new vm.Script('pattern.test(text)');

/** How often a pattern took too long lately. A list or an import reads one for every row, and each try holds up the server. */
const slow = new Map<string, { times: number; readonly until: number }>();
const SLOW_TRIES = 5;
const SLOW_FOR_MS = 60_000;

function tooSlow(source: string): boolean {
  const found = slow.get(source);
  if (found && found.until < Date.now()) slow.delete(source);
  return (slow.get(source)?.times ?? 0) >= SLOW_TRIES;
}

function wasSlow(source: string): void {
  if (slow.size >= 500) slow.clear();
  const found = slow.get(source) ?? { times: 0, until: Date.now() + SLOW_FOR_MS };
  found.times += 1;
  slow.set(source, found);
}

/**
 * A pattern such as (a+)+b needs twice as long for each letter more. On a short text it is the parts of the pattern that count:
 * a*a*a*a*a*a*a*a*b and (a|[ab])(a|[ab])(a|[ab])(a|[ab])c need twice as long or more for each part more.
 */
const isSurelyQuick = ({ source }: RegExp, text: string): boolean => text.length <= 20 && !/\)[*+{]/.test(source) && (source.match(/[*+?{|]/g)?.length ?? 0) <= 3;

/** A pattern that takes long would hold up the whole server, so it is stopped. The clock for that costs a fifth of a millisecond. */
function matches(pattern: RegExp, text: string): boolean {
  if (!TRY_IT || !trialContext || isSurelyQuick(pattern, text)) return pattern.test(text);
  if (tooSlow(pattern.source)) throw new FormulaRuntimeError('Regex too complicated');
  Object.assign(trial, { pattern, text });
  try {
    return TRY_IT.runInContext(trialContext, { timeout: MATCH_MS }) as boolean;
  } catch (error) {
    if ((error as { code?: string }).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw error;
    wasSlow(pattern.source);
    throw new FormulaRuntimeError('Regex too complicated');
  }
}

/** Counted from both ends: a pattern for the spaces at the end looks at every row of spaces inside the text as well, again and again. */
function withoutSpaces(text: string): string {
  let [from, to] = [0, text.length];
  while (text[from] === ' ') from += 1;
  while (to > from && text[to - 1] === ' ') to -= 1;
  return text.slice(from, to);
}

const REGEX: FunctionSpec = {
  name: 'REGEX', params: ['text', 'text'], result: 'boolean', only: 'output', canFail: true,
  evaluate: ([text, pattern]) => matches(wholeText((pattern ?? '') as string), (text ?? '') as string),
};

const locale = true;

export const TEXT_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: 'ASCII', params: ['text'], result: 'number',
    evaluate: ([text]) => (text === null ? null : Decimal.from((text as string).codePointAt(0)!)),
    sql: (args) => sqlOf('number', `ascii(${args[0]!.text})::numeric`, args, { notNull: args[0]!.notNull, scale: 0, digits: 7 }),
  },
  search('BEGINS', (text, part) => text.startsWith(part), 'starts_with($t, $p)'),
  CASESAFEID, CHR,
  search('CONTAINS', (text, part) => text.includes(part), '(strpos($t, $p) > 0)'),
  FIND,
  outputOnly('HTMLENCODE', escapeHtml),
  INCLUDES,
  plain('INITCAP', initCap, 'initcap($x)'),
  ISNUMBER, ISPICKVAL,
  outputOnly('JSENCODE', escapeScript),
  outputOnly('JSINHTMLENCODE', (text) => escapeScript(escapeHtml(text))),
  side('LEFT', (text, length) => slice(text, 0, length)),
  {
    name: 'LEN', params: ['text'], result: 'number',
    evaluate: ([text]) => Decimal.from(text === null ? 0 : lengthOf(text as string)),
    sql: (args) => sqlOf('number', `COALESCE(length(${args[0]!.text}), 0)::numeric`, args, { notNull: true, scale: 0, digits: 9 }),
  },
  plain('LOWER', lower, 'lower($x)', false, locale),
  padding('LPAD'), MID, REGEX,
  plain('REVERSE', reverse, 'reverse($x)'),
  side('RIGHT', (text, length) => (length === 0 ? '' : slice(text, -length))),
  padding('RPAD'), SUBSTITUTE, TEXT,
  plain('TRIM', withoutSpaces, 'btrim($x)', true),
  plain('UPPER', upper, 'upper($x)', false, locale),
  outputOnly('URLENCODE', encodeUrl),
  VALUE,
];
