import { Decimal } from './decimal.js';
import { formatDate, formatTime } from './datetime.js';
import type { StaticType, Value } from './types.js';

/** A compiled expression, with what is known about it. Every text is safe to put inside a larger expression. */
export interface Sql {
  readonly text: string;
  readonly type: StaticType;
  /** Never null. */
  readonly notNull: boolean;
  /** A condition, never null, that is true when the page shows #Error!. `text` is then null or meaningless, but never fails. */
  readonly error: string | null;
  /** The value, when it does not depend on the record. */
  readonly known?: { readonly value: Value };
  /** At most this many decimal places and whole digits (numbers only). */
  readonly scale: number;
  readonly digits: number;
}

const PG_TYPES: Record<StaticType, string> = {
  number: 'numeric', text: 'text', date: 'date', datetime: 'timestamptz', time: 'time', boolean: 'boolean',
  picklist: 'text', multipicklist: 'text', null: 'text', location: 'text', any: 'text',
};

export function pgType(type: StaticType): string {
  return PG_TYPES[type];
}

/** The text form of a value that PostgreSQL reads back as the same value. */
export function wireText(value: Exclude<Value, null>, type: StaticType): string {
  if (value instanceof Decimal) return value.toString();
  if (type === 'date') return formatDate(value as number);
  if (type === 'datetime') return new Date(value as number).toISOString();
  if (type === 'time') return formatTime(value as number);
  // PostgreSQL text cannot hold a NUL character.
  return String(value).replaceAll('\0', '');
}

export function quote(text: string): string {
  const doubled = text.replaceAll('\0', '').replaceAll("'", "''");
  if (!/[\\\x01-\x1f]/.test(doubled)) return `'${doubled}'`;
  const escaped = doubled.replaceAll('\\', '\\\\')
    .replace(/[\x01-\x1f]/g, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
  return `E'${escaped}'`;
}

export function either(...conditions: readonly (string | null)[]): string | null {
  const given = [...new Set(conditions.filter((c) => c !== null))];
  if (given.includes('true')) return 'true';
  return given.length === 0 ? null : given.length === 1 ? given[0]! : `(${given.join(' OR ')})`;
}

export function both(condition: string, other: string | null): string | null {
  return other === null || condition === 'false' ? null : condition === 'true' ? other : `(${condition} AND ${other})`;
}

/** The expression as a true-or-false condition: blank counts as false. */
export function truth(sql: Sql): string {
  if (sql.known) return sql.known.value === true ? 'true' : 'false';
  return sql.notNull ? sql.text : `COALESCE(${sql.text}, false)`;
}

export interface SqlFacts {
  readonly notNull?: boolean;
  readonly error?: string | null;
  readonly scale?: number;
  readonly digits?: number;
}

/** An expression over arguments that are all worked out: it fails when one of them does. */
export function sqlOf(type: StaticType, text: string, args: readonly Sql[], facts: SqlFacts = {}): Sql {
  return {
    type, text,
    notNull: facts.notNull ?? false,
    error: either(...args.map((a) => a.error), facts.error ?? null),
    scale: facts.scale ?? Math.max(0, ...args.map((a) => a.scale)),
    digits: facts.digits ?? Math.max(1, ...args.map((a) => a.digits)),
  };
}

/** Text that may come out empty: empty counts as blank. */
export function sqlText(text: string, args: readonly Sql[], facts: SqlFacts = {}): Sql {
  return sqlOf('text', `NULLIF(${text}, '')`, args, facts);
}
