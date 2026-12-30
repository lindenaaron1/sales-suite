import type { FieldDef, FilterItem, RunContext } from '../../contracts.js';
import { quoted, wordOrder } from '../../db/names.js';
import { CIRCLE, compileFields, formulaEnv, type FormulaOptions } from '../formula.js';
import { UnknownNameError, relationshipOf, resolvePath, targetsOf, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { condition, type ConditionContext, type Operand } from './conditions.js';
import { applyLogic } from './logic.js';

/** The parameters of one statement, shared by every part of it. */
export class Params {
  readonly values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/**
 * Parameters of SQL that may still be left out: PostgreSQL refuses a statement with a parameter it does not use. Each one
 * is a mark until `settle` gives those that are left their number.
 */
class DeferredParams extends Params {
  override add(value: unknown): string {
    return `\x03${this.values.push(value) - 1}\x03`;
  }

  settle(into: Params): (sql: string) => string {
    const given = new Map<string, string>();
    return (sql) => sql.replace(/\x03(\d+)\x03/g, (_, index: string) => {
      const placeholder = given.get(index) ?? into.add(this.values[Number(index)]);
      given.set(index, placeholder);
      return placeholder;
    });
  }
}

interface Source {
  readonly alias: string;
  readonly object: ObjectModel;
}

let nestedCount = 0;

/**
 * The FROM of a query over one object: the joins that its paths need and the steps that work its formulas out.
 * First ask for every path with `use`, then read `operand` and `from`.
 */
export class Select {
  readonly #joins = new Map<string, Source[]>();
  readonly #joinSql: string[] = [];
  readonly #formulas = new Map<string, FieldModel>();
  #compiled: { readonly sql: ReadonlyMap<string, string>; readonly laterals: string } | null = null;

  constructor(
    readonly model: Model,
    readonly object: ObjectModel,
    readonly ctx: RunContext,
    readonly options: FormulaOptions,
    readonly params: Params,
    readonly alias = 't',
    /** The roll-ups this statement is inside of. */
    readonly inside: readonly FieldModel[] = [],
  ) {
    this.#joins.set('', [{ alias, object }]);
  }

  get conditions(): ConditionContext {
    return { now: this.ctx.now, timeZone: this.ctx.user.timeZone, param: (value, type) => `${this.params.add(value)}::${type}` };
  }

  /** Says that the statement needs a path, and gives the field it ends at. */
  use(path: string): FieldModel {
    const found = resolvePath(this.model, this.object, path);
    const isField = found?.field.name.toLowerCase() === path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    if (!found || !isField) throw new UnknownNameError('INVALID_FIELD', `There is no field "${path}" on ${this.object.def.name}.`);
    if (found.field.type === 'formula') {
      if (this.#compiled) throw new Error('Every formula must be asked for before the statement is written.');
      this.#formulas.set(path, found.field);
    }
    return found.field;
  }

  operand(path: string): Operand {
    const field = this.#formulas.get(path) ?? this.use(path);
    if (field.type !== 'formula') return { sql: this.#stored(path), field };
    return { sql: this.#compile().sql.get(path)!, field };
  }


  /** The filters as one condition. Their paths must have been given to `use`. */
  where(filters: readonly FilterItem[], logic: string | null | undefined): string {
    return applyLogic(logic, filters.map((f) => condition(this.operand(f.field), f, this.conditions)));
  }

  /** `on` joins the object's own table to something written before it. */
  from(on = ''): string {
    // Compiling adds joins, so it comes first.
    const { laterals } = this.#compile();
    return `${this.#table(this.object, this.alias)}${on}${this.#joinSql.join('')}${laterals}`;
  }

  /** PostgreSQL works the condition into the statement around it, so the indexes are used as without it. */
  #table(object: ObjectModel, alias: string): string {
    const rule = this.ctx.rows?.(object.def.name, 'r');
    return rule ? `(SELECT r.* FROM ${quoted(object.table)} r WHERE ${rule}) ${alias}` : `${quoted(object.table)} ${alias}`;
  }

  #compile(): { readonly sql: ReadonlyMap<string, string>; readonly laterals: string } {
    if (this.#compiled) return this.#compiled;
    if (this.#formulas.size === 0) return (this.#compiled = { sql: new Map(), laterals: '' });
    // A formula asks for every column it names, also for one in a branch that the compiler then drops.
    const deferred = new DeferredParams();
    const { sql, joins } = compileFields([...this.#formulas.keys()], formulaEnv(this.model, this.object, this.options), {
      column: (path) => this.#stored(path, deferred), param: (value) => deferred.add(value), now: this.ctx.now, user: this.ctx.user, timeZone: this.ctx.user.timeZone,
    }, `${this.alias}_f`);
    const settled = deferred.settle(this.params);
    return (this.#compiled = { sql: new Map([...sql].map(([path, text]) => [path, settled(text)])), laterals: joins && ` ${settled(joins)}` });
  }

  /** The SQL of a path that ends at anything but a formula. */
  #stored(path: string, params = this.params): string {
    const dot = path.lastIndexOf('.');
    const name = path.slice(dot + 1).toLowerCase();
    const parts = this.#sources(path.slice(0, Math.max(dot, 0))).flatMap(({ alias, object }) => {
      const field = object.byName.get(name);
      return field ? [this.#fieldSql(alias, object, field, params)] : [];
    });
    if (parts.length === 0) throw new UnknownNameError('INVALID_FIELD', `There is no field "${path}" on ${this.object.def.name}.`);
    return parts.length === 1 ? parts[0]! : `COALESCE(${parts.join(', ')})`;
  }

  /** The tables a chain of lookups leads to: several when a lookup may point at more than one object. */
  #sources(prefix: string): Source[] {
    const key = prefix.toLowerCase();
    const known = this.#joins.get(key);
    if (known) return known;
    const dot = prefix.lastIndexOf('.');
    const name = prefix.slice(dot + 1).toLowerCase();
    const found: Source[] = [];
    this.#joins.set(key, found);
    for (const from of this.#sources(prefix.slice(0, Math.max(dot, 0)))) {
      const lookup = from.object.byRelationship.get(name);
      if (!lookup) continue;
      for (const object of targetsOf(this.model, lookup)) {
        const alias = `${this.alias}_j${this.#joinSql.length + 1}`;
        this.#joinSql.push(` LEFT JOIN ${this.#table(object, alias)} ON ${alias}.id = ${from.alias}.${quoted(lookup.column!)} AND NOT ${alias}.isdeleted`);
        found.push({ alias, object });
      }
    }
    return found;
  }

  #fieldSql(alias: string, object: ObjectModel, field: FieldModel, params: Params): string {
    if (field.type === 'rollup') return this.#rollup(alias, field, params);
    return fieldSql(alias, object, field);
  }

  /** Worked out from the child records when read, so it is never out of date. */
  #rollup(alias: string, field: FieldModel, params: Params): string {
    const { childObject, childField, operation, summarizedField, filters = [] } = field.rollup!;
    if (this.inside.includes(field)) throw new UnknownNameError('INVALID_FIELD', `${field.label}: ${CIRCLE}`);
    const child = new Select(this.model, this.model.object(childObject), this.ctx, this.options, params, `r${++nestedCount % 1000}`, [...this.inside, field]);
    for (const filter of filters) child.use(filter.field);
    if (summarizedField) child.use(summarizedField);
    const lookup = child.operand(childField).sql;
    const value = operation === 'count' ? 'count(*)' : operation === 'sum' ? `COALESCE(sum(${child.operand(summarizedField!).sql}), 0)` : `${operation}(${child.operand(summarizedField!).sql})`;
    const where = child.where(filters, null);
    return `(SELECT ${value} FROM ${child.from()} WHERE ${lookup} = ${alias}.id AND NOT ${child.alias}.isdeleted AND ${where})`;
  }
}

/** A field's SQL on its own table. Only functions that always give the same result, so that it can be indexed. */
export function fieldSql(alias: string, object: ObjectModel, field: FieldModel): string {
  if (field.column) return `${alias}.${quoted(field.column)}`;
  const part = (name: string): string => `${alias}.${quoted(object.byName.get(name.toLowerCase())!.column!)}`;
  const parts = field.parts ?? [];
  if (parts.length === 0) return 'NULL::text';
  if (field.type === 'location') return `(${part(parts[0]!)}::text || ', ' || ${part(parts[1]!)}::text)`;
  if (field.type === 'name') return joined(parts.map(part), ' ');
  const at = (name: string): string => { const found = parts.find((p) => p.endsWith(name)); return found ? part(found) : 'NULL::text'; };
  const together = (separator: string, ...of: string[]): string => `NULLIF(concat_ws(${separator}, ${of.join(', ')}), '')`;
  return together("E'\\n'", at('Street'), together("' '", together("', '", at('City'), at('State')), at('PostalCode')), at('Country'));
}

/** `concat_ws` without the "may change" mark that would keep it out of an index. */
function joined(parts: readonly string[], separator: string): string {
  const [first, ...rest] = parts;
  return rest.reduce((sql, part) => `CASE WHEN ${sql} IS NULL THEN ${part} WHEN ${part} IS NULL THEN ${sql} ELSE ${sql} || '${separator}' || ${part} END`, `(${first!})`);
}

/** How a field sorts: text without regard to case, a picklist in the order of its values. */
export function sortSql({ sql, field }: Operand): string {
  const type = field.type === 'formula' || field.type === 'rollup' ? field.resultType : field.type;
  if (type === 'picklist' && field.picklist?.length) {
    const order = field.picklist.map((p) => `'${p.value.replaceAll("'", "''")}'`).join(', ');
    return `CASE WHEN ${sql} IS NOT NULL THEN COALESCE(array_position(ARRAY[${order}]::text[], ${sql}), ${field.picklist.length + 1}) END`;
  }
  if (type === 'boolean' || ['currency', 'double', 'int', 'percent', 'date', 'datetime', 'time'].includes(type ?? '')) return sql;
  if (type === 'id' || type === 'reference') return sql;
  return wordOrder(sql);
}

export function relationshipNames(object: ObjectModel): string[] {
  return object.fields.flatMap((f: FieldDef) => relationshipOf(f) ?? []);
}
