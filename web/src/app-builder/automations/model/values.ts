import { momentAt, parseDate, parseIsoDate, parseIsoTime, parseTime, todayIn } from '../../../ui/format';
import type { JsonObject } from '../../engine';
import { numberHint, parseInstant, readNumber, type AssignmentOperator, type FlowOperator, type ValueType } from '../flow';
import { isObject, text } from './body';

/** What stands in a value box: nothing, a fixed value, a resource, or an own formula. */
export type Given =
  | { readonly kind: 'blank' }
  | { readonly kind: 'fixed'; readonly text: string; readonly type: 'string' | 'number' | 'boolean' | 'date' | 'datetime' }
  | { readonly kind: 'resource'; readonly path: string }
  | { readonly kind: 'formula'; readonly text: string };

export function readValue(ref: unknown): Given {
  if (!isObject(ref)) return { kind: 'blank' };
  if (typeof ref['elementReference'] === 'string' && ref['elementReference']) return { kind: 'resource', path: ref['elementReference'] };
  if (typeof ref['formulaExpression'] === 'string' && ref['formulaExpression']) return { kind: 'formula', text: ref['formulaExpression'] };
  if (typeof ref['stringValue'] === 'string') return { kind: 'fixed', type: 'string', text: ref['stringValue'] };
  if (typeof ref['numberValue'] === 'number') return { kind: 'fixed', type: 'number', text: String(ref['numberValue']) };
  if (typeof ref['booleanValue'] === 'boolean') return { kind: 'fixed', type: 'boolean', text: String(ref['booleanValue']) };
  if (typeof ref['dateValue'] === 'string') return { kind: 'fixed', type: 'date', text: ref['dateValue'] };
  if (typeof ref['dateTimeValue'] === 'string') return { kind: 'fixed', type: 'datetime', text: ref['dateTimeValue'] };
  return { kind: 'blank' };
}

const NUMBERS = new Set(['double', 'int', 'currency', 'percent']);
export const isNumberType = (type: ValueType['type']): boolean => NUMBERS.has(type);
export const isTextType = (type: ValueType['type']): boolean => !isNumberType(type) && !['boolean', 'date', 'datetime', 'time', 'record'].includes(type);

const DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
export function dateFrom(typed: string): string | null {
  const iso = DATE.exec(typed);
  const us = US_DATE.exec(typed);
  const [year, month, day] = iso ? [iso[1]!, iso[2]!, iso[3]!] : us ? [us[3]!, us[1]!, us[2]!] : [];
  if (!year) return null;
  const date = `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`;
  const real = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().startsWith(date) ? date : null;
}

/** The moment that typed words mean on a clock of `timeZone`: a day alone is its midnight. Null when there is no such day or time. */
function momentFrom(typed: string, timeZone: string): string | null {
  const today = todayIn(timeZone);
  const alone = parseDate(typed, today);
  const [, day = '', clock = ''] = alone ? [] : /^(.+?),?\s+(\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m?\.?)?)$/i.exec(typed) ?? [];
  const date = parseIsoDate(alone ?? parseDate(day, today));
  const time = alone ? { h: 0, min: 0 } : parseIsoTime(parseTime(clock));
  if (date && time) return momentAt({ date, time }, timeZone);
  // The form in which it is saved, and one with seconds.
  return parseInstant(typed, timeZone)?.toISOString() ?? null;
}

/** What typed words become for a value of this type; an error text when they can't. `timeZone`: the one chosen in Settings. */
export function fixedValue(typed: string, type: ValueType['type'], timeZone: string): JsonObject | string | undefined {
  if (typed === '') return undefined;
  if (typed.includes('{!')) return { stringValue: typed };
  if (isNumberType(type)) {
    const percent = { percent: type === 'percent' };
    const number = readNumber(typed, percent);
    if (number !== null) return { numberValue: number };
    const hint = numberHint(typed, percent);
    return hint ? `${hint}.` : 'Enter a valid number, or choose a resource.';
  }
  if (type === 'boolean') return /^(true|false)$/i.test(typed.trim()) ? { booleanValue: /^true$/i.test(typed.trim()) } : 'Choose True, False or a resource.';
  if (type === 'date') { const date = dateFrom(typed.trim()); return date ? { dateValue: date } : 'Enter a date such as 12/31/2026, or choose a resource.'; }
  if (type === 'datetime') {
    const at = momentFrom(typed.trim(), timeZone);
    return at ? { dateTimeValue: at } : 'Enter a date and time such as 12/31/2026 9:00 AM, or choose a resource.';
  }
  if (type === 'record') return 'Choose a resource.';
  return { stringValue: typed };
}

const OPERATORS: Readonly<Record<FlowOperator, string>> = {
  EqualTo: 'Equals', NotEqualTo: 'Does Not Equal', GreaterThan: 'Greater Than', GreaterThanOrEqualTo: 'Greater Than or Equal', LessThan: 'Less Than', LessThanOrEqualTo: 'Less Than or Equal',
  StartsWith: 'Starts With', EndsWith: 'Ends With', Contains: 'Contains', In: 'In', NotIn: 'Not In', IsNull: 'Is Null', IsBlank: 'Is Blank', IsEmpty: 'Is Empty', IsChanged: 'Is Changed',
  WasSet: 'Was Set', WasSelected: 'Was Selected', WasVisited: 'Was Visited', HasError: 'Has Error', None: 'None',
};
export const operatorLabel = (operator: string): string => OPERATORS[operator as FlowOperator] ?? operator;
const ORDER: readonly FlowOperator[] = ['GreaterThan', 'GreaterThanOrEqualTo', 'LessThan', 'LessThanOrEqualTo'];
/** Operators whose right side is only True or False. */
export const asksYesNo = (operator: string): boolean => ['IsNull', 'IsBlank', 'IsEmpty', 'IsChanged', 'WasSet', 'WasSelected', 'WasVisited', 'HasError'].includes(operator);
const asOptions = (list: readonly string[]): readonly { readonly value: string; readonly label: string }[] => [...new Set(list)].map((value) => ({ value, label: operatorLabel(value) }));

/** What a condition can ask of a resource. `own`: the operator it has now, kept in the list whatever it is. */
export function conditionOperators(type: ValueType, about: { readonly recordField: boolean; readonly choice: boolean; readonly element: boolean }, own: string): readonly { readonly value: string; readonly label: string }[] {
  if (about.element) return asOptions(['WasVisited', 'HasError', own]);
  if (about.choice) return asOptions(['WasSelected', 'EqualTo', 'NotEqualTo', 'IsNull', own]);
  const list: string[] = type.collection ? ['Contains', 'IsEmpty', 'IsNull', 'EqualTo', 'NotEqualTo']
    : type.type === 'record' ? ['IsNull', 'EqualTo', 'NotEqualTo']
      : type.type === 'boolean' ? ['EqualTo', 'NotEqualTo', 'IsNull']
        : isTextType(type.type) ? ['EqualTo', 'NotEqualTo', 'StartsWith', 'EndsWith', 'Contains', 'In', 'NotIn', 'IsNull', 'IsBlank']
          : ['EqualTo', 'NotEqualTo', ...ORDER, 'In', 'NotIn', 'IsNull'];
  return asOptions([...list, ...(about.recordField ? ['IsChanged'] : []), own]);
}

/** What a filter on a field can ask. These are the ones a record query knows. */
export function filterOperators(type: ValueType['type'], own: string, atStart = false): readonly { readonly value: string; readonly label: string }[] {
  const list: string[] = type === 'boolean' ? ['EqualTo', 'NotEqualTo', 'IsNull']
    : isTextType(type) ? ['EqualTo', 'NotEqualTo', 'StartsWith', 'EndsWith', 'Contains', ...(atStart ? [] : ['In', 'NotIn']), 'IsNull']
      : ['EqualTo', 'NotEqualTo', ...ORDER, ...(atStart ? [] : ['In', 'NotIn']), 'IsNull'];
  return asOptions([...list, ...(atStart ? ['IsChanged'] : []), own]);
}

const ASSIGNS: Readonly<Record<AssignmentOperator, string>> = {
  Assign: 'Equals', Add: 'Add', Subtract: 'Subtract', AddItem: 'Add Item', AddAtStart: 'Add at Start', AssignCount: 'Equals Count', RemoveFirst: 'Remove First', RemoveAll: 'Remove All',
  RemoveBeforeFirst: 'Remove Before First', RemoveAfterFirst: 'Remove After First', RemovePosition: 'Remove Position', RemoveUncommon: 'Remove Uncommon',
};
export function assignmentOperators(type: ValueType, own: string): readonly { readonly value: string; readonly label: string }[] {
  const list: string[] = type.collection ? ['Assign', 'Add', 'AddAtStart', 'RemoveFirst', 'RemoveAll', 'RemoveBeforeFirst', 'RemoveAfterFirst', 'RemovePosition', 'RemoveUncommon']
    : isNumberType(type.type) ? ['Assign', 'Add', 'Subtract', 'AssignCount']
      : type.type === 'date' ? ['Assign', 'Add', 'Subtract'] : type.type === 'boolean' || type.type === 'record' || type.type === 'datetime' ? ['Assign'] : ['Assign', 'Add'];
  return [...new Set([...list, own])].map((value) => ({ value, label: ASSIGNS[value as AssignmentOperator] ?? value }));
}

/** `and`, `or`, or own logic such as `1 AND (2 OR 3)`. */
export type LogicKind = 'and' | 'or' | 'custom';
export const logicKind = (logic: string): LogicKind => { const plain = logic.trim().toLowerCase(); return plain === '' || plain === 'and' ? 'and' : plain === 'or' ? 'or' : 'custom'; };
/** Own logic, as numbers joined the way the simple one did, for the person to change. */
export const customLogic = (kind: LogicKind, count: number): string => Array.from({ length: Math.max(1, count) }, (_, i) => i + 1).join(kind === 'or' ? ' OR ' : ' AND ');

export const DATA_TYPES: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'String', label: 'Text' }, { value: 'SObject', label: 'Record' }, { value: 'Number', label: 'Number' }, { value: 'Currency', label: 'Currency' }, { value: 'Boolean', label: 'Boolean' },
  { value: 'Date', label: 'Date' }, { value: 'DateTime', label: 'Date/Time' }, { value: 'Picklist', label: 'Picklist' }, { value: 'Multipicklist', label: 'Multi-Select Picklist' }, { value: 'Time', label: 'Time' },
];
export const dataTypeLabel = (value: string): string => DATA_TYPES.find((t) => t.value.toLowerCase() === value.toLowerCase())?.label ?? value;
/** The data types of a kind of resource; there are fewer for formulas and choices than for variables. */
export const dataTypesFor = (kind: 'variable' | 'constant' | 'formula' | 'choice', own: string): readonly { readonly value: string; readonly label: string }[] => {
  const some: readonly string[] = kind === 'variable' ? DATA_TYPES.map((t) => t.value) : kind === 'formula' ? ['String', 'Number', 'Currency', 'Boolean', 'Date', 'DateTime', 'Time'] : ['String', 'Number', 'Currency', 'Boolean', 'Date', 'DateTime'];
  return [...DATA_TYPES.filter((t) => some.includes(t.value)), ...(own && !some.includes(own) ? [{ value: own, label: dataTypeLabel(own) }] : [])];
};
export const isRecordType = (node: JsonObject): boolean => text(node['dataType']) === 'SObject';
