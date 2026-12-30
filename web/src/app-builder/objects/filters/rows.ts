import { logicProblem } from '../../visibility/filters';
import type { FieldDef, FieldType, FilterItem } from '../../engine';

/** A filter as list views and roll-ups keep it. Several values are separated by commas; "" is blank. */
export interface FilterRow {
  readonly field: string;
  readonly operation: FilterItem['operator'];
  readonly value: string;
}

const WORDS: Partial<Record<FilterItem['operator'], string>> = {
  equals: 'equals', notEqual: 'not equal to', lessThan: 'less than', greaterThan: 'greater than', lessOrEqual: 'less or equal', greaterOrEqual: 'greater or equal', contains: 'contains',
  notContain: 'does not contain', startsWith: 'starts with', includes: 'includes', excludes: 'excludes',
};
export const operatorWords = (operator: string): string => WORDS[operator as FilterItem['operator']] ?? operator;

export const typeOf = (field: FieldDef | undefined): FieldType => field?.resultType ?? field?.type ?? 'string';

const EQUAL = ['equals', 'notEqual'] as const;
const ORDER = ['lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual'] as const;
const TEXT = ['contains', 'notContain', 'startsWith'] as const;
/** The operators for a type of field. */
export function operatorsOf(type: FieldType): readonly FilterItem['operator'][] {
  if (type === 'boolean') return EQUAL;
  if (type === 'multipicklist') return [...EQUAL, 'includes', 'excludes'];
  if (['date', 'datetime', 'time', 'currency', 'double', 'int', 'percent'].includes(type)) return [...EQUAL, ...ORDER];
  if (type === 'reference' || type === 'id') return EQUAL;
  return [...EQUAL, ...ORDER, ...TEXT];
}

/** The server can't compare these. */
export const canFilter = (f: FieldDef): boolean => !['encryptedstring', 'location', 'address'].includes(typeOf(f));

export const RELATIVE_DATES: readonly { readonly value: string; readonly label: string }[] = [
  ['TODAY', 'Today'], ['YESTERDAY', 'Yesterday'], ['TOMORROW', 'Tomorrow'], ['THIS_WEEK', 'This week'], ['LAST_WEEK', 'Last week'], ['NEXT_WEEK', 'Next week'], ['THIS_MONTH', 'This month'], ['LAST_MONTH', 'Last month'],
  ['NEXT_MONTH', 'Next month'], ['THIS_QUARTER', 'This quarter'], ['LAST_QUARTER', 'Last quarter'], ['NEXT_QUARTER', 'Next quarter'], ['THIS_YEAR', 'This year'], ['LAST_YEAR', 'Last year'], ['NEXT_YEAR', 'Next year'],
  ['LAST_N_DAYS', 'Last N days'], ['NEXT_N_DAYS', 'Next N days'],
].map(([value, label]) => ({ value: value!, label: label! }));

/** `LAST_N_DAYS:7` as its words and its number; a day such as 2026-12-31 has neither. */
export function relativeOf(value: string): { readonly key: string; readonly days: number | null } | null {
  const [, key, days] = /^([A-Z_]+)(?::(\d+))?$/.exec(value) ?? [];
  return key && RELATIVE_DATES.some((r) => r.value === key) ? { key, days: days ? Number(days) : null } : null;
}

/** The picklist values a comma-separated text names, also where a value has a comma of its own. */
export function chosenValues(value: string, known: readonly string[]): string[] {
  const parts = value.split(',').map((p) => p.trim());
  const found: string[] = [];
  for (let i = 0; i < parts.length;) {
    let end = parts.length;
    while (end > i + 1 && !known.includes(parts.slice(i, end).join(', '))) end -= 1;
    const part = parts.slice(i, end).join(', ');
    if (part) found.push(part);
    i = end;
  }
  return found;
}

export function valueWords(field: FieldDef | undefined, value: string): string {
  if (value === '') return 'blank';
  const type = typeOf(field);
  if (type === 'boolean') return value.toLowerCase() === 'true' ? 'True' : 'False';
  if (type === 'date' || type === 'datetime') {
    const relative = relativeOf(value);
    return relative ? RELATIVE_DATES.find((r) => r.value === relative.key)!.label.replace('N', String(relative.days ?? 'N')) : value;
  }
  if (!field?.picklist?.length) return value;
  return chosenValues(value, field.picklist.map((p) => p.value)).map((v) => field.picklist!.find((p) => p.value === v)?.label ?? v).join(', ');
}

export const startRow = (field = '', type: FieldType = 'string'): FilterRow => ({ field, operation: 'equals', value: type === 'boolean' ? 'True' : '' });
/** Another field keeps the operator only when it knows it. */
export function withFilterField(row: FilterRow, field: string, type: FieldType): FilterRow {
  const start = startRow(field, type);
  return operatorsOf(type).includes(row.operation) ? { ...start, operation: row.operation } : start;
}

/** What is wrong with the logic, or with a number in it that has no filter; null when it works. */
export const filterLogicProblem = (logic: string | null, count: number): string | null => (logic === null ? null : count === 0 ? 'Filter logic needs at least one filter.' : logicProblem(logic, count));
export const everyRow = (count: number): string => Array.from({ length: count }, (_, i) => i + 1).join(' AND ');
