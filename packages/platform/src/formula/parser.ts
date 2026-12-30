import { tokenize, type Token } from './lexer.js';
import { errorAt, messages } from './messages.js';
import type { Ast, BinaryOperator, FormulaError } from './types.js';

export type ParseResult = { readonly ast: Ast; readonly errors?: undefined } | { readonly errors: FormulaError[]; readonly ast?: undefined };

/**
 * From loosest to tightest. `&` binds like `+`. Unlike in most languages, `^` binds looser than `*` and a minus sign, and
 * goes from left to right: 2*3^2 is 36, -2^2 is 4 and 2^3^2 is 64. `/` ranks like `*`.
 */
const LEVELS: readonly Readonly<Record<string, BinaryOperator>>[] = [
  { '||': '||' },
  { '&&': '&&' },
  { '=': '=', '==': '=', '<>': '<>', '!=': '<>' },
  { '<': '<', '>': '>', '<=': '<=', '>=': '>=' },
  { '+': '+', '-': '-', '&': '&' },
  { '^': '^' },
  { '*': '*', '/': '/' },
];

const MAX_DEPTH = 200;

class ParseFailure extends Error {
  constructor(readonly detail: string, readonly start: number, readonly end: number) {
    super(detail);
  }
}

class Parser {
  private at = 0;
  private depth = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  formula(): Ast {
    const ast = this.expression();
    const next = this.peek();
    if (next.kind !== 'end') {
      const plain = next.kind === 'ident';
      throw new ParseFailure(messages.extra(plain ? next.value : `'${shown(next)}'`), next.start, next.end);
    }
    return ast;
  }

  private expression(): Ast {
    this.depth += 1;
    const next = this.peek();
    if (this.depth > MAX_DEPTH) throw new ParseFailure(messages.syntax(), next.start, next.end);
    const ast = this.binary(0);
    this.depth -= 1;
    return ast;
  }

  private binary(level: number): Ast {
    const operators = LEVELS[level];
    if (!operators) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const next = this.peek();
      const op = next.kind === 'symbol' ? operators[next.value] : undefined;
      if (!op) return left;
      this.at += 1;
      const right = this.binary(level + 1);
      left = { kind: 'binary', op, left, right, start: left.start, end: right.end };
    }
  }

  private unary(): Ast {
    const next = this.peek();
    const op =
      next.kind === 'symbol' && (next.value === '-' || next.value === '+') ? next.value
      : (next.kind === 'symbol' && next.value === '!') || (next.kind === 'ident' && /^not$/i.test(next.value)) ? 'NOT'
      : null;
    if (!op) return this.primary();
    this.at += 1;
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new ParseFailure(messages.syntax(), next.start, next.end);
    const arg = this.unary();
    this.depth -= 1;
    return { kind: 'unary', op, arg, start: next.start, end: arg.end };
  }

  private primary(): Ast {
    const token = this.peek();
    const { start, end } = token;
    this.at += 1;
    switch (token.kind) {
      case 'number':
        return { kind: 'number', value: token.value, start, end };
      case 'text':
        return { kind: 'text', value: token.value, start, end };
      case 'merge':
        if (token.value) return { kind: 'field', path: token.value, start, end };
        break;
      case 'ident':
        if (this.peek().value === '(' && this.peek().kind === 'symbol') return this.call(token);
        if (/^(true|false)$/i.test(token.value)) return { kind: 'boolean', value: /^t/i.test(token.value), start, end };
        if (/^null$/i.test(token.value)) return { kind: 'null', start, end };
        return { kind: 'field', path: token.value, start, end };
      case 'symbol':
        if (token.value === '(') {
          const inner = this.expression();
          const close = this.expect(')');
          return { ...inner, start, end: close.end };
        }
        break;
      case 'end':
        break;
    }
    throw new ParseFailure(messages.found(shown(token)), start, end);
  }

  private call(name: Token): Ast {
    this.at += 1;
    const args: Ast[] = [];
    if (this.peek().value !== ')' || this.peek().kind !== 'symbol') {
      args.push(this.expression());
      while (this.peek().kind === 'symbol' && this.peek().value === ',') {
        this.at += 1;
        args.push(this.expression());
      }
    }
    const close = this.expect(')');
    return { kind: 'call', name: name.value.toUpperCase(), args, start: name.start, end: close.end };
  }

  private expect(symbol: string): Token {
    const token = this.peek();
    if (token.kind !== 'symbol' || token.value !== symbol) {
      throw new ParseFailure(messages.missing(symbol), token.start, token.end);
    }
    this.at += 1;
    return token;
  }

  private peek(): Token {
    return this.tokens[Math.min(this.at, this.tokens.length - 1)]!;
  }
}

function shown(token: Token): string {
  return token.kind === 'text' ? `"${token.value}"` : token.value;
}

const CACHE_LIMIT = 2_000;
const cache = new Map<string, ParseResult>();

/** Turns a formula's text into a tree. The result is remembered by text. */
export function parseFormula(source: string): ParseResult {
  const known = cache.get(source);
  if (known) return known;
  const result = parse(source);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(source, result);
  return result;
}

function parse(source: string): ParseResult {
  const lexed = tokenize(source);
  if ('error' in lexed) return { errors: [lexed.error] };
  try {
    return { ast: new Parser(lexed.tokens).formula() };
  } catch (error) {
    if (!(error instanceof ParseFailure)) throw error;
    return { errors: [errorAt(source, error.detail, error.start, error.end)] };
  }
}
