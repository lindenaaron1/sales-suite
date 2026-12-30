import type { CrmRecord, FieldValue, QueryResult, QuerySpec, RecordValues, RunContext, SortItem } from '../../contracts.js';
import type { FormulaOptions } from '../formula.js';
import { UnknownNameError, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { mayRead, mayReadPath } from '../access.js';
import { Params, Select, sortSql } from './select.js';
import { searchCondition } from './search.js';

export interface QueryDeps extends FormulaOptions {
  /** Turns a stored encrypted value into what this person may see. */
  reveal(ctx: RunContext, field: FieldModel, stored: string): string | null;
}

/** Every field a person may read, for a query that names none. */
export function readableFields(ctx: RunContext, object: ObjectModel): FieldModel[] {
  return object.fields.filter((f) => mayRead(ctx, f));
}

interface Prepared {
  readonly select: Select;
  readonly where: string;
}

/** The part that decides which records match: joins, formulas and the WHERE. */
export function prepareWhere(model: Model, ctx: RunContext, spec: QuerySpec, deps: QueryDeps, params: Params, sort: readonly SortItem[] = [], columns: readonly string[] = []): Prepared {
  const object = model.object(spec.object);
  const select = new Select(model, object, ctx, deps, params);
  for (const field of [...[...(spec.filters ?? []), ...sort].map((f) => f.field), ...columns]) {
    if (!mayReadPath(model, object, ctx, field, select.use(field))) throw new UnknownNameError('INVALID_FIELD', `There is no field "${field}" on ${object.def.name}.`);
  }
  for (const { field } of spec.lookupFilter?.filters ?? []) select.use(field);
  if (spec.scope === 'mine' && !object.byName.get('ownerid')?.column) {
    throw new UnknownNameError('INVALID_FIELD', `${object.def.labelPlural} have no owner, so they can't be filtered by "my records".`);
  }
  const conditions = [
    ...(spec.includeDeleted ? [] : ['NOT t.isdeleted']),
    ...(spec.scope === 'mine' ? [`t.ownerid = ${params.add(ctx.user.id)}::text`] : []),
    ...(spec.search?.trim() ? [searchCondition({
      model, object, alias: 't', text: spec.search, params, ctx, ...(spec.searchColumns && { columns: spec.searchColumns }),
      counts: (f) => mayRead(ctx, f) && (!spec.searchLayoutOnly || (object.searchFields?.has(f.name.toLowerCase()) ?? true)),
    })] : []),
    ...(spec.filters?.length ? [`(${select.where(spec.filters, spec.logic)})`] : []),
    ...(spec.lookupFilter ? [`(${select.where(spec.lookupFilter.filters, spec.lookupFilter.logic)})`] : []),
  ];
  return { select, where: conditions.length > 0 ? conditions.join(' AND ') : 'true' };
}

export async function runCount(model: Model, ctx: RunContext, spec: QuerySpec, deps: QueryDeps): Promise<number> {
  const params = new Params();
  const { select, where } = prepareWhere(model, ctx, spec, deps, params);
  const { rows } = await ctx.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${select.from()} WHERE ${where}`, params.values);
  return Number(rows[0]!.n);
}

export type MatchingSpec = Omit<QuerySpec, 'fields' | 'limit' | 'offset'> & {
  /** Fields whose values `sql` gives too, as `f0`, `f1` and so on. */
  readonly columns?: readonly string[];
};

/** The records of a query as a statement that gives their `id`, for counting or paging them in SQL written around it. */
export interface Matching {
  readonly sql: string;
  /** The ORDER BY of the query, for a statement that reads all of `sql`'s columns under this name. */
  orderBy(alias: string): string;
}

/** Leaves out the limit and offset. */
export function matching(model: Model, ctx: RunContext, spec: QuerySpec, deps: QueryDeps, params: Params, columns: readonly string[] = []): Matching & { readonly select: Select; readonly ownOrder: string } {
  const sort = spec.sort ?? [];
  const { select, where } = prepareWhere(model, ctx, spec, deps, params, sort, columns);
  const given = columns.map((path, i) => `, ${select.operand(path).sql} AS f${i}`);
  const orders = sort.map(({ field, direction, nulls }, i) => {
    // List views put blanks first when ascending and last when descending.
    const blanks = nulls ?? (direction === 'asc' ? 'first' : 'last');
    return { sql: sortSql(select.operand(field)), name: `k${i}`, tail: `${direction === 'asc' ? 'ASC' : 'DESC'} NULLS ${blanks === 'first' ? 'FIRST' : 'LAST'}` };
  });
  const last = sort.at(-1)?.direction === 'desc' ? 'DESC' : 'ASC';
  return {
    select,
    sql: `SELECT t.id${orders.map((o) => `, ${o.sql} AS ${o.name}`).join('')}${given.join('')} FROM ${select.from()} WHERE ${where}`,
    ownOrder: [...orders.map((o) => `${o.sql} ${o.tail}`), `t.id ${last}`].join(', '),
    orderBy: (alias) => [...orders.map((o) => `${alias}.${o.name} ${o.tail}`), `${alias}.id ${last}`].join(', '),
  };
}

/**
 * One statement in two parts: first the ids of the page (filters, sort, limit), then the page's fields. So the formulas
 * that are only shown are worked out for 50 records, not for 100,000.
 */
export async function runQuery(model: Model, ctx: RunContext, spec: QuerySpec, deps: QueryDeps): Promise<QueryResult> {
  const params = new Params();
  const { select, sql, ownOrder, orderBy } = matching(model, ctx, spec, deps, params);
  const page = `${sql} ORDER BY ${ownOrder}`
    + (spec.limit === undefined ? '' : ` LIMIT ${params.add(spec.limit)}::int`) + (spec.offset ? ` OFFSET ${params.add(spec.offset)}::int` : '');

  const object = select.object;
  const shown = new Select(model, object, ctx, deps, params);
  const fields = [...new Set(spec.fields)].flatMap((path) => {
    const field = shown.use(path);
    return mayReadPath(model, object, ctx, path, field) ? [{ path, field }] : [];
  });
  const columns = fields.map(({ path }, i) => `, ${shown.operand(path).sql} AS c${i}`).join('');
  const { rows } = await ctx.db.query<Record<string, unknown>>(
    `WITH p AS MATERIALIZED (${page}) SELECT p.id AS row_id${columns} FROM p JOIN ${shown.from(' ON t.id = p.id')}
     ORDER BY ${orderBy('p')}`, params.values);

  const records: CrmRecord[] = rows.map((row) => {
    const values: RecordValues = {};
    fields.forEach(({ path, field }, i) => { values[path] = fromDatabase(ctx, field, row[`c${i}`], deps); });
    return { id: row['row_id'] as string, object: object.def.name, values };
  });
  if (!spec.withTotal) return { records };
  const reachedEnd = spec.limit === undefined || (records.length < spec.limit && (records.length > 0 || !spec.offset));
  return { records, total: reachedEnd ? (spec.offset ?? 0) + records.length : await runCount(model, ctx, spec, deps) };
}

/** A column's value in the contract's form, also when the connection was set up by someone else. */
export function fromDatabase(ctx: RunContext, field: FieldModel, raw: unknown, deps: Pick<QueryDeps, 'reveal'>): FieldValue {
  const type = valueType(field);
  if (type === 'boolean') return raw === true;
  if (raw === null || raw === undefined || raw === '') return null;
  if (type === 'encryptedstring') return deps.reveal(ctx, field, String(raw));
  if (['currency', 'double', 'int', 'percent'].includes(type)) return Number(raw);
  if (raw instanceof Date) return type === 'date' ? raw.toISOString().slice(0, 10) : raw.toISOString();
  return raw as FieldValue;
}
