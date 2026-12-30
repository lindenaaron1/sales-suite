import type { FilterItem, QuerySpec } from '../contracts.js';
import type { FlowFilter, FlowRecordCreate } from './metadata.js';

/** How a Create Records checks for matching records. Also runs in the browser, for the Flow Builder. */

export interface MatchChoice {
  readonly one: 'update' | 'skip';
  readonly several: 'update' | 'skip';
}

const ONE: Readonly<Record<string, MatchChoice['one']>> = { UpdateMatchingRecord: 'update', SkipMatchingRecord: 'skip' };
const SEVERAL: Readonly<Record<string, MatchChoice['several']>> = { UpdateLatestRecord: 'update', SkipAllRecords: 'skip' };

type MatchNode = Pick<FlowRecordCreate, 'operationOneMatchingRecord' | 'operationMultMatchingRecords' | 'operationMultipleMatchingRecords'>;

/** Which of the two names a design uses for "multiple". Both are read. */
export const severalName = (node: object): 'operationMultMatchingRecords' | 'operationMultipleMatchingRecords' =>
  ('operationMultMatchingRecords' in node ? 'operationMultMatchingRecords' : 'operationMultipleMatchingRecords');

/** Null when it does not check. What is not said, or not known, is "skip": it changes nothing. */
export function matchOf(node: MatchNode): MatchChoice | null {
  const [one, several] = [node.operationOneMatchingRecord, node[severalName(node)]];
  return one || several ? { one: ONE[one ?? ''] ?? 'skip', several: SEVERAL[several ?? ''] ?? 'skip' } : null;
}

export const MATCH_BY_HAND = 'Matching records can be checked only when the field values are set manually.';
export const MATCH_BY_WHAT = 'Add a condition that finds the matching record.';

export function matchProblems(node: FlowRecordCreate): string[] {
  const [one, several] = [node.operationOneMatchingRecord, node[severalName(node)]];
  if (!matchOf(node)) return [];
  if (node.inputReference) return [MATCH_BY_HAND];
  return [
    ...(one && ONE[one] ? [] : ['Choose what to do if one matching record is found.']),
    ...(several && !SEVERAL[several] ? ['Choose what to do if multiple matching records are found.'] : []),
    ...(node.filters?.length ? [] : [MATCH_BY_WHAT]),
  ];
}

const isBlank = (value: unknown): boolean => value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** The conditions whose value is blank already in the design. One that only turns out blank in a run can't be told here. */
export const blankConditions = (node: Pick<FlowRecordCreate, 'filters'>): readonly FlowFilter[] => (node.filters ?? []).filter(({ operator, value }) => {
  if (operator === 'IsNull' || operator === 'IsBlank' || operator === 'NotEqualTo' || operator === 'NotIn') return false;
  return !value || /^\$GlobalConstant\.EmptyString$/i.test(value.elementReference ?? '') || Object.values(value).every(isBlank);
});

/** No record is without an id. */
const NEVER: FilterItem = { field: 'Id', operator: 'isNull', value: true };
const BLANK_IS_MEANT: ReadonlySet<FilterItem['operator']> = new Set(['isNull', 'notEqual', 'notIn']);

/**
 * A condition whose value is blank is met by no record. Otherwise it would be met by every record without a value,
 * and a lead without an e-mail address would be written over another one without an address.
 */
export function withoutBlankMatches(spec: QuerySpec): QuerySpec {
  return {
    ...spec,
    filters: (spec.filters ?? []).map((filter) => {
      const { operator, value } = filter;
      if (BLANK_IS_MEANT.has(operator)) return filter;
      if (!Array.isArray(value)) return isBlank(value) ? NEVER : filter;
      const filled = value.filter((v) => !isBlank(v));
      return filled.length > 0 ? { ...filter, value: filled } : NEVER;
    }),
  };
}
