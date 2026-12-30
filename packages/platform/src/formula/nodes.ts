import type { FieldDef } from '../contracts.js';
import type { FunctionSpec } from './functions/spec.js';
import type { ComputedFunction, StaticType, Value } from './types.js';

interface NodeBase {
  readonly type: StaticType;
  readonly start: number;
  readonly end: number;
  /** Has the same value for every record of a query: no record field and no function about the save itself. */
  readonly constant: boolean;
  /** Can end in #Error!. */
  readonly canFail: boolean;
  /** Holds HYPERLINK, IMAGE or BR somewhere, so the result is HTML. */
  readonly html: boolean;
}

/** What a field reference does to the stored value: a percent 50 counts as 0.5, and blank may count as zero. */
interface Reference {
  /** From the record the formula started on. */
  readonly path: string;
  readonly def: FieldDef | null;
  readonly percent: boolean;
  readonly blankAsZero: boolean;
}

export type Node = NodeBase & (
  | { readonly kind: 'const'; readonly value: Value }
  | (Reference & { readonly kind: 'field' })
  /** A field of the signed-in person, a label or another global value. */
  | (Reference & { readonly kind: 'global' })
  | (Reference & { readonly kind: 'formula'; readonly body: Node })
  | (Reference & { readonly kind: 'computed'; readonly fn: ComputedFunction; readonly prefix: string })
  | { readonly kind: 'call'; readonly name: string; readonly spec: FunctionSpec; readonly args: readonly Node[] }
);

export type CallNode = Extract<Node, { kind: 'call' }>;
export type ReferenceNode = Exclude<Node, { kind: 'const' } | { kind: 'call' }>;

export function isReference(node: Node): node is ReferenceNode {
  return node.kind !== 'const' && node.kind !== 'call';
}
