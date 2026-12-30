import type { FieldValue } from '../contracts.js';
import { bindField } from './bind.js';
import { Decimal } from './decimal.js';
import { isGlobalPath } from './resolve.js';
import type { CallNode, Node, ReferenceNode } from './nodes.js';
import { stripMarkup } from './markup.js';
import { fromFieldValue, resultForm, toFieldValue } from './values.js';
import { FormulaRuntimeError, type EvaluationContext, type FormulaEnv, type Value } from './types.js';

/** Works a formula out for one record. */
export class Evaluator {
  private readonly formulas = new Map<string, { value: Value } | { error: unknown }>();
  private before: Evaluator | null | undefined;

  constructor(
    readonly env: FormulaEnv,
    readonly context: EvaluationContext,
    /** The result is HTML, so marks that stand for tags must not come from data. */
    private readonly html: boolean,
    private readonly usePrior = false,
  ) {}

  evaluate(node: Node): Value {
    // A long sum nests in its first argument, term by term. A loop follows it, so that its length cannot use up the stack.
    const waiting: CallNode[] = [];
    let at = node;
    while (at.kind === 'call' && at.spec.evaluate && at.args.length > 0) {
      waiting.push(at);
      at = at.args[0]!;
    }
    let value = this.single(at);
    for (let call = waiting.pop(); call; call = waiting.pop()) {
      const rest = call.args.slice(1).map((arg) => this.evaluate(arg));
      value = call.spec.evaluate!([value, ...rest], this, call);
    }
    return value;
  }

  private single(node: Node): Value {
    if (node.kind === 'const') return node.value;
    if (node.kind !== 'call') return this.reference(node);
    return node.spec.evaluateNode ? node.spec.evaluateNode(node, this) : node.spec.evaluate!([], this, node);
  }

  isTrue(node: Node): boolean {
    return this.evaluate(node) === true;
  }

  /** The record as it was before this save; null when there is no such record. */
  prior(): Evaluator | null {
    if (this.before === undefined) {
      const known = this.context.prior && !this.context.isNew;
      this.before = known ? new Evaluator(this.env, this.context, this.html, true) : null;
    }
    return this.before;
  }

  /** A stored value that has no field reference of its own, such as the parts of a geolocation. */
  stored(path: string): FieldValue {
    if (isGlobalPath(path)) return globalValue(path, this.env, this.context);
    return (this.usePrior ? this.context.prior!(path) : this.context.values(path)) ?? null;
  }

  private reference(node: ReferenceNode): Value {
    const value = this.referenced(node);
    if (value === null) return node.blankAsZero ? Decimal.ZERO : node.type === 'boolean' ? false : null;
    return value;
  }

  private referenced(node: ReferenceNode): Value {
    switch (node.kind) {
      case 'field':
        return this.typed(this.stored(node.path), node);
      case 'global':
        return this.typed(globalValue(node.path, this.env, this.context), node);
      case 'formula':
        return this.once(node.path, () => this.evaluate(node.body));
      case 'computed':
        return this.once(node.path, () => {
          const { now, timeZone, user } = this.context;
          return this.typed(
            node.fn.evaluate({
              field: node.def!, path: node.path, now, timeZone, user,
              value: (path) => this.fieldValue(node.prefix + path),
            }),
            node,
          );
        });
    }
  }

  /** A stored or formula field in its own form, for a locked function. */
  private fieldValue(path: string): FieldValue {
    const def = this.env.field(path);
    if (def?.type !== 'formula') return this.stored(path);
    const { node } = bindField(path, this.env);
    return toFieldValue(this.evaluate(node), node.type, resultForm(def));
  }

  private typed(value: FieldValue, node: ReferenceNode): Value {
    const typed = fromFieldValue(value, node.type, node.percent);
    return this.html && typeof typed === 'string' ? stripMarkup(typed) || null : typed;
  }

  private once(path: string, work: () => Value): Value {
    let known = this.formulas.get(path);
    if (!known) {
      try {
        known = { value: work() };
      } catch (error) {
        if (!(error instanceof FormulaRuntimeError)) throw error;
        known = { error };
      }
      this.formulas.set(path, known);
    }
    if ('error' in known) throw known.error;
    return known.value;
  }
}

export type GlobalContext = Pick<EvaluationContext, 'user' | 'label' | 'global'>;

export function globalValue(path: string, env: FormulaEnv, context: GlobalContext): FieldValue {
  const name = path.slice(path.indexOf('.') + 1);
  if (/^\$User\./i.test(path)) {
    const { id, values } = context.user;
    return values[name] ?? (/^id$/i.test(name) ? id : null) ?? context.global?.(path) ?? null;
  }
  if (/^\$Label\./i.test(path)) return context.label?.(name) ?? env.labels?.[name] ?? null;
  return context.global?.(path) ?? null;
}
