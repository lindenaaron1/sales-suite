import { LogicProblem, OPERATOR_LABELS, operatorsFor, parseLogic, ruleSource, type DescribeView, type FieldDef, type FieldType, type RuleOperator, type VisibilityRule } from '../engine';

export type Criterion = VisibilityRule['criteria'][number];
export type FilterType = 'record' | 'device' | 'advanced';

export const FORM_FACTOR = '{!$Client.FormFactor}';
export const DEVICES = [{ value: 'Large', label: 'Desktop' }, { value: 'Small', label: 'Phone' }, { value: 'Medium', label: 'Tablet' }];
export const YES_NO = [{ value: 'true', label: 'True' }, { value: 'false', label: 'False' }];

export const recordField = (path: string): string => `{!Record.${path}}`;
export const userField = (path: string): string => `{!$User.${path}}`;

/** Which of the three buttons of the filter window a filter belongs to. */
export function filterTypeOf(leftValue: string): FilterType {
  const { kind, path } = ruleSource(leftValue);
  if (kind === 'client') return 'device';
  return (kind === 'record' && !path.includes('.')) || leftValue === '' ? 'record' : 'advanced';
}

const WITHOUT_VALUE: readonly RuleOperator[] = ['BLANK', 'NOT_BLANK'];
export const needsValue = (operator: RuleOperator): boolean => !WITHOUT_VALUE.includes(operator);

/** What a filter still lacks; null when it can be used. */
export function filterProblem(c: Criterion): 'field' | 'value' | null {
  if (!c.leftValue) return 'field';
  return needsValue(c.operator) && !c.rightValue ? 'value' : null;
}

export interface Source {
  readonly label: string;
  readonly type: Exclude<FieldType, 'formula' | 'rollup'>;
  readonly choices: readonly { readonly value: string; readonly label: string }[] | null;
}
type Describes = (object: string) => DescribeView | null;

const shownType = (f: FieldDef): Source['type'] => (f.resultType ?? f.type) as Source['type'];

/** The field at the end of a path through lookups, with the words on the way: `Owner > Name`. */
export function fieldAt(describe: DescribeView | null, path: string, describes: Describes): { readonly field: FieldDef; readonly label: string } | null {
  const [step, ...rest] = path.split('.');
  if (!describe || !step) return null;
  if (rest.length === 0) {
    const field = describe.fields.find((f) => f.name === step);
    return field ? { field, label: field.label } : null;
  }
  const lookup = describe.fields.find((f) => f.relationshipName === step);
  const inner = lookup?.referenceTo?.[0] ? fieldAt(describes(lookup.referenceTo[0]), rest.join('.'), describes) : null;
  return lookup && inner ? { field: inner.field, label: `${lookup.label} > ${inner.label}` } : null;
}

/** What the left side of a filter is, for its label and the kind of value it takes. */
export function sourceOf(leftValue: string, describe: DescribeView | null, describes: Describes): Source {
  const { kind, path } = ruleSource(leftValue);
  if (kind === 'client') return { label: 'Form Factor', type: 'picklist', choices: DEVICES };
  const found = kind === 'record' ? fieldAt(describe, path, describes) : kind === 'user' ? fieldAt(describes('User'), path, describes) : null;
  if (!found) return { label: path, type: 'string', choices: null };
  const type = shownType(found.field);
  return {
    label: kind === 'user' ? `User > ${found.label}` : found.label, type,
    choices: type === 'boolean' ? YES_NO : found.field.picklist?.length ? found.field.picklist.filter((v) => v.active !== false).map((v) => ({ value: v.value, label: v.label })) : null,
  };
}

/** `Status Equal New`, as a row of the list shows it. */
export function filterWords(c: Criterion, source: Source): string {
  if (filterProblem(c) === 'field') return 'New Filter';
  const value = source.choices?.find((x) => x.value === c.rightValue)?.label ?? c.rightValue ?? '';
  return `${source.label} ${OPERATOR_LABELS[c.operator]}${needsValue(c.operator) ? ` ${value}` : ''}`;
}

export const startFilter = (type: FilterType): Criterion => ({ leftValue: type === 'device' ? FORM_FACTOR : '', operator: 'EQUAL', rightValue: null });

/** Another field keeps the operator only when that field knows it, and never the value. */
export const withField = (c: Criterion, leftValue: string, type: FieldType): Criterion => ({ leftValue, operator: operatorsFor(type).includes(c.operator) ? c.operator : 'EQUAL', rightValue: null });

export type LogicChoice = 'all' | 'any' | 'custom';
const joined = (count: number, word: 'AND' | 'OR'): string => Array.from({ length: count }, (_, i) => i + 1).join(` ${word} `);

export function logicChoice({ booleanFilter, criteria }: VisibilityRule): LogicChoice {
  if (!booleanFilter) return 'all';
  const text = booleanFilter.replace(/\s+/g, ' ').trim().toUpperCase();
  return text === joined(criteria.length, 'AND') ? 'all' : text === joined(criteria.length, 'OR') ? 'any' : 'custom';
}

export const logicText = (choice: LogicChoice, rule: VisibilityRule): string | null =>
  choice === 'all' ? null : choice === 'any' ? joined(rule.criteria.length, 'OR') : rule.booleanFilter ?? joined(rule.criteria.length, 'AND');

/** Null when the custom logic can be read. */
export function logicProblem(text: string, count: number): string | null {
  try {
    parseLogic(text, count);
    return null;
  } catch (e) {
    return e instanceof LogicProblem ? e.message : 'Check the filter logic.';
  }
}

/** The rule with other filters. "All" and "any" follow the number of filters; custom logic is kept for the person to correct. */
export function withCriteria(rule: VisibilityRule | null, criteria: readonly Criterion[]): VisibilityRule | null {
  if (criteria.length === 0) return null;
  const choice = rule ? logicChoice(rule) : 'all';
  const next: VisibilityRule = { booleanFilter: rule?.booleanFilter ?? null, criteria };
  return { ...next, booleanFilter: criteria.length < 2 ? null : logicText(choice, next) };
}
