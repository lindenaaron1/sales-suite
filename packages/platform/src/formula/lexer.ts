import { errorAt, messages } from './messages.js';
import type { FormulaError } from './types.js';

export type TokenKind = 'number' | 'text' | 'ident' | 'merge' | 'symbol' | 'end';

export interface Token {
  readonly kind: TokenKind;
  /** The symbol, the name, the digits, or the text's value. */
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

const SYMBOLS = ['<>', '!=', '==', '<=', '>=', '&&', '||', '(', ')', ',', '+', '-', '*', '/', '^', '&', '=', '<', '>', '!'];

const SPACE = /[\s\u00a0]+/y;
const COMMENT = /\/\*[\s\S]*?\*\//y;
const NUMBER = /\d+(?:\.\d+)?|\.\d+/y;
const IDENT = /[A-Za-z$][A-Za-z0-9$_:.#]*/y;
/** `{!Get_Lead.Status}`, the way flows and buttons write a field. */
const MERGE = /\{!([^{}]*)\}/y;

export function tokenize(source: string): { tokens: Token[] } | { error: FormulaError } {
  const tokens: Token[] = [];
  let at = 0;
  const match = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    return pattern.exec(source);
  };
  const push = (kind: TokenKind, value: string, end: number): void => {
    tokens.push({ kind, value, start: at, end });
    at = end;
  };

  while (at < source.length) {
    const skipped = match(SPACE) ?? match(COMMENT);
    if (skipped) {
      at += skipped[0].length;
      continue;
    }
    const char = source[at]!;
    if (char === '"' || char === "'") {
      const text = readText(source, at);
      if ('error' in text) return text;
      push('text', text.value, text.end);
      continue;
    }
    const number = match(NUMBER);
    if (number) {
      push('number', number[0], at + number[0].length);
      continue;
    }
    const ident = match(IDENT);
    if (ident) {
      push('ident', ident[0], at + ident[0].length);
      continue;
    }
    const merge = match(MERGE);
    if (merge) {
      push('merge', merge[1]!.trim(), at + merge[0].length);
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, at));
    if (!symbol) return { error: errorAt(source, messages.found(char), at, at + 1) };
    push('symbol', symbol, at + symbol.length);
  }
  push('end', 'end of formula', at);
  return { tokens };
}

/** Check Syntax accepts \n \r \t \" \' \\ after a backslash, but only turns the quotes and the backslash into characters. */
function readText(source: string, start: number): { value: string; end: number } | { error: FormulaError } {
  const quote = source[start]!;
  let value = '';
  for (let at = start + 1; at < source.length; at += 1) {
    const char = source[at]!;
    if (char === quote) return { value, end: at + 1 };
    if (char === '\n' || char === '\r') return { error: errorAt(source, messages.syntax(), start, at) };
    if (char !== '\\') {
      value += char;
      continue;
    }
    const next = source[at + 1];
    if (next === undefined || !'nrtNRT"\'\\'.includes(next)) {
      return { error: errorAt(source, messages.syntax(), at, Math.min(at + 2, source.length)) };
    }
    value += next === '"' || next === "'" || next === '\\' ? next : `\\${next}`;
    at += 1;
  }
  return { error: errorAt(source, messages.missing(quote), start, source.length) };
}
