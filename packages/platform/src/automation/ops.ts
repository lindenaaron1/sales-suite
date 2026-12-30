import type { FilterItem, QuerySpec, RecordValues, SortItem } from '../contracts.js';
import type { FlowActionCall, FlowFilter, FlowOperator, FlowRecordLookup } from './metadata.js';
import type { Scope } from './scope.js';
import { queryLogic } from './logic.js';
import type { MatchChoice } from './match.js';
import { isRecord, type FlowRecord, type FlowValue, type Interview } from './types.js';

/** Work that needs the database or another part of the app. The driver does it for every run of a batch at once. */
export type Op =
  | { readonly kind: 'get'; readonly node: FlowRecordLookup; readonly spec: QuerySpec; readonly countOnly: boolean }
  | { readonly kind: 'create'; readonly object: string; readonly values: readonly RecordValues[]; readonly match?: CreateMatch }
  | { readonly kind: 'updateRecords'; readonly object: string; readonly items: readonly { readonly id: string; readonly values: RecordValues }[] }
  | { readonly kind: 'updateWhere'; readonly spec: QuerySpec; readonly values: RecordValues }
  | { readonly kind: 'deleteRecords'; readonly ids: readonly { readonly object: string; readonly id: string }[] }
  | { readonly kind: 'deleteWhere'; readonly spec: QuerySpec }
  | { readonly kind: 'action'; readonly node: FlowActionCall; readonly inputs: { readonly [name: string]: FlowValue } }
  | { readonly kind: 'subflow'; readonly flow: string; readonly startedBy: string; readonly inputs: { readonly [name: string]: FlowValue } }
  | { readonly kind: 'rollback' };

/** What a Create Records does with a record that is there already. */
export interface CreateMatch extends MatchChoice {
  /** At most two, the one changed last first: more than one is "multiple". */
  readonly spec: QuerySpec;
  readonly changes: RecordValues;
}

export interface Waiting {
  readonly interview: Interview;
  readonly op: Op;
  /** Runs that wait here together are served together. */
  readonly at: string;
  /** Takes the result and moves the run on. */
  readonly done: (result: OpResult) => void;
}

export type OpResult =
  | { readonly records: readonly FlowRecord[] }
  | { readonly count: number }
  | { readonly ids: readonly string[] }
  | { readonly outputs: { readonly [name: string]: FlowValue } }
  | { readonly nothing: true };

/** What a step can find records by. */
export const FILTERS: Partial<Record<FlowOperator, FilterItem['operator']>> = {
  EqualTo: 'equals', NotEqualTo: 'notEqual', GreaterThan: 'greaterThan', LessThan: 'lessThan', GreaterThanOrEqualTo: 'greaterOrEqual',
  LessThanOrEqualTo: 'lessOrEqual', StartsWith: 'startsWith', EndsWith: 'endsWith', Contains: 'contains', In: 'in', NotIn: 'notIn',
  IsNull: 'isNull', IsBlank: 'isNull',
};

export function queryFor(
  scope: Scope, object: string, fields: readonly string[], filters: readonly FlowFilter[] | undefined, logic: string | null | undefined,
  sort: readonly SortItem[] = [], limit?: number,
): QuerySpec {
  const list = (filters ?? []).map((filter): FilterItem => {
    const operator = Object.hasOwn(FILTERS, filter.operator) ? FILTERS[filter.operator] : undefined;
    if (!operator) throw new Error(`Records can't be filtered with ${filter.operator}.`);
    const value = scope.given(filter.value);
    if (operator === 'isNull') return { field: filter.field, operator, value: value !== false };
    if (Array.isArray(value)) return { field: filter.field, operator, value: value.map(plain), literal: true };
    // A blank in a filter finds blank fields, but never a record without an id.
    return { field: filter.field, operator, value: plain(value), literal: true };
  });
  return {
    object, fields, sort, ...(list.length > 0 ? { filters: list, logic: queryLogic(logic, list.length) } : {}),
    ...(limit === undefined ? {} : { limit }),
  };
}

export function plain(value: FlowValue): string | number | boolean | null {
  if (value === null || typeof value !== 'object') return value === '' ? null : value;
  return isRecord(value) ? value.values['Id'] ?? null : null;
}

export function sortOf(field: string | null | undefined, order: 'Asc' | 'Desc' | null | undefined): SortItem[] {
  if (!field) return [];
  return [order === 'Desc' ? { field, direction: 'desc', nulls: 'last' } : { field, direction: 'asc', nulls: 'first' }];
}
