import { functionSpec, operatorSpec } from './functions/registry.js';
import type { CallCheck, FunctionSpec, ParamType } from './functions/spec.js';
import { errorAt, messages, typeLabel } from './messages.js';
import { isReference, type Node } from './nodes.js';
import { Decimal } from './decimal.js';
import { parseFormula } from './parser.js';
import {
  builtInGlobal, canonicalPath, isGlobalPath, ORIGIN_INSTANT, pathPrefix, resultFieldType, staticType,
} from './resolve.js';
import type { Ast, FormulaEnv, FormulaError, StaticType } from './types.js';

export interface Bound {
  readonly node: Node;
  readonly errors: readonly FormulaError[];
  /** Paths as written in this formula itself, without what its formula fields use. */
  readonly fields: readonly string[];
  readonly functions: readonly string[];
}

class CheckFailure extends Error {
  constructor(readonly detail: string, readonly start: number, readonly end: number) {
    super(detail);
  }
}

/** What stays the same while one environment is in use: formula fields are worked out once per path. */
interface Session {
  readonly env: FormulaEnv;
  readonly formulas: Map<string, Node | CheckFailure>;
  readonly open: Set<string>;
}

interface Scope {
  readonly session: Session;
  readonly source: string;
  readonly prefix: string;
  readonly blankAsZero: boolean;
  readonly kind: FormulaEnv['kind'];
  readonly errors: FormulaError[];
  readonly fields: Set<string>;
  readonly functions: Set<string>;
}

interface State {
  readonly session: Session;
  readonly bound: Map<string, Bound>;
}

/** An editor checks a new text at every keystroke. */
const REMEMBERED = 2_000;

const sessions = new WeakMap<FormulaEnv, State>();
const fieldStates = new WeakMap<FormulaEnv, State>();

/** Checks a formula against the fields and functions there are, and gives the tree that is evaluated and compiled. */
export function bindFormula(source: string, env: FormulaEnv): Bound {
  const known = stateOf(env);
  let bound = known.bound.get(source);
  if (!bound) {
    bound = bindSource(source, known.session, '', env.blankAsZero, env.kind);
    if (known.bound.size >= REMEMBERED) known.bound.clear();
    known.bound.set(source, bound);
  }
  return bound;
}

export function bindAst(ast: Ast, env: FormulaEnv): Bound {
  return bindTree(ast, '', stateOf(env).session, '', env.blankAsZero, env.kind);
}

/** A field as a formula of one name: what lists and reports ask for. */
export function bindField(path: string, env: FormulaEnv): Bound {
  let state = fieldStates.get(env);
  if (!state) {
    state = stateOf({ ...env, picklistAsText: true });
    fieldStates.set(env, state);
  }
  let bound = state.bound.get(path);
  if (!bound) {
    const ast: Ast = { kind: 'field', path, start: 0, end: path.length };
    bound = bindTree(ast, path, state.session, '', false, undefined);
    state.bound.set(path, bound);
  }
  return bound;
}

function stateOf(env: FormulaEnv): State {
  let state = sessions.get(env);
  if (!state) {
    state = { session: { env, formulas: new Map(), open: new Set() }, bound: new Map() };
    sessions.set(env, state);
  }
  return state;
}

function bindSource(source: string, session: Session, prefix: string, blankAsZero: boolean, kind: FormulaEnv['kind']): Bound {
  const parsed = parseFormula(source);
  if (parsed.errors) return { node: failed(0, source.length), errors: parsed.errors, fields: [], functions: [] };
  return bindTree(parsed.ast, source, session, prefix, blankAsZero, kind);
}

function bindTree(
  ast: Ast, source: string, session: Session, prefix: string, blankAsZero: boolean, kind: FormulaEnv['kind'],
): Bound {
  const scope: Scope = {
    session, source, prefix, blankAsZero, kind, errors: [], fields: new Set(), functions: new Set(),
  };
  let node = bind(ast, scope);
  node = withoutPicklist(node, scope) ?? failed(node.start, node.end);
  return { node, errors: scope.errors, fields: [...scope.fields], functions: [...scope.functions] };
}

function failed(start: number, end: number): Node {
  return { kind: 'const', value: null, type: 'any', start, end, constant: true, canFail: false, html: false };
}

function bind(ast: Ast, scope: Scope): Node {
  return reported(ast, scope, () => bindNode(ast, scope));
}

/** Notes an error and goes on, so that one check finds them all. */
function reported(ast: Ast, scope: Scope, work: () => Node): Node {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof CheckFailure)) throw error;
    scope.errors.push(errorAt(scope.source, error.detail, error.start, error.end));
    return failed(ast.start, ast.end);
  }
}

function bindNode(ast: Ast, scope: Scope): Node {
  const base = { start: ast.start, end: ast.end, constant: true, canFail: false, html: false };
  switch (ast.kind) {
    case 'number':
      return { ...base, kind: 'const', type: 'number', value: Decimal.parse(ast.value)! };
    case 'text':
      return { ...base, kind: 'const', type: 'text', value: ast.value || null };
    case 'boolean':
      return { ...base, kind: 'const', type: 'boolean', value: ast.value };
    case 'null':
      return { ...base, kind: 'const', type: 'null', value: null };
    case 'field':
      scope.fields.add(ast.path);
      return bindPath(ast.path, ast, scope);
    case 'call': {
      const spec = functionSpec(ast.name);
      if (!spec) throw new CheckFailure(messages.noFunction(ast.name), ast.start, ast.end);
      scope.functions.add(spec.name);
      return bindCall(spec, spec.name, ast.args, ast, scope);
    }
    case 'unary':
      if (ast.op === 'NOT') scope.functions.add('NOT');
      return bindCall(operatorSpec(ast.op === 'NOT' ? 'NOT' : `unary${ast.op}`), ast.op, [ast.arg], ast, scope);
    case 'binary':
      return bindBinary(ast, scope);
  }
}

type BinaryAst = Extract<Ast, { kind: 'binary' }>;

/**
 * a + b + c is a tree that leans to the left, as deep as the formula has terms. It is walked in a loop, because a call for
 * each term could use up the stack. A run of one joining operator ("a" & b & "c") becomes a single call.
 */
function bindBinary(ast: BinaryAst, scope: Scope): Node {
  const steps: { readonly at: BinaryAst; readonly rights: Ast[] }[] = [];
  let left: Ast = ast;
  while (left.kind === 'binary') {
    const at: BinaryAst = left;
    const rights = [at.right];
    let next = at.left;
    while (JOINING.has(at.op) && next.kind === 'binary' && next.op === at.op) {
      rights.push(next.right);
      next = next.left;
    }
    steps.push({ at, rights: rights.reverse() });
    left = next;
  }
  let node = bind(left, scope);
  for (const { at, rights } of steps.reverse()) {
    const first = node;
    node = reported(at, scope, () => bindCall(operatorSpec(at.op), at.op, rights, at, scope, first));
  }
  return node;
}

const JOINING: ReadonlySet<string> = new Set(['&', '&&', '||']);

function bindCall(spec: FunctionSpec, owner: string, argAsts: readonly Ast[], at: Ast, scope: Scope, first?: Node): Node {
  let args = [...(first ? [first] : []), ...argAsts.map((arg) => bind(arg, scope))];
  if (spec.only && (scope.kind === 'formulaField' || scope.kind === 'defaultValue')) {
    throw new CheckFailure(messages.notAllowed(spec.name), at.start, at.end);
  }
  args = args.map((arg, index) => {
    const accepted = index === 0 && (spec.picklists as readonly StaticType[] | undefined)?.includes(arg.type);
    return accepted || (arg.type === 'location' && spec.name === 'DISTANCE') ? arg
      : withoutPicklist(arg, scope) ?? failed(arg.start, arg.end);
  });

  const call: CallCheck = {
    owner, args, kind: scope.kind,
    fail(message, node) {
      throw new CheckFailure(message, (node ?? at).start, (node ?? at).end);
    },
    need(arg, ...types) {
      if (!fits(arg, types)) {
        this.fail(messages.argType(owner, types.map(typeLabel).join(', '), typeLabel(arg.type)), arg);
      }
    },
  };
  checkCount(spec, call);
  args.forEach((arg, index) => {
    const type = spec.params?.[index] ?? (index >= (spec.params?.length ?? 0) ? spec.rest : undefined);
    if (type) call.need(arg, type);
  });
  const type = spec.check ? spec.check(call) : spec.result;
  if (spec.name === '+' && type === 'text') {
    // Text joined with + is one call as well, however long: nested calls would be too deep for PostgreSQL.
    spec = operatorSpec('&');
    const before = args[0]!;
    if (before.kind === 'call' && before.spec === spec) args = [...before.args, ...args.slice(1)];
  }

  const canFail = typeof spec.canFail === 'function' ? spec.canFail(args) : spec.canFail === true;
  return {
    kind: 'call', name: spec.name, spec, args, type, start: at.start, end: at.end,
    constant: spec.only !== 'change' && args.every((a) => a.constant),
    canFail: canFail || args.some((a) => a.canFail),
    html: spec.html === true || args.some((a) => a.html),
  };
}

function checkCount(spec: FunctionSpec, call: CallCheck): void {
  if (!spec.params && !spec.rest) return;
  const most = spec.params?.length ?? 0;
  const least = most - (spec.optional ?? 0);
  const count = call.args.length;
  if (count < least || (count > most && !spec.rest)) {
    call.fail(messages.argCount(call.owner, count < least ? least : most, count));
  }
}

function fits(arg: Node, types: readonly ParamType[]): boolean {
  if (types.includes('literal') && arg.kind === 'const' && arg.type === 'text') return true;
  return types.includes('any') || arg.type === 'any' || arg.type === 'null' || (types as readonly string[]).includes(arg.type);
}

/** Picklists are only allowed where a function takes them; flows read them as text. */
function withoutPicklist(node: Node, scope: Scope): Node | null {
  if (node.type !== 'picklist' && node.type !== 'multipicklist' && node.type !== 'location') return node;
  if (scope.session.env.picklistAsText && node.type !== 'location') return { ...node, type: 'text' };
  const path = scope.source.slice(node.start, node.end) || (isReference(node) ? node.path : node.type);
  const message = node.type === 'location' ? messages.fieldType('Geolocation', path) : messages[node.type](path);
  scope.errors.push(errorAt(scope.source, message, node.start, node.end));
  return null;
}

function bindPath(written: string, at: Ast, scope: Scope): Node {
  const { env } = scope.session;
  const fullPath = isGlobalPath(written) ? written : scope.prefix + written;
  const base = { start: at.start, end: at.end, canFail: false, html: false };
  const missing = (): CheckFailure => new CheckFailure(messages.noField(written), at.start, at.end);
  // The environment's kind, because a flow's formula that another one uses is bound as if it were a validation rule.
  if (env.kind && env.kind !== 'flow' && /^\$Record(__Prior)?\./i.test(written)) {
    throw new CheckFailure(messages.recordOutsideFlow(written), at.start, at.end);
  }

  const def = env.field(fullPath);
  if (!def) {
    const global = builtInGlobal(fullPath);
    if (!global) throw missing();
    if (global.kind === 'origin') return { ...base, kind: 'const', constant: true, type: 'datetime', value: ORIGIN_INSTANT };
    if (global.kind !== 'value') return bindCall(functionSpec(global.kind.toUpperCase())!, global.kind, [], at, scope);
    return {
      ...base, kind: 'global', constant: true, type: global.type, path: fullPath, def: null, percent: false, blankAsZero: false,
    };
  }

  const path = canonicalPath(fullPath, def);
  const fieldType = resultFieldType(def);
  const type = staticType(fieldType, scope.kind);
  if (typeof type === 'object') {
    throw new CheckFailure(messages.fieldType(type.unsupported, written), at.start, at.end);
  }
  const reference = {
    ...base, type, path, def, constant: isGlobalPath(path),
    percent: fieldType === 'percent', blankAsZero: type === 'number' && scope.blankAsZero,
  };
  const computed = def.computedBy ? env.computed?.[def.computedBy] : undefined;
  if (computed) return { ...reference, kind: 'computed', fn: computed, prefix: pathPrefix(path) };
  if (def.type === 'formula' && def.formula !== undefined) {
    const body = bindFormulaField(path, def.formula, def.blankAsZero ?? false, at, scope);
    return { ...reference, kind: 'formula', body, constant: body.constant, canFail: body.canFail, html: body.html };
  }
  return { ...reference, kind: reference.constant ? 'global' : 'field' };
}

function bindFormulaField(path: string, source: string, blankAsZero: boolean, at: Ast, scope: Scope): Node {
  const { session } = scope;
  const again = (failure: CheckFailure): CheckFailure => new CheckFailure(failure.detail, at.start, at.end);
  const known = session.formulas.get(path);
  if (known instanceof CheckFailure) throw again(known);
  if (known) return known;
  if (session.open.has(path)) throw new CheckFailure(messages.cycle(), at.start, at.end);

  session.open.add(path);
  try {
    // A formula field was allowed what it holds when it was saved, so its own kind does not matter here.
    const bound = bindSource(source, session, pathPrefix(path), blankAsZero, 'validationRule');
    const first = bound.errors[0];
    if (first) {
      const inner = first.message.replace(/^Error: /, '');
      const failure = new CheckFailure(inner === messages.cycle() ? inner : messages.nested(path, inner), at.start, at.end);
      // A cycle is only certain for the field that was asked first, so it is not remembered.
      if (inner !== messages.cycle()) session.formulas.set(path, failure);
      throw failure;
    }
    session.formulas.set(path, bound.node);
    return bound.node;
  } finally {
    session.open.delete(path);
  }
}
