import type { RunContext } from '../../contracts.js';
import { quoted, wordOrder } from '../../db/names.js';
import { mayRead } from '../access.js';
import { targetsOf, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { fieldSql, type Params } from './select.js';

/** One lower-case text per record that holds every searchable field; kept by each save. */
export const SEARCH_COLUMN = '_search';

const SEARCHED = new Set(['string', 'textarea', 'longtextarea', 'email', 'phone', 'url', 'autonumber']);
/** Long texts are searched at their start only, or the index would outgrow the data. */
const LONG_TEXT = 1000;

const isText = (field: FieldModel): boolean => field.column !== null && SEARCHED.has(valueType(field));

export function searchedFields(object: ObjectModel): FieldModel[] {
  return object.fields.filter(isText);
}

/** The text to keep, from the SQL of each field's value. A phone is also kept as digits, so any way of typing it is found. */
export function searchTextSql(object: ObjectModel, valueOf: (field: FieldModel) => string, fields = searchedFields(object)): string {
  const parts = fields.flatMap((f) => {
    const value = valueOf(f);
    if (f.type === 'phone') return [value, `regexp_replace(${value}, '\\D', '', 'g')`];
    return [f.type === 'longtextarea' ? `left(${value}, ${LONG_TEXT})` : value];
  });
  return parts.length === 0 ? 'NULL' : wordOrder(`concat_ws(' ', ${parts.join(', ')})`);
}

/** How a search in a list reaches one of its columns: through the record's own text, or by the words the column shows. */
export type ColumnSearch =
  | { readonly by: 'text'; readonly field: FieldModel }
  | { readonly by: 'picklist'; readonly field: FieldModel }
  | { readonly by: 'name'; readonly field: FieldModel; readonly targets: readonly ObjectModel[] };

/** Null for a column that a list can't be searched by: numbers, dates, tick boxes, formulas, and what is read through a lookup but its name. */
export function columnSearch(model: Model, object: ObjectModel, path: string): ColumnSearch | null {
  const [step = '', ...rest] = path.toLowerCase().split('.');
  const field = object.byName.get(step) ?? object.byRelationship.get(step);
  if (rest.length > 0 || field?.type === 'reference') {
    const lookup = object.byRelationship.get(step) ?? field;
    if (!lookup || rest.length > 1) return null;
    const targets = targetsOf(model, lookup).filter((t) => rest.length === 0 || t.def.nameField.toLowerCase() === rest[0]);
    return targets.length > 0 ? { by: 'name', field: lookup, targets } : null;
  }
  if (!field) return null;
  if (isText(field)) return { by: 'text', field };
  if (field.column !== null && (field.type === 'picklist' || field.type === 'multipicklist')) return { by: 'picklist', field };
  const parts = (field.parts ?? []).map((part) => object.byName.get(part.toLowerCase()));
  return parts.some((part) => part && isText(part)) ? { by: 'text', field } : null;
}

export interface SearchInput {
  readonly model: Model;
  readonly object: ObjectModel;
  readonly alias: string;
  readonly text: string;
  readonly params: Params;
  readonly ctx: RunContext;
  /** Which of the text fields count. */
  readonly counts: (field: FieldModel) => boolean;
  /** Columns of a list, whose picklist values and names of other records are searched too. */
  readonly columns?: readonly string[];
}

/** A pasted paragraph would make a statement with hundreds of parts. */
const MOST_WORDS = 12;

/**
 * Every word must be somewhere in the record. When some of the searched fields don't count, because the person may not
 * read them or the search layout leaves them out, the words must also be in the others: the kept text finds the
 * candidates by its index, and a match on a field that doesn't count drops out.
 */
export function searchCondition({ model, object, alias, text, params, ctx, counts, columns = [] }: SearchInput): string {
  const all = searchedFields(object);
  const readable = all.filter(counts);
  const inText = (from: string, pattern: string): string => [
    `${from}.${quoted(SEARCH_COLUMN)}`,
    ...(readable.length < all.length ? [`(${searchTextSql(object, (f) => `${from}.${quoted(f.column!)}`, readable)})::text`] : []),
  ].map((sql) => `${sql} LIKE ${pattern}`).join(' AND ');
  const like = (word: string): string => `${params.add(`%${word.replace(/[\\%_]/g, '\\$&')}%`)}::text`;

  const digits = text.replace(/\D/g, '');
  if (digits.length >= 7 && /^[\d\s().+-]+$/.test(text)) {
    // A phone is kept as digits too, a tax number only as `12-3456789`, and any other number as it is written.
    const forms = [digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits, ...(digits.length === 9 ? [`${digits.slice(0, 2)}-${digits.slice(2)}`] : []), text.trim()];
    return `(${[...new Set(forms)].map((form) => `(${inText(alias, like(form))})`).join(' OR ')})`;
  }

  const others = columns.flatMap((path) => columnSearch(model, object, path) ?? []).filter((c) => c.by !== 'text' && mayRead(ctx, c.field));
  return text.toLowerCase().split(/\s+/).filter((w) => w !== '').slice(0, MOST_WORDS).map((word) => {
    const pattern = like(word);
    const more = others.flatMap((c) => (c.by === 'picklist' ? picklistMatch(c.field, word, params) : c.by === 'name' ? nameMatches(c.field, c.targets, pattern, ctx) : []));
    if (more.length === 0) return inText(alias, pattern);
    // Each way in a statement of its own, so that each one uses its own index: an OR would read every record.
    const ways = [inText('s', pattern), ...more].map((way) => `SELECT s.id FROM ${quoted(object.table)} s WHERE ${way}`);
    return `${alias}.id IN (${ways.join(' UNION ALL ')})`;
  }).join(' AND ');
}

/** The stored values whose label has the word in it, as the list shows labels. */
function picklistMatch(field: FieldModel, word: string, params: Params): string[] {
  const values = (field.picklist ?? []).filter((p) => p.label.toLowerCase().includes(word)).map((p) => p.value);
  if (values.length === 0) return [];
  const column = `s.${quoted(field.column!)}`;
  const given = `${params.add(values)}::text[]`;
  return [field.type === 'multipicklist' ? `string_to_array(${column}, ';') && ${given}` : `${column} = ANY(${given})`];
}

function nameMatches(field: FieldModel, targets: readonly ObjectModel[], pattern: string, ctx: RunContext): string[] {
  return targets.flatMap((target) => {
    const name = target.byName.get(target.def.nameField.toLowerCase());
    if (!name || !mayRead(ctx, name)) return [];
    // The row rules use short aliases of their own inside.
    const other = 'named_record';
    const rule = ctx.rows?.(target.def.name, other);
    const conditions = [`NOT ${other}.isdeleted`, `${other}.${quoted(SEARCH_COLUMN)} LIKE ${pattern}`, `${wordOrder(fieldSql(other, target, name))} LIKE ${pattern}`, ...(rule ? [`(${rule})`] : [])];
    return [`s.${quoted(field.column!)} IN (SELECT ${other}.id FROM ${quoted(target.table)} ${other} WHERE ${conditions.join(' AND ')})`];
  });
}
