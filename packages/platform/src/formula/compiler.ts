import { bindField } from './bind.js';
import { assertTimeZone } from './datetime.js';
import { Decimal, MAX_SCALE } from './decimal.js';
import { Evaluator } from './evaluate.js';
import type { ParamType } from './functions/spec.js';
import { MAX_DIGITS, MAX_LENGTH } from './limits.js';
import { errorAt, messages } from './messages.js';
import { markupToHtmlSql, stripMarkupSql } from './markup.js';
import type { CallNode, Node, ReferenceNode } from './nodes.js';
import { either, pgType, quote, sqlOf, wireText, type Sql } from './sql.js';
import {
  FormulaCompileError, FormulaRuntimeError, type CompileContext, type EvaluationContext, type FormulaEnv,
  type StaticType, type Value,
} from './types.js';
import { resultForm, type ResultForm } from './values.js';

/** An expression used in several places, kept once. A text refers to it as NUL, number, NUL. */
interface Shared {
  readonly text: string;
  readonly length: number;
}

const HOLD_FROM = 40;

/**
 * Turns bound formulas into PostgreSQL expressions. Parts that do not depend on the record ($User, NOW, constants) are
 * worked out here first, so the SQL holds only what differs from record to record.
 */
export class Compiler {
  readonly shared: Shared[] = [];
  private readonly references = new Map<string, Sql>();
  private readonly params: string[] = [];
  private readonly placeholders = new Map<string, string>();
  private readonly columns = new Map<string, string>();
  private html = false;

  constructor(readonly env: FormulaEnv, readonly context: CompileContext) {
    assertTimeZone(context.timeZone);
  }

  /** A whole formula: its final value and, when it can fail, the condition for #Error!. */
  root(node: Node, form: ResultForm): { text: string; error: string | null } {
    this.html = node.html;
    const sql = this.compile(node);
    const value = this.finish(sql, form, node.html);
    const error = sql.error === null ? null : this.holdText(sql.error);
    return { text: error === null ? value : `CASE WHEN ${error} THEN NULL ELSE ${value} END`, error };
  }

  private finish(sql: Sql, form: ResultForm, html: boolean): string {
    switch (sql.type) {
      case 'boolean':
        return sql.notNull ? sql.text : `COALESCE(${sql.text}, false)`;
      case 'number': {
        const shown = form.percent ? `(${sql.text} * 100)` : sql.text;
        return form.scale === undefined ? shown : `round(${shown}, ${Math.trunc(form.scale)})`;
      }
      case 'text':
        return html ? markupToHtmlSql(sql.text) : sql.text;
      default:
        return sql.text;
    }
  }

  compile(node: Node): Sql {
    // As in the evaluator: a loop follows the first arguments, so that a long sum cannot use up the stack.
    const waiting: CallNode[] = [];
    let at = node;
    while (at.kind === 'call' && !at.constant && at.spec.sql && at.args.length > 0 && at.args[0]!.type !== 'null') {
      waiting.push(at);
      at = at.args[0]!;
    }
    let sql = this.single(at);
    for (let call = waiting.pop(); call; call = waiting.pop()) sql = inBounds(this.call(call, sql), call);
    return sql;
  }

  private single(node: Node): Sql {
    if (node.kind === 'const') return this.constant(node.value, node.type, true);
    if (node.constant) return this.known(node);
    if (node.kind !== 'call') return this.reference(node);
    const { spec } = node;
    if (!spec.sql && !spec.sqlNode) {
      throw new FormulaCompileError([errorAt('', messages.notAllowed(spec.name), node.start, node.end)]);
    }
    return inBounds(spec.sqlNode ? spec.sqlNode(node, this) : this.call(node), node);
  }

  /** `first` is the first argument when it is compiled already. */
  private call(node: CallNode, first?: Sql): Sql {
    const args = node.args.map((arg, i) => (i === 0 ? first : undefined)
      ?? this.compileAs(arg, node.spec.nullAs?.(node, i) ?? node.spec.params?.[i] ?? node.spec.rest));
    if (args.length === 0 || args.some((arg) => !arg.known)) return node.spec.sql!(args, this, node);
    // PostgreSQL works constants out while it plans, even in a branch it never takes, and would stop at VALUE('abc').
    const constants = node.args.map((arg, i) => ({ ...arg, kind: 'const' as const, value: args[i]!.known!.value }));
    const result = this.known({ ...node, args: constants });
    return { ...result, error: either(result.error, ...args.map((arg) => arg.error)) };
  }

  /** Gives a bare null the type of its place, which PostgreSQL needs to know. */
  compileAs(node: Node, type: ParamType | undefined): Sql {
    if (node.type !== 'null' || !type) return this.compile(node);
    return this.constant(null, type === 'literal' ? 'text' : type);
  }

  constant(value: Value, type: StaticType, literal = false): Sql {
    const base = { type, error: null, known: { value }, notNull: value !== null };
    if (value === null) return { ...base, text: `NULL::${pgType(type)}`, scale: 0, digits: 1 };
    if (typeof value === 'boolean') return { ...base, text: String(value), scale: 0, digits: 1 };
    const wire = wireText(value, type);
    const text = literal
      ? type === 'text' ? `${quote(wire)}::text` : `${quote(wire)}::${pgType(type)}`
      : this.parameter(wire, type);
    const size = value instanceof Decimal ? { scale: value.scale, digits: wire.length } : { scale: 0, digits: 1 };
    return { ...base, ...size, text };
  }

  /** A mark that becomes a query parameter only when it is still there at the end: PostgreSQL refuses unused ones. */
  private parameter(wire: string, type: StaticType): string {
    let index = this.params.indexOf(wire);
    if (index < 0) index = this.params.push(wire) - 1;
    const text = `\x02${index}\x02::text`;
    return type === 'text' ? text : `${text}::${pgType(type)}`;
  }

  /** Puts the query's own parameters into finished SQL. */
  withParams(sql: string): string {
    return sql.replace(/\x02(\d+)\x02/g, (_, index: string) => {
      const known = this.placeholders.get(index) ?? this.context.param(this.params[Number(index)]!);
      this.placeholders.set(index, known);
      return known;
    });
  }

  /** The value of an expression over constants, $User and the clock. */
  private known(node: Node): Sql {
    try {
      const evaluator = new Evaluator(this.env, this.asEvaluation(), this.html);
      return this.constant(evaluator.evaluate(node), node.type === 'null' ? 'text' : node.type);
    } catch (error) {
      if (!(error instanceof FormulaRuntimeError)) throw error;
      return { ...this.constant(null, node.type), known: undefined, error: 'true' };
    }
  }

  private asEvaluation(): EvaluationContext {
    const values = (path: string): never => {
      throw new Error(`${path} differs from record to record`);
    };
    return { ...this.context, values };
  }

  timeZone(): string {
    return this.parameter(this.context.timeZone, 'text');
  }

  /** The caller's SQL for a stored field. */
  column(path: string): string {
    let text = this.columns.get(path);
    if (text === undefined) {
      text = `(${this.context.column(path)})`;
      this.columns.set(path, text);
    }
    return text;
  }

  private reference(node: ReferenceNode): Sql {
    const key = `${node.path}|${node.type}|${this.html}`;
    let sql = this.references.get(key);
    if (!sql) {
      sql = node.kind === 'formula' ? this.hold(this.compile(node.body)) : this.stored(node);
      this.references.set(key, sql);
    }
    if (node.type === 'number' && node.blankAsZero && !sql.notNull) {
      return { ...sql, text: `COALESCE(${sql.text}, 0)`, notNull: true };
    }
    if (node.type === 'boolean' && !sql.notNull) return { ...sql, text: `COALESCE(${sql.text}, false)`, notNull: true };
    return sql;
  }

  private stored(node: ReferenceNode): Sql {
    const column = node.kind === 'computed' ? this.computed(node) : this.column(node.path);
    const value = `${column}::${pgType(node.type)}`;
    switch (node.type) {
      case 'number': {
        const scale = Math.min(node.def?.scale ?? 18, MAX_SCALE) + (node.percent ? 2 : 0);
        return sqlOf('number', node.percent ? `(${value} * 0.01)` : value, [], { scale, digits: 40 });
      }
      case 'boolean':
        return sqlOf('boolean', `COALESCE(${value}, false)`, [], { notNull: true });
      case 'text': case 'picklist': case 'multipicklist':
        return sqlOf(node.type, `NULLIF(${this.html ? stripMarkupSql(value) : value}, '')`, []);
      default:
        return sqlOf(node.type, value, []);
    }
  }

  private computed(node: Extract<ReferenceNode, { kind: 'computed' }>): string {
    const { now, timeZone, user } = this.context;
    const text = node.fn.sql({
      field: node.def!, path: node.path, now, timeZone, user,
      column: (path) => this.fieldColumn(node.prefix + path),
      param: (value) => `${this.parameter(value, 'text')}`,
    });
    return this.holdText(`(${text})`);
  }

  /** A stored or formula field in its own form, for a locked function. */
  private fieldColumn(path: string): string {
    const def = this.env.field(path);
    if (def?.type !== 'formula') return this.column(path);
    const { node } = bindField(path, this.env);
    const html = this.html;
    const { text } = this.root(node, resultForm(def));
    this.html = html;
    return this.holdText(`(${text})`);
  }

  /** Lets an expression be used several times without repeating it. */
  hold(sql: Sql): Sql {
    if (sql.known) return sql;
    return { ...sql, text: this.holdText(sql.text), error: sql.error === null ? null : this.holdText(sql.error) };
  }

  holdText(text: string): string {
    const length = expandedLength(text, this.shared);
    if (length < HOLD_FROM || /^\0\d+\0$/.test(text)) return text;
    this.shared.push({ text, length });
    return `\0${this.shared.length - 1}\0`;
  }

  /** A whole number for text positions and lengths, kept inside what PostgreSQL's functions take. */
  integer(sql: Sql, least = 0, most = MAX_LENGTH): string {
    if (sql.known) {
      const { value } = sql.known;
      if (value === null) return 'NULL::integer';
      return String(Math.min(Math.max((value as Decimal).truncate().toNumber(), least), most));
    }
    return `numeric_smaller(numeric_larger(trunc(${sql.text}), ${least}), ${most})::integer`;
  }
}

function inBounds(sql: Sql, { start, end }: Node): Sql {
  if (sql.digits <= MAX_DIGITS) return sql;
  throw new FormulaCompileError([errorAt('', messages.tooBig(sql.digits, MAX_DIGITS), start, end)]);
}

const REFERENCE = /\0(\d+)\0/g;

function expandedLength(text: string, shared: readonly Shared[]): number {
  let length = text.length;
  for (const [mark, index] of text.matchAll(REFERENCE)) length += shared[Number(index)]!.length - mark.length;
  return length;
}
