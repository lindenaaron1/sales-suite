import type { FieldValue, FilterItem, FilterOperator, JsonObject, RecordValues, SortItem } from '@sales-suite/platform';

/** What was sent can't be used. The message is shown to the person as it is. */
export class BadInput extends Error {
  override readonly name = 'BadInput';
}

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const PATH = /^[A-Za-z][A-Za-z0-9_]{0,79}(\.[A-Za-z][A-Za-z0-9_]{0,79}){0,5}$/;
const RECORD_ID = /^[A-Za-z0-9]{15,18}$/;
/** Design names have spaces and marks in them (`Lead.Lead Layout`), but never control characters. */
const DESIGN_NAME = /^[^\u0000-\u001f\u007f]{1,200}$/;
const OPERATORS: readonly FilterOperator[] = [
  'equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith', 'endsWith',
  'includes', 'excludes', 'within', 'isNull', 'in', 'notIn',
];
const MAX_TEXT = 131_072;

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isRecordId = (value: unknown): value is string => typeof value === 'string' && RECORD_ID.test(value);

const isFieldValue = (value: unknown): value is FieldValue =>
  value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= MAX_TEXT);

/**
 * Reads one body, query string or set of path parameters. Each method checks one member and gives it back in its type,
 * or refuses with a plain message. Without a fallback a member must be there.
 */
export class Input {
  readonly #from: Record<string, unknown>;

  constructor(from: unknown, readonly place = 'The request') {
    if (from !== undefined && from !== null && !isObject(from)) throw new BadInput(`${place} must be an object.`);
    this.#from = from ?? {};
  }

  has(name: string): boolean {
    return Object.hasOwn(this.#from, name) && this.#from[name] !== undefined;
  }

  raw(name: string): unknown {
    return this.has(name) ? this.#from[name] : undefined;
  }

  #read<T>(name: string, fallback: T | undefined, what: string, take: (value: unknown) => T | undefined): T {
    const value = this.raw(name);
    if (value === undefined || value === null) {
      if (fallback !== undefined) return fallback;
      throw new BadInput(`"${name}" is missing.`);
    }
    const taken = take(value);
    if (taken === undefined) throw new BadInput(`"${name}" must be ${what}.`);
    return taken;
  }

  text(name: string, options: { readonly max?: number; readonly fallback?: string } = {}): string {
    const max = options.max ?? 255;
    return this.#read(name, options.fallback, `text of at most ${max} characters`, (v) => (typeof v === 'string' && v.length <= max ? v : undefined));
  }

  /** Text or null; an empty text counts as null. */
  textOrNull(name: string, max = 255): string | null {
    return this.text(name, { max, fallback: '' }) || null;
  }

  /** An API name of one part: `Lead`, `Region__c`. */
  name(name: string, fallback?: string): string {
    return this.#read(name, fallback, 'an API name', (v) => (typeof v === 'string' && NAME.test(v) ? v : undefined));
  }

  /** A field or a path through lookups. */
  path(name: string): string {
    return this.#read(name, undefined, 'a field name', (v) => (typeof v === 'string' && PATH.test(v) ? v : undefined));
  }

  designName(name: string): string {
    return this.#read(name, undefined, 'a name', (v) => (typeof v === 'string' && DESIGN_NAME.test(v) ? v : undefined));
  }

  id(name: string): string {
    return this.#read(name, undefined, 'a record id', (v) => (isRecordId(v) ? v : undefined));
  }

  idOrNull(name: string): string | null {
    const value = this.raw(name);
    return value === undefined || value === null || value === '' ? null : this.id(name);
  }

  bool(name: string, fallback?: boolean): boolean {
    return this.#read(name, fallback, 'true or false', (v) => (typeof v === 'boolean' ? v : v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : undefined));
  }

  int(name: string, options: { readonly min?: number; readonly max?: number; readonly fallback?: number } = {}): number {
    const { min = 0, max = 1_000_000 } = options;
    return this.#read(name, options.fallback, `a whole number from ${min} to ${max}`, (v) => {
      const n = typeof v === 'string' && /^-?\d{1,12}$/.test(v) ? Number(v) : v;
      return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
    });
  }

  number(name: string, fallback?: number): number {
    return this.#read(name, fallback, 'a number', (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined));
  }

  oneOf<T extends string>(name: string, choices: readonly T[], fallback?: T): T {
    return this.#read(name, fallback, `one of: ${choices.join(', ')}`, (v) => choices.find((c) => c === v));
  }

  /** An instant, as ISO text in UTC. */
  instant(name: string): string {
    return this.#read(name, undefined, 'a date and time', (v) => {
      const at = typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) ? Date.parse(v) : Number.NaN;
      return Number.isNaN(at) ? undefined : new Date(at).toISOString();
    });
  }

  /** `YYYY-MM-DD` */
  day(name: string): string {
    return this.#read(name, undefined, 'a date', (v) => (typeof v === 'string' && isDay(v) ? v : undefined));
  }

  object(name: string, fallback?: JsonObject): JsonObject {
    return this.#read(name, fallback, 'an object', (v) => (isObject(v) ? v as JsonObject : undefined));
  }

  /** A member that is itself read with an `Input`. */
  within(name: string): Input {
    return new Input(this.object(name), `"${name}"`);
  }

  list<T>(name: string, take: (item: unknown, index: number) => T, options: { readonly max?: number; readonly fallback?: readonly T[] } = {}): readonly T[] {
    const max = options.max ?? 200;
    return this.#read<readonly T[]>(name, options.fallback, `a list of at most ${max}`, (v) => (Array.isArray(v) && v.length <= max ? v.map(take) : undefined));
  }

  ids(name: string, max = 200): readonly string[] {
    return this.list(name, (v) => {
      if (!isRecordId(v)) throw new BadInput(`"${name}" holds something that is not a record id.`);
      return v;
    }, { max });
  }

  texts(name: string, options: { readonly max?: number; readonly length?: number; readonly fallback?: readonly string[] } = {}): readonly string[] {
    const length = options.length ?? 255;
    return this.list(name, (v) => {
      if (typeof v !== 'string' || v.length > length) throw new BadInput(`"${name}" holds something that is not text of at most ${length} characters.`);
      return v;
    }, options);
  }

  fieldList(name: string, options: { readonly max?: number; readonly fallback?: readonly string[] } = {}): readonly string[] {
    return this.list(name, (v) => {
      if (typeof v !== 'string' || !PATH.test(v)) throw new BadInput(`"${name}" holds something that is not a field name.`);
      return v;
    }, options);
  }

  /** `a,b,c` in a query string. */
  paths(name: string): readonly string[] | null {
    const given = this.textOrNull(name, 8000);
    if (given === null) return null;
    const paths = given.split(',').map((p) => p.trim()).filter((p) => p !== '');
    const wrong = paths.find((p) => !PATH.test(p));
    if (wrong !== undefined) throw new BadInput(`"${name}" holds something that is not a field name.`);
    return paths;
  }

  values(name: string): RecordValues {
    return recordValues(this.object(name), name);
  }

  /** The whole body as a record's values. */
  allValues(): RecordValues {
    return recordValues(this.#from, 'values');
  }

  all(): JsonObject {
    return this.#from as JsonObject;
  }

  sort(name: string): readonly SortItem[] {
    return this.list(name, (item): SortItem => {
      const from = new Input(item, `"${name}"`);
      const nulls = from.has('nulls') ? from.oneOf('nulls', ['first', 'last'] as const) : undefined;
      return { field: from.path('field'), direction: from.oneOf('direction', ['asc', 'desc'] as const, 'asc'), ...(nulls && { nulls }) };
    }, { max: 5, fallback: [] });
  }

  filters(name: string): readonly FilterItem[] {
    return this.list(name, (item): FilterItem => {
      const from = new Input(item, `"${name}"`);
      const value = from.raw('value') ?? null;
      const good = isFieldValue(value) || (Array.isArray(value) && value.length <= 1000 && value.every(isFieldValue));
      if (!good) throw new BadInput(`The filter on ${from.path('field')} has a value that can't be used.`);
      return { field: from.path('field'), operator: from.oneOf('operator', OPERATORS), value: value as FilterItem['value'], ...(from.bool('literal', false) && { literal: true }) };
    }, { max: 50, fallback: [] });
  }
}

export function recordValues(from: Record<string, unknown>, name: string): RecordValues {
  const entries = Object.entries(from);
  if (entries.length > 500) throw new BadInput(`"${name}" has too many fields.`);
  for (const [field, value] of entries) {
    if (!NAME.test(field)) throw new BadInput(`"${name}" holds something that is not a field name.`);
    if (!isFieldValue(value)) throw new BadInput(`The value of ${field} can't be used.`);
  }
  return Object.fromEntries(entries) as RecordValues;
}

export function isDay(text: string): boolean {
  const at = /^\d{4}-\d\d-\d\d$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  return at !== null && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text);
}