import type { JsonObject } from '../contracts.js';
import type { Catalog } from './catalog.js';
import type { FlowScreenField, FlowValueRef } from './metadata.js';
import type { Scope } from './scope.js';
import type { FlowValue, ValueType } from './types.js';

export type PartOutputs = { readonly [name: string]: FlowValue };

/** What is known of an automation without running it. */
export interface PartDesign {
  readonly catalog: Pick<Catalog, 'find' | 'field'>;
  /** The type of a reference; null when there is no such thing. */
  typeOf(path: string): ValueType | null;
}

/** One of the ready screen components (`flowruntime:…`), with settings as inputs and what the person did as outputs. */
export interface ScreenPart {
  readonly extension: string;
  readonly outputs: readonly { readonly name: string; readonly label: string }[];
  outputType(field: FlowScreenField, name: string, design: PartDesign): ValueType | null;
  /** What is wrong with its settings, for Save and Activate. */
  problems(field: FlowScreenField, design: PartDesign): readonly string[];
  /** The outputs before the person did anything. */
  start(field: FlowScreenField, scope: Scope): PartOutputs | Promise<PartOutputs>;
  /** The outputs after the person's answer. What a browser says is not believed where the server can look. */
  take(field: FlowScreenField, answer: JsonObject, scope: Scope): Taken | Promise<Taken>;
  /** Nothing is filled in, so a required component stops the screen. */
  isEmpty(outputs: PartOutputs): boolean;
  /** What is wrong with the outputs as they stand when the person clicks Next. */
  check?(field: FlowScreenField, outputs: PartOutputs, scope: Scope): string | null;
  /** What the browser gets, where its settings and outputs hold more than it needs. */
  shown?(field: FlowScreenField, outputs: PartOutputs, scope: Scope): JsonObject;
}

export interface Taken {
  readonly outputs: PartOutputs;
  readonly problem?: string;
}

export const partInput = (field: FlowScreenField, name: string): FlowValueRef | null => field.inputParameters?.find((p) => p.name === name)?.value ?? null;

export const TEXT: ValueType = { type: 'string', collection: false };
