import type { ExportRequest } from '../../api.js';
import type { FieldDef, FieldValue, ObjectDescribe, QuerySpec, RecordValues, RunContext } from '../../contracts.js';
import { fieldForPerson, relationshipOf, valueType, type Records } from '../../records/index.js';
import { DataError } from '../errors.js';
import type { ExportColumn, ExportRow, ExportTable } from '../write/cells.js';
import type { ExportSources, SourceQuery } from './sources.js';

type Reader = Pick<Records, 'describe' | 'query'>;

interface Column extends ExportColumn {
  /** A field, or a path through lookups. */
  readonly path: string;
  /** The value is HTML made by a formula: the file gets its text. */
  readonly html: boolean;
}

const PAGE = 1000;

/** The table of an export: its columns, and its rows read a page at a time while the file is written. */
export async function exportTable(records: Reader, ctx: RunContext, sources: ExportSources, request: ExportRequest): Promise<ExportTable> {
  const { source } = request;
  if ('report' in source) {
    if (!sources.report) throw notAvailable();
    if (request.format === 'csv' && request.reportLayout === 'formatted') throw new DataError('BAD_PLAN', 'A formatted report is an Excel file. For CSV choose "Details only".');
    return sources.report(ctx, source.report, request.reportLayout ?? 'details', source.body);
  }
  const query = 'list' in source ? await sources.list?.(ctx, source.list)
    : await objectQuery(records, source.object, source.spec);
  if (!query) throw notAvailable();
  const describe = await records.describe(query.spec.object);
  const columns = await chooseColumns(records, ctx, describe, query, request.columns);
  if (columns.length === 0) throw new DataError('BAD_PLAN', 'Choose at least one field to export.');
  return { name: query.name, columns, rows: readRows(records, ctx, query.spec, columns, { only: request.ids, order: query.order }) };
}

const notAvailable = (): DataError => new DataError('BAD_PLAN', "This can't be exported.");

async function objectQuery(records: Reader, object: string, spec: QuerySpec): Promise<SourceQuery> {
  const describe = await records.describe(object);
  return { name: describe.labelPlural, spec: { ...spec, object: describe.name }, columns: spec.fields.map((field) => ({ field })) };
}

async function chooseColumns(records: Reader, ctx: RunContext, describe: ObjectDescribe, query: SourceQuery, wanted: ExportRequest['columns']): Promise<Column[]> {
  if (wanted === 'all' || (wanted === 'visible' && query.columns.length === 0)) return withLabels(allFields(ctx, describe).map((field) => ({ path: field.name, field, label: field.label })));
  const asked = wanted === 'visible' ? query.columns : wanted.map((field) => ({ field, label: query.columns.find((c) => c.field === field)?.label }));
  const found: { path: string; field: FieldDef; label: string }[] = [];
  for (const { field: path, label } of asked) {
    const end = await resolve(records, ctx, describe, path);
    if (!end) continue;
    const relationship = wanted === 'visible' ? relationshipOf(end.field) : null;
    const target = relationship && end.field.referenceTo?.[0] ? await records.describe(end.field.referenceTo[0]) : null;
    // A list shows the name of a linked record, not its id.
    const name = target && end.field.name !== 'Id' ? target.fields.find((f) => f.name === target.nameField) : undefined;
    if (name && fieldForPerson(ctx, name)) found.push({ path: `${path.slice(0, path.length - end.field.name.length)}${relationship}.${name.name}`, field: name, label: label ?? end.label });
    else found.push({ path, field: end.field, label: label ?? end.label });
  }
  return withLabels(found);
}

/** Every field the person may see. The parts of an address are there one by one, so the whole is left out. */
function allFields(ctx: RunContext, describe: ObjectDescribe): FieldDef[] {
  return describe.fields.filter((f) => !['address', 'location'].includes(f.type) && fieldForPerson(ctx, f));
}

async function resolve(records: Reader, ctx: RunContext, describe: ObjectDescribe, path: string): Promise<{ readonly field: FieldDef; readonly label: string } | null> {
  const [first, ...rest] = path.split('.');
  if (rest.length === 0) {
    const field = describe.fields.find((f) => f.name.toLowerCase() === path.toLowerCase());
    if (!field) throw new DataError('BAD_PLAN', `${describe.label} has no field "${path}".`);
    return fieldForPerson(ctx, field) && { field, label: field.label };
  }
  const lookup = describe.fields.find((f) => relationshipOf(f)?.toLowerCase() === first!.toLowerCase());
  if (!lookup) throw new DataError('BAD_PLAN', `${describe.label} has no field "${path}".`);
  if (!fieldForPerson(ctx, lookup)) return null;
  for (const target of lookup.referenceTo ?? []) {
    const end = await resolve(records, ctx, await records.describe(target), rest.join('.')).catch(() => undefined);
    if (end !== undefined) return end && { field: end.field, label: `${lookup.label}: ${end.label}` };
  }
  throw new DataError('BAD_PLAN', `${describe.label} has no field "${path}".`);
}

/** Two columns with one label get the API name after it, so that the file can be imported again. */
function withLabels(fields: readonly { readonly path: string; readonly field: FieldDef; readonly label: string }[]): Column[] {
  const count = new Map<string, number>();
  for (const { label } of fields) count.set(label.toLowerCase(), (count.get(label.toLowerCase()) ?? 0) + 1);
  return fields.map(({ path, field, label }) => ({
    path, label: count.get(label.toLowerCase())! > 1 ? `${label} (${path})` : label, type: valueType(field), scale: field.scale, html: field.type === 'formula' && field.htmlFormatted === true,
  }));
}

/**
 * The records of a query. A sorted list first gets the ids of all its records in one go: asked page by page, a record
 * that changes meanwhile could come twice or not at all, and each page would sort everything again.
 */
async function* readRows(records: Reader, ctx: RunContext, spec: QuerySpec, columns: readonly Column[], chosen: ChosenIds): AsyncGenerator<ExportRow> {
  const fields = columns.map((c) => c.path);
  const pages = spec.sort?.length || spec.limit !== undefined || chosen.only || chosen.order ? idPages(records, ctx, spec, chosen) : null;
  if (!pages) {
    for await (const page of recordPages(records, ctx, { ...spec, fields })) yield* page.map(({ values }) => toRow(columns, values));
    return;
  }
  for await (const ids of pages) {
    const { records: found } = await records.query(ctx, { object: spec.object, fields, filters: [{ field: 'Id', operator: 'in', value: ids }], includeDeleted: spec.includeDeleted });
    const byId = new Map(found.map((r) => [r.id, r.values]));
    for (const id of ids) {
      const values = byId.get(id);
      if (values) yield toRow(columns, values);
    }
  }
}

interface ChosenIds {
  /** The rows ticked in a list. */
  readonly only?: readonly string[] | undefined;
  readonly order?: readonly string[] | undefined;
}

async function* idPages(records: Reader, ctx: RunContext, spec: QuerySpec, { only, order }: ChosenIds): AsyncGenerator<string[]> {
  const wanted = only && new Set(only);
  const found = (await records.query(ctx, { ...spec, fields: ['Id'], withTotal: false })).records.map((r) => r.id).filter((id) => !wanted || wanted.has(id));
  const matching = new Set(found);
  // Records the order does not name come last instead of getting lost.
  const ids = order ? [...new Set([...order.filter((id) => matching.has(id)), ...found])] : found;
  for (let at = 0; at < ids.length; at += PAGE) yield ids.slice(at, at + PAGE);
}

/** Pages in the order of the ids, each starting after the last id of the one before: as fast at the end as at the start. */
export async function* recordPages(records: Pick<Records, 'query'>, ctx: RunContext, spec: Omit<QuerySpec, 'sort' | 'limit' | 'offset'>): AsyncGenerator<readonly { readonly id: string; readonly values: RecordValues }[]> {
  const own = spec.filters ?? [];
  let last: string | null = null;
  for (;;) {
    const filters: QuerySpec['filters'] = last === null ? own : [...own, { field: 'Id', operator: 'greaterThan', value: last }];
    const logic: string | null | undefined = last !== null && spec.logic?.trim() && own.length > 0 ? `(${spec.logic}) AND ${own.length + 1}` : spec.logic;
    const { records: page } = await records.query(ctx, { ...spec, filters, logic, sort: [{ field: 'Id', direction: 'asc' }], limit: PAGE });
    if (page.length > 0) yield page;
    if (page.length < PAGE) return;
    last = page.at(-1)!.id;
  }
}

function toRow(columns: readonly Column[], values: RecordValues): ExportRow {
  return { cells: columns.map(({ path, html }): FieldValue => { const value = values[path] ?? null; return html && typeof value === 'string' ? htmlText(value) : value; }) };
}

const ENTITIES: Readonly<Record<string, string>> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&amp;': '&' };

/** The words of a formula's link or line breaks. */
export function htmlText(html: string): string {
  return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (entity) => ENTITIES[entity]!).trim();
}
