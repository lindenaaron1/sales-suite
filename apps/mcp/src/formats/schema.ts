import type { Json, JsonObject } from '../program.js';

/** One design as `save_design` takes it. */
export interface Example {
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
}

export interface Format {
  /** What the kind is, in one or two sentences. */
  readonly about: string;
  /** How its API name is put together. */
  readonly name: string;
  /** What to know before and after saving. */
  readonly notes: readonly string[];
  readonly schema: JsonObject;
  readonly examples: readonly [Example, Example];
}

/** Keeps the names of the kinds, and checks each format. */
export const formats = <K extends string>(all: Readonly<Record<K, Format>>): Readonly<Record<K, Format>> => all;

export const str = (description?: string, more: JsonObject = {}): JsonObject => ({ type: 'string', ...(description && { description }), ...more });
export const num = (description?: string, more: JsonObject = {}): JsonObject => ({ type: 'integer', ...(description && { description }), ...more });
export const yes = (description?: string): JsonObject => ({ type: 'boolean', ...(description && { description }) });
export const oneOf = (values: readonly string[], description?: string): JsonObject => ({ type: 'string', enum: values, ...(description && { description }) });
export const list = (items: JsonObject, description?: string): JsonObject => ({ type: 'array', items, ...(description && { description }) });
export const object = (properties: { readonly [name: string]: JsonObject }, required: readonly string[] = [], description?: string): JsonObject => ({
  type: 'object', properties, ...(required.length > 0 && { required }), ...(description && { description }),
});

/** A design that Sales came with, without what is empty. */
export function seed({ name, label, body }: { readonly name: string; readonly label: string; readonly body: unknown }): Example {
  return { name, label, body: withoutEmpty(body as Json) as JsonObject };
}
function withoutEmpty(value: Json): Json {
  if (Array.isArray(value)) return value.map(withoutEmpty);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, withoutEmpty(v)]));
}

export const FILTER_OPERATORS = [
  'equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith', 'endsWith', 'includes', 'excludes', 'within', 'isNull', 'in', 'notIn',
] as const;
export const RELATIVE_DATES = 'For dates also TODAY, YESTERDAY, TOMORROW, THIS_WEEK, NEXT_WEEK, THIS_MONTH, LAST_MONTH, THIS_QUARTER, THIS_YEAR, LAST_N_DAYS:7, NEXT_N_DAYS:7.';
export const PATHS = 'A field\'s API name. Fields of a looked-up record go with a path: Owner.Name, Account.Name, and for a lookup you made Customer__r.Name (__r in place of __c).';
