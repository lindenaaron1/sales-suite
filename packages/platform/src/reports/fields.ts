import type { FieldDef, RunContext } from '../contracts.js';
import { checkFormula, type FormulaEnv, type ResultType } from '../formula/index.js';
import { mayReadPath } from '../records/access.js';
import { formulaEnv, type FormulaOptions } from '../records/formula.js';
import { relationshipOf, resolvePath, targetsOf, UnknownNameError, valueType, type ObjectModel } from '../records/model.js';
import type { BucketItem, FormulaItem, ReportBody } from './body.js';
import { ReportError, type Problems } from './errors.js';
import type { ReportSchema, ResolvedColumn, Table } from './schema.js';

/** Anything a report can show, group by, filter by or summarize. */
export interface ReportField {
  /** The same for every spelling of the same column. */
  readonly key: string;
  readonly name: string;
  readonly label: string;
  readonly def: FieldDef;
  /** Null for buckets and row-level formulas. */
  readonly from: { readonly table: Table; readonly path: string } | null;
  /** A lookup: the path to the name of the record it points at. */
  readonly namePath: string | null;
  readonly bucket?: { readonly item: BucketItem; readonly source: ReportField };
  readonly formula?: { readonly item: FormulaItem; readonly uses: readonly ReportField[] };
}

const RESULT_TYPES: Readonly<Record<string, ResultType>> = {
  number: 'double', double: 'double', int: 'double', currency: 'currency', percent: 'percent', text: 'string', string: 'string', date: 'date', datetime: 'datetime', boolean: 'boolean', checkbox: 'boolean',
};

/** A design writes `Number`, `Currency` and so on for the result of a report's formula. */
export function formulaResult(item: FormulaItem): { readonly type: ResultType; readonly scale: number } {
  return { type: RESULT_TYPES[item.dataType] ?? 'double', scale: item.scale };
}

export const isNumeric = (field: FieldDef): boolean => ['currency', 'double', 'int', 'percent'].includes(valueType(field));
export const isDate = (field: FieldDef): boolean => ['date', 'datetime'].includes(valueType(field));

/** Every column of one report by name, with its buckets and row-level formulas. */
export class ReportFields {
  readonly #made = new Map<string, ReportField>();
  readonly #open = new Set<string>();
  /** What the report's row-level formulas may refer to. */
  readonly env: FormulaEnv;

  constructor(readonly schema: ReportSchema, readonly ctx: RunContext, readonly options: FormulaOptions, private readonly body: ReportBody) {
    const own = formulaEnv(schema.model, schema.base.object, options);
    this.env = {
      object: schema.base.object.def.name, blankAsZero: true, labels: options.labels, kind: 'formulaField',
      field: (path) => {
        if (path.startsWith('$')) return own.field(path);
        const found = this.#maybe(path);
        if (!found) return null;
        // Formula fields of records reach a report's formula as finished values.
        return found.formula ? found.def : { ...found.def, name: path.slice(path.lastIndexOf('.') + 1), type: valueType(found.def), formula: undefined, computedBy: undefined };
      },
    };
  }

  #maybe(name: string): ReportField | null {
    try {
      return this.find(name);
    } catch (error) {
      if (error instanceof UnknownNameError || error instanceof ReportError) return null;
      throw error;
    }
  }

  /** Throws when there is no such column, or when this person may not see it. */
  find(name: string): ReportField {
    const spelled = name.toLowerCase();
    const known = this.#made.get(spelled);
    if (known) return known;
    const field = this.#make(name, spelled);
    this.#made.set(spelled, field);
    return field;
  }

  has(name: string): boolean {
    return this.#maybe(name) !== null;
  }

  /** A field that is there, but not for this person's role. */
  isHidden(name: string): boolean {
    try {
      return !this.#mayRead(this.schema.resolve(name));
    } catch (error) {
      if (error instanceof UnknownNameError) return false;
      throw error;
    }
  }

  #mayRead({ table, path, field }: ResolvedColumn): boolean {
    return mayReadPath(this.schema.model, table.object, this.ctx, path, field);
  }

  #make(name: string, spelled: string): ReportField {
    const bucket = this.body.buckets.find((b) => b.name.toLowerCase() === spelled);
    if (bucket) return this.#bucket(bucket);
    const formula = this.body.rowFormulas.find((f) => f.name.toLowerCase() === spelled);
    if (formula) return this.#formula(formula);

    const column = this.schema.resolve(name);
    const { table, path, field } = column;
    if (!this.#mayRead(column)) throw new UnknownNameError('INVALID_FIELD', `There is no column "${name}" in the report type "${this.schema.label}".`);
    return {
      key: `${table.name}$${path}`.toLowerCase(), name, label: this.#label(table, path, field), def: field, from: { table, path },
      namePath: valueType(field) === 'reference' ? this.namePath(table.object, path, field) : null,
    };
  }

  /** The way to the name of the record a lookup points at. */
  namePath(object: ObjectModel, path: string, field: FieldDef): string | null {
    const target = targetsOf(this.schema.model, field)[0];
    const relationship = relationshipOf(field);
    if (!target || !relationship) return null;
    const full = `${path.slice(0, path.lastIndexOf('.') + 1)}${relationship}.${target.def.nameField}`;
    return resolvePath(this.schema.model, object, full) ? full : null;
  }

  /** `Zone: Zone Name` for a field of a record looked up; plain for an object that belongs to the report type. */
  #label(table: Table, path: string, field: FieldDef): string {
    const parts = path.split('.');
    if (parts.length === 1) return field.label;
    const isUp = table === this.schema.base && parts.length === 2 && this.schema.ups.some((u) => u.relationship.toLowerCase() === parts[0]!.toLowerCase());
    if (isUp) return field.label;
    let object: ObjectModel | undefined = table.object;
    let lookup: FieldDef | undefined;
    for (const step of parts.slice(0, -1)) {
      lookup = object?.byRelationship.get(step.toLowerCase());
      object = lookup ? targetsOf(this.schema.model, lookup)[0] : undefined;
    }
    const isUserName = object?.def.name === 'User' && object.def.nameField === field.name;
    return isUserName ? lookup!.label : `${lookup?.label ?? parts.at(-2)}: ${field.label}`;
  }

  #bucket(item: BucketItem): ReportField {
    const source = this.find(item.source);
    if (source.bucket || source.formula) throw new ReportError('INVALID', `The bucket "${item.label}" must be over a field of the report type.`);
    if (item.type === 'number' && !isNumeric(source.def)) throw new ReportError('INVALID', `The bucket "${item.label}" has ranges of numbers, but ${source.label} is not a number.`);
    if (isDate(source.def)) throw new ReportError('INVALID', `${source.label} is a date, and dates can't be put in buckets. Group by the date instead.`);
    const labels = [...new Set([...item.values.map((v) => v.label), ...(item.other === null ? [] : [item.other])])];
    return {
      key: item.name.toLowerCase(), name: item.name, label: item.label, from: null, namePath: null, bucket: { item, source },
      // As a picklist its groups come in the order the buckets were made in.
      def: { object: '', name: item.name, label: item.label, type: 'picklist', custom: true, createable: false, updateable: false, picklist: labels.map((l) => ({ value: l, label: l })) },
    };
  }

  #formula(item: FormulaItem): ReportField {
    const spelled = item.name.toLowerCase();
    if (this.#open.has(spelled)) throw new ReportError('INVALID', `The formula "${item.label}" uses itself.`);
    this.#open.add(spelled);
    try {
      const { type, scale } = formulaResult(item);
      const { errors, fields } = checkFormula(item.formula, { ...this.env, result: { type, scale } }, type);
      if (errors.length > 0) throw new ReportError('INVALID', `The formula "${item.label}" is not right. ${errors[0]!.message}`);
      return {
        key: spelled, name: item.name, label: item.label, from: null, namePath: null, formula: { item, uses: fields.filter((f) => !f.startsWith('$')).map((f) => this.find(f)) },
        def: { object: '', name: item.name, label: item.label, type: 'formula', resultType: type, scale, formula: item.formula, blankAsZero: true, custom: true, createable: false, updateable: false },
      };
    } finally {
      this.#open.delete(spelled);
    }
  }

  /** Checks buckets and formulas that nothing uses yet, too. */
  check(problems: Problems, path: string): void {
    for (const [at, items] of [[`${path}buckets`, this.body.buckets], [`${path}customDetailFormulas`, this.body.rowFormulas]] as const) {
      items.forEach((item, i) => {
        if (!/^\w+$/.test(item.name)) problems.error(`${at}[${i}]`, `"${item.label}" needs a name of letters, digits and underscores.`);
        else problems.try(`${at}[${i}]`, () => this.find(item.name));
      });
    }
  }
}
