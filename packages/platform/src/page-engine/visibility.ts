import type { FieldType, RecordValues, VisibilityRule } from '../contracts.js';
import { readNumber } from '../numbers.js';
import { holds, parseLogic } from './logic.js';
import type { FormFactor } from './types.js';

type Criterion = VisibilityRule['criteria'][number];
export type RuleOperator = Criterion['operator'];

/** What a rule can look at. */
export interface VisibilityContext {
  /** The record's values, those of looked-up records under their path: `Room__r.Is_Free__c`. Null while a new record is made. */
  readonly record: RecordValues | null;
  readonly user: { readonly role: string; readonly values: RecordValues };
  readonly permissions?: ReadonlySet<string>;
  readonly formFactor?: FormFactor;
}

export interface RuleSource {
  readonly kind: 'record' | 'user' | 'client' | 'permission' | 'unknown';
  /** `Status`, `Room__r.Is_Free__c`, `Role`, `FormFactor`. */
  readonly path: string;
}

/** `{!Record.Status}` in parts. */
export function ruleSource(leftValue: string): RuleSource {
  const inside = /^\{!(.+)\}$/.exec(leftValue)?.[1]?.trim() ?? leftValue;
  const [, start = '', path = ''] = /^(\$?\w+)\.(.+)$/.exec(inside) ?? [];
  const kind = { record: 'record', $user: 'user', $client: 'client', $permission: 'permission' }[start.toLowerCase()] as RuleSource['kind'] | undefined;
  return { kind: kind ?? 'unknown', path: kind ? path : inside };
}

/** The record fields a rule needs, so the server can fetch them with the page. */
export const ruleFields = (rule: VisibilityRule | null | undefined): readonly string[] =>
  (rule?.criteria ?? []).flatMap((c) => { const s = ruleSource(c.leftValue); return s.kind === 'record' ? [s.path] : []; });

const ROLE_PATHS = new Set(['role', 'role.name', 'userrole.name', 'userrole.developername', 'profile.name']);

function leftOf(leftValue: string, context: VisibilityContext): unknown {
  const { kind, path } = ruleSource(leftValue);
  if (kind === 'record') return context.record?.[path];
  if (kind === 'client') return path.toLowerCase() === 'formfactor' ? context.formFactor ?? 'Large' : undefined;
  if (kind === 'permission') return context.permissions?.has(path.replace(/^(CustomPermission|StandardPermission)\./i, '')) ?? false;
  if (kind === 'user') return ROLE_PATHS.has(path.toLowerCase()) ? context.user.role : context.user.values[path];
  return undefined;
}

const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';
const plain = (value: unknown): string => String(value).trim().toLowerCase();
const DAY = /^\d{4}-\d{2}-\d{2}/;

/** Below, at, or above zero; null when the two cannot be put in order. */
function compare(left: unknown, right: string): number | null {
  const n = readNumber(right, { percent: true }) ?? NaN;
  if (typeof left === 'number') return Number.isFinite(n) ? left - n : null;
  if (typeof left === 'string' && left.trim() !== '' && Number.isFinite(Number(left)) && Number.isFinite(n)) return Number(left) - n;
  const words = String(left);
  if (DAY.test(words) && DAY.test(right)) {
    // A day against a moment compares the days.
    const length = Math.min(words.length, right.length) <= 10 ? 10 : undefined;
    const [a, b] = length ? [words.slice(0, length), right.slice(0, length)] : [String(Date.parse(words)), String(Date.parse(right))];
    return length ? a.localeCompare(b) : Number(a) - Number(b);
  }
  return plain(left).localeCompare(plain(right));
}

const FORM_FACTORS: Readonly<Record<string, string>> = { desktop: 'large', tablet: 'medium', phone: 'small' };

function test(c: Criterion, context: VisibilityContext): boolean {
  const left = leftOf(c.leftValue, context);
  if (c.operator === 'BLANK') return isBlank(left);
  if (c.operator === 'NOT_BLANK') return !isBlank(left);
  const right = c.rightValue ?? '';
  if (isBlank(right)) return c.operator === 'EQUAL' ? isBlank(left) : c.operator === 'NE';
  if (left === undefined) return false;
  if (typeof left === 'boolean') {
    const same = left === (plain(right) === 'true' || right === '1');
    return c.operator === 'EQUAL' ? same : c.operator === 'NE' && !same;
  }
  if (isBlank(left)) return c.operator === 'NE';
  if (c.operator === 'CONTAINS') return plain(left).includes(plain(right));
  if (ruleSource(c.leftValue).kind === 'client') {
    const same = plain(left) === (FORM_FACTORS[plain(right)] ?? plain(right));
    return c.operator === 'EQUAL' ? same : c.operator === 'NE' && !same;
  }
  const order = compare(left, right);
  switch (c.operator) {
    case 'EQUAL': return order === 0;
    case 'NE': return order !== 0;
    case 'GT': return order !== null && order > 0;
    case 'GE': return order !== null && order >= 0;
    case 'LT': return order !== null && order < 0;
    case 'LE': return order !== null && order <= 0;
  }
}

/** No rule shows. A rule whose logic cannot be read hides, so nothing appears that was meant to be hidden. */
export function isVisible(rule: VisibilityRule | null | undefined, context: VisibilityContext): boolean {
  if (!rule || rule.criteria.length === 0) return true;
  const line = (n: number): boolean => test(rule.criteria[n - 1]!, context);
  if (!rule.booleanFilter) return rule.criteria.every((_, i) => line(i + 1));
  try {
    return holds(parseLogic(rule.booleanFilter, rule.criteria.length), line);
  } catch {
    return false;
  }
}

const ORDERED: readonly RuleOperator[] = ['EQUAL', 'GT', 'GE', 'LT', 'LE', 'NE'];

/** The operators the filter window offers for a field. */
export function operatorsFor(type: FieldType): readonly RuleOperator[] {
  if (type === 'boolean') return ['EQUAL'];
  const compared: readonly RuleOperator[] = ['currency', 'double', 'int', 'percent', 'date', 'datetime', 'time'].includes(type) ? ORDERED
    : ['picklist', 'reference', 'id'].includes(type) ? ['EQUAL', 'NE'] : ['EQUAL', 'NE', 'CONTAINS'];
  return [...compared, 'BLANK', 'NOT_BLANK'];
}

export const OPERATOR_LABELS: Readonly<Record<RuleOperator, string>> = {
  EQUAL: 'Equal', NE: 'Not Equal', GT: 'Greater Than', GE: 'Greater Than or Equal', LT: 'Less Than', LE: 'Less Than or Equal', CONTAINS: 'Contains', BLANK: 'Is blank', NOT_BLANK: 'Is not blank',
};
