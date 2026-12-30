import { DATE_TIME } from './datetime.js';
import { LINKS } from './links.js';
import { LOGICAL } from './logical.js';
import { MATH } from './math.js';
import { OPERATORS } from './operators.js';
import type { FunctionSpec } from './spec.js';
import { TEXT_FUNCTIONS } from './text.js';

const functions = new Map([...LOGICAL, ...MATH, ...DATE_TIME, ...TEXT_FUNCTIONS, ...LINKS].map((spec) => [spec.name, spec]));

const operators = new Map([
  ...OPERATORS.map((spec) => [spec.name, spec] as const),
  ['&&', functions.get('AND')!] as const, ['||', functions.get('OR')!] as const, ['NOT', functions.get('NOT')!] as const,
]);

export function functionSpec(name: string): FunctionSpec | undefined {
  return functions.get(name.toUpperCase());
}

export function functionNames(): string[] {
  return [...functions.keys()];
}

export function operatorSpec(op: string): FunctionSpec {
  return operators.get(op)!;
}
