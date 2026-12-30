import { planFormulaFields } from '../formula/index.js';
import { valueType } from '../records/model.js';
import type { Operand } from '../records/query/conditions.js';
import { wordOrder } from '../db/names.js';
import { Params, Select, sortSql } from '../records/query/select.js';
import type { BucketItem } from './body.js';
import type { ReportField, ReportFields } from './fields.js';
import type { Table } from './schema.js';

interface Child {
  readonly table: Table;
  /** The step's name outside, and the table's name inside it. */
  readonly alias: string;
  readonly select: Select;
  /** What the step hands on, by path. */
  readonly columns: Map<string, string>;
}

/**
 * The FROM of one statement of a report: the main object with its lookups, the related records beside it, and the
 * report's own formulas. First `need` everything, then read `operand` and `from`, as with the records' own `Select`.
 */
export class RowSource {
  readonly params = new Params();
  readonly #base: Select;
  readonly #children: Child[];
  readonly #formulas = new Map<string, ReportField>();
  #formulaPlan: { readonly sql: ReadonlyMap<string, string>; readonly joins: string } | null = null;
  readonly #buckets = new Map<string, string>();

  constructor(private readonly fields: ReportFields) {
    const { schema, ctx, options } = fields;
    this.#base = new Select(schema.model, schema.base.object, ctx, options, this.params, 't');
    this.#children = schema.tables.slice(1).map((table, i) => ({
      table, alias: `j${i + 1}`, columns: new Map<string, string>(), select: new Select(schema.model, table.object, ctx, options, this.params, `c${i + 1}`),
    }));
    for (const child of this.#children) child.select.use(child.table.lookup!.name);
  }

  need(field: ReportField): void {
    if (field.bucket) return this.need(field.bucket.source);
    if (field.formula) {
      if (this.#formulas.has(field.key)) return;
      this.#formulas.set(field.key, field);
      return field.formula.uses.forEach((f) => this.need(f));
    }
    const { table, path } = field.from!;
    for (const wanted of field.namePath ? [path, field.namePath] : [path]) this.#needPath(table, wanted);
  }

  #needPath(table: Table, path: string): void {
    const child = this.#children.find((c) => c.table === table);
    (child?.select ?? this.#base).use(path);
    if (child && !child.columns.has(path)) child.columns.set(path, `f${child.columns.size}`);
  }

  operand(field: ReportField): Operand {
    if (field.bucket) return { sql: this.#bucket(field), field: field.def };
    if (field.formula) return { sql: this.#compiled().sql.get(field.name)!, field: field.def };
    return { sql: this.#path(field.from!.table, field.from!.path), field: field.def };
  }

  /** The name of the record that a lookup points at. */
  nameOf(field: ReportField): string | null {
    return field.namePath ? this.#path(field.from!.table, field.namePath) : null;
  }

  #path(table: Table, path: string): string {
    const child = this.#children.find((c) => c.table === table);
    return child ? `${child.alias}.${child.columns.get(path)!}` : this.#base.operand(path).sql;
  }

  get timeZone(): string {
    return this.fields.ctx.user.timeZone;
  }

  /** One id per object of the report type; together they name a row. */
  get ids(): string[] {
    return ['t.id', ...this.#children.map((c) => `${c.alias}.id`)];
  }

  /** The id of the record a number belongs to, when related records repeat that record in several rows; else null. */
  repeatedBy(field: ReportField): string | null {
    const tables = new Set(this.#tablesOf(field));
    if (tables.size !== 1 || this.#children.length === 0) return null;
    const [own] = tables;
    // Only the last of a single chain of related records has a row of its own for each record.
    const isLast = this.#children.at(-1)!.table === own && this.#children.every((c, i) => c.table.parent === (this.#children[i - 1]?.table ?? this.fields.schema.base));
    if (isLast) return null;
    const child = this.#children.find((c) => c.table === own);
    return child ? `${child.alias}.id` : 't.id';
  }

  #tablesOf(field: ReportField): Table[] {
    if (field.bucket) return this.#tablesOf(field.bucket.source);
    return field.formula ? field.formula.uses.flatMap((f) => this.#tablesOf(f)) : [field.from!.table];
  }

  /** `pinned` is a step named so before it, whose `id0`, `id1`… name the rows wanted. */
  from(pinned?: string): string {
    const own = this.#base.from(pinned ? ` ON t.id = ${pinned}.id0` : '');
    const steps = this.#children.map((child, i) => {
      const { table, alias, select, columns } = child;
      const parent = this.#children.find((c) => c.table === table.parent);
      const shown = [`${select.alias}.id AS id`, ...[...columns].map(([path, name]) => `${select.operand(path).sql} AS ${name}`)];
      const lookup = select.operand(table.lookup!.name).sql;
      const only = pinned ? ` AND ${select.alias}.id = ${pinned}.id${i + 1}` : '';
      return ` ${table.outer ? 'LEFT' : 'INNER'} JOIN LATERAL (SELECT ${shown.join(', ')} FROM ${select.from()} WHERE ${lookup} = ${parent ? parent.alias : 't'}.id AND NOT ${select.alias}.isdeleted${only}) ${alias} ON true`;
    });
    return `${pinned ? `${pinned} JOIN ` : ''}${own}${steps.join('')}${this.#compiled().joins}`;
  }

  #compiled(): { readonly sql: ReadonlyMap<string, string>; readonly joins: string } {
    if (this.#formulaPlan) return this.#formulaPlan;
    if (this.#formulas.size === 0) return (this.#formulaPlan = { sql: new Map(), joins: '' });
    const { ctx, env } = this.fields;
    const names = [...this.#formulas.values()].map((f) => f.name);
    const plan = planFormulaFields(names, env, {
      column: (path) => this.operand(this.fields.find(path)).sql, param: (value) => this.params.add(value), now: ctx.now, user: ctx.user, timeZone: ctx.user.timeZone,
    }, 'rf');
    return (this.#formulaPlan = { sql: new Map([...plan.fields].map(([name, f]) => [name, `(${f.sql})`])), joins: plan.joins });
  }

  #bucket(field: ReportField): string {
    let sql = this.#buckets.get(field.key);
    if (!sql) {
      sql = bucketSql(field.bucket!.item, this.operand(field.bucket!.source), this.params);
      this.#buckets.set(field.key, sql);
    }
    return sql;
  }
}

export interface RowSort {
  readonly field: ReportField;
  readonly descending: boolean;
}

/** Rows in the chosen order, blanks first going up as in a list; the ids make the order the same every time. */
export function rowOrder(source: RowSource, sort: RowSort | null): string {
  const name = sort && source.nameOf(sort.field);
  const chosen = sort ? [`${name ? wordOrder(name) : sortSql(source.operand(sort.field))} ${sort.descending ? 'DESC NULLS LAST' : 'ASC NULLS FIRST'}`] : [];
  return [...chosen, ...source.ids].join(', ');
}

/** A range starts above `from` and ends with `to`, as the editor shows it ("> 100 to 500"). */
function bucketSql(item: BucketItem, { sql: stored, field }: Operand, params: Params): string {
  const add = (value: unknown, type: string): string => `${params.add(value)}::${type}`;
  const sql = item.type === 'number' && item.blankAsZero ? `COALESCE(${stored}, 0)` : stored;
  const cases = item.values.map(({ label, from, to, texts }) => {
    const range = [...(from === null ? [] : [`${sql} > ${add(from, 'numeric')}`]), ...(to === null ? [] : [`${sql} <= ${add(to, 'numeric')}`])];
    const holds = item.type === 'text' ? `${wordOrder(`${sql}::text`)} = ANY(${add(texts.map((t) => t.toLowerCase()), 'text[]')})` : range.join(' AND ') || `${sql} IS NOT NULL`;
    return ` WHEN ${holds} THEN ${add(label, 'text')}`;
  });
  const isText = !['currency', 'double', 'int', 'percent', 'boolean'].includes(valueType(field));
  const otherwise = item.other !== null ? add(item.other, 'text') : item.type === 'text' ? `${sql}::text` : 'NULL';
  return `(CASE WHEN ${isText ? `NULLIF(${sql}, '')` : sql} IS NULL THEN NULL${cases.join('')} ELSE ${otherwise} END)`;
}
