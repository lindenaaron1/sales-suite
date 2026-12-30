/** Text helpers that count and compare whole characters, as PostgreSQL does, instead of JavaScript's half characters. */

const SURROGATE = /[\ud800-\udfff]/;

export function characters(text: string): readonly string[] | string {
  return SURROGATE.test(text) ? Array.from(text) : text;
}

function join(part: readonly string[] | string): string {
  return typeof part === 'string' ? part : part.join('');
}

export function lengthOf(text: string): number {
  return characters(text).length;
}

export function slice(text: string, start: number, end?: number): string {
  return join(characters(text).slice(start, end));
}

export function reverse(text: string): string {
  return Array.from(text).reverse().join('');
}

/** By character code, the order of PostgreSQL's "C" collation. */
export function compareText(a: string, b: string): number {
  if (!SURROGATE.test(a) && !SURROGATE.test(b)) return a < b ? -1 : a > b ? 1 : 0;
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const difference = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return x.length - y.length;
}

/** The place of `search` counted from 1, looking from character `start` on; 0 when it is not there. */
export function find(search: string, text: string, start = 1): number {
  const from = slice(text, start - 1);
  const at = from.indexOf(search);
  return at < 0 ? 0 : lengthOf(from.slice(0, at)) + start;
}

/** One character stays one character: the database does not turn a sharp s into SS either. */
function mapCase(text: string, change: (char: string) => string): string {
  let result = '';
  for (const char of text) {
    const changed = change(char);
    result += lengthOf(changed) === 1 ? changed : char;
  }
  return result;
}

export function upper(text: string): string {
  return mapCase(text, (char) => char.toUpperCase());
}

export function lower(text: string): string {
  return mapCase(text, (char) => char.toLowerCase());
}

export function initCap(text: string): string {
  return text.replace(/[\p{L}\p{N}]+/gu, (word) => upper(slice(word, 0, 1)) + lower(slice(word, 1)));
}

/** Longer than any formula result can be; it keeps a wrong length from filling the memory. */
export const MAX_PAD = 3_900;

export function pad(text: string, length: number, filler: string, side: 'left' | 'right'): string {
  const missing = length - lengthOf(text);
  if (missing <= 0) return slice(text, 0, Math.max(length, 0));
  if (!filler) return text;
  const fill = slice(filler.repeat(Math.ceil(missing / lengthOf(filler))), 0, missing);
  return side === 'left' ? fill + text : text + fill;
}

const ID_SUFFIX = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';

/** Adds the three characters that say which of the 15 are capitals. Anything that is not 15 characters stays as it is. */
export function caseSafeId(id: string): string {
  if (lengthOf(id) !== 15) return id;
  let suffix = '';
  for (let block = 0; block < 3; block += 1) {
    let bits = 0;
    for (let i = 0; i < 5; i += 1) if (/[A-Z]/.test(slice(id, block * 5 + i, block * 5 + i + 1))) bits += 1 << i;
    suffix += ID_SUFFIX[bits]!;
  }
  return id + suffix;
}

/** What VALUE and ISNUMBER take for a number, in a form both JavaScript and PostgreSQL read the same way. */
const NUMBER_TEXT = '^[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][+-]?[0-9]{1,2})?$';
const NUMBER_PATTERN = new RegExp(NUMBER_TEXT);
const NUMBER_LENGTH = 200;

export function isNumberText(text: string): boolean {
  return text.length <= NUMBER_LENGTH && NUMBER_PATTERN.test(text);
}

export function isNumberTextSql(text: string): string {
  return `(length(${text}) <= ${NUMBER_LENGTH} AND ${text} ~ '${NUMBER_TEXT}')`;
}

const SCRIPT_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\', "'": "\\'", '"': '\\"', '\n': '\\n', '\r': '\\r', '\u2028': '\\n', '\u2029': '\\u2029', '<': '\\u003C',
  '>': '\\u003E', '*': '\\*', '!--': '\\!--', '/*': '\\/\\*', '*/': '\\*\\/', '&#39;': '\\&#39;',
};

export function escapeScript(text: string): string {
  return text.replace(/!--|\/\*|\*\/|&#39;|[\\'"\n\r\u2028\u2029<>*]/g, (found) => SCRIPT_ESCAPES[found]!);
}

/** Form encoding, for URLENCODE: a space becomes a plus. */
export function encodeUrl(text: string): string {
  return new URLSearchParams([['', text]]).toString().slice(1);
}
