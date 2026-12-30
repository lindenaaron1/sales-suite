import type { FieldDef, FieldType, FieldValue, UserContext } from '../contracts.js';
import type { Decimal } from './decimal.js';

export type ResultType = Exclude<FieldType, 'formula' | 'rollup'>;

/** The types an expression can have while it is worked out. `any` follows an error already reported. */
export type StaticType =
  | 'number' | 'text' | 'date' | 'datetime' | 'time' | 'boolean' | 'picklist' | 'multipicklist' | 'location' | 'null' | 'any';

/**
 * A value inside the engine. Numbers are exact decimals; a date is days since 1970-01-01; a date/time is milliseconds
 * since 1970 UTC; a time is milliseconds since midnight. Blank text is always null, never ''.
 */
export type Value = null | boolean | string | number | Decimal;

export interface FormulaError {
  /** Complete, as Check Syntax shows it: "Error: Field X does not exist. Check spelling." */
  readonly message: string;
  /** Offsets into the source, so the editor can select the place. */
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly column: number;
}

interface Position {
  readonly start: number;
  readonly end: number;
}

export type BinaryOperator = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=' | '&&' | '||';

export type Ast = Position & (
  | { readonly kind: 'number'; readonly value: string }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'null' }
  | { readonly kind: 'field'; readonly path: string }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Ast[] }
  | { readonly kind: 'binary'; readonly op: BinaryOperator; readonly left: Ast; readonly right: Ast }
  | { readonly kind: 'unary'; readonly op: '+' | '-' | 'NOT'; readonly arg: Ast }
);

/** Where a formula is used. It decides which functions and field types are allowed; absent means all of them. */
export type FormulaKind = 'formulaField' | 'validationRule' | 'defaultValue' | 'flow' | 'button';

/** A locked function (`FieldDef.computedBy`) that the server supplies in place of the field's formula. */
export interface ComputedFunction {
  /** Paths are relative to the record that holds the field. The result has the field's own form (a percent as 50, not 0.5). */
  evaluate(args: ComputedArgs & { value(path: string): FieldValue }): FieldValue;
  /** One SQL expression that never fails and has the field's own type. `column` gives a stored or formula field's value. */
  sql(args: ComputedArgs & { column(path: string): string; param(value: string): string }): string;
}

export interface ComputedArgs {
  readonly field: FieldDef;
  readonly path: string;
  readonly now: Date;
  readonly timeZone: string;
  readonly user: UserContext;
}

/**
 * What a formula may refer to. The engine remembers work per environment object, so give a new object after a design
 * changes, and reuse the same one for many records.
 */
export interface FormulaEnv {
  readonly object: string;
  /** A field by path (`City`, `Owner.FirstName`, `$User.Title`, `$Record.Phone`), or null when there is none. */
  field(path: string): FieldDef | null;
  readonly blankAsZero: boolean;
  readonly computed?: Readonly<Record<string, ComputedFunction>>;
  readonly labels?: Readonly<Record<string, string>>;
  readonly kind?: FormulaKind;
  /** Flows treat a picklist value as text. */
  readonly picklistAsText?: boolean;
  /** The field the result goes into: numbers are rounded half up to `scale`, a percent is multiplied by 100. */
  readonly result?: { readonly type: ResultType; readonly scale?: number };
}

export interface EvaluationContext {
  /** The stored value of a field by path. Formula fields are worked out by the engine and never asked for. */
  values(path: string): FieldValue | undefined;
  /** The stored value before this save. */
  prior?(path: string): FieldValue | undefined;
  readonly isNew?: boolean;
  readonly isClone?: boolean;
  readonly user: UserContext;
  readonly now: Date;
  readonly timeZone: string;
  label?(name: string): string | null | undefined;
  /** Other global fields: `$UserRole.Name`, `$Profile.Name`, `$Organization.Name`, `$Api.Session_ID`. */
  global?(path: string): FieldValue | undefined;
}

export interface CompileContext {
  /** The SQL of a stored field; the caller joins the lookups. Asked for each path at most once. */
  column(path: string): string;
  /** Adds a text parameter to the query and returns its placeholder (`$3`). */
  param(value: string): string;
  readonly user: UserContext;
  readonly now: Date;
  readonly timeZone: string;
  label?(name: string): string | null | undefined;
  global?(path: string): FieldValue | undefined;
}

/** Text that stands in place of the value of a formula that failed. */
export const ERROR_TEXT = '#Error!';

/** A formula that cannot be used: it has syntax or type errors, or no SQL form. */
export class FormulaCompileError extends Error {
  constructor(readonly errors: readonly FormulaError[]) {
    super(errors.map((e) => e.message).join('; '));
    this.name = 'FormulaCompileError';
  }
}

/** Stops the evaluation of one record: the page shows #Error!. */
export class FormulaRuntimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaRuntimeError';
  }
}
