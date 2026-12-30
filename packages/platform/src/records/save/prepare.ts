import { randomBytes } from 'node:crypto';
import type { FieldError, RecordValues, RunContext, SaveOptions } from '../../contracts.js';
import { quoted } from '../../db/names.js';
import { isHiddenFrom, mayWrite } from '../access.js';
import { evaluateDefault } from '../formula.js';
import { valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { fromDatabase } from '../query/run.js';
import { fillCompounds } from '../values.js';
import { coerce, formatTypedPhone } from './coerce.js';
import type { Row, SaveDeps, SaveInput } from './types.js';

const AUDIT_FIELDS = new Set(['CreatedDate', 'CreatedById', 'LastModifiedDate', 'LastModifiedById']);
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** The object's 3-character prefix and 15 random characters. */
export function newRecordId(object: ObjectModel): string {
  let id = object.def.keyPrefix;
  while (id.length < 18) {
    // Bytes past the last whole set of 62 are dropped, so that every letter is as likely as the next.
    for (const byte of randomBytes(24)) if (byte < 248 && id.length < 18) id += LETTERS[byte % 62];
  }
  return id;
}

export function storedFields(object: ObjectModel): FieldModel[] {
  return object.fields.filter((f) => f.column !== null);
}

/** Reads the caller's values: their names, whether they may be set, and their form. */
export function readInput(ctx: RunContext, object: ObjectModel, input: RecordValues, isNew: boolean, options: SaveOptions): { given: RecordValues; errors: FieldError[] } {
  const given: RecordValues = {};
  const errors: FieldError[] = [];
  const closed: string[] = [];
  for (const [name, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    const field = object.byName.get(name.toLowerCase());
    if (!field) {
      errors.push(noField(name, object));
      continue;
    }
    if (field.name === 'Id' && !(isNew && options.allowAuditFields)) continue;
    const special = (options.allowAuditFields === true && (AUDIT_FIELDS.has(field.name) || field.name === 'Id'))
      || (options.allowSystemFields === true && field.column !== null && !field.system);
    const open = (isNew ? field.createable : field.updateable) && mayWrite(ctx, field);
    if (!open && !special) {
      // A field that is hidden from this person is answered like one that isn't there.
      if (isHiddenFrom(ctx.user, field) && !mayWrite(ctx, field)) errors.push(noField(name, object));
      else closed.push(field.name);
      continue;
    }
    const typed = ctx.source === 'page' && field.type === 'phone' && typeof raw === 'string' ? formatTypedPhone(raw.trim()) : raw;
    const result = coerce(field, typed, ctx.user.timeZone, { exact: ctx.source === 'page' });
    if (result.error) errors.push(result.error);
    else given[field.name] = result.value;
  }
  if (closed.length > 0) errors.push(closedFields(closed));
  return { given, errors };
}

const noField = (name: string, object: ObjectModel): FieldError => ({ field: null, code: 'INVALID_FIELD', message: `There is no field "${name}" on ${object.def.name}.` });

export function closedFields(names: readonly string[]): FieldError {
  return {
    field: null, code: 'INVALID_FIELD_FOR_INSERT_UPDATE',
    message: `${names.length === 1 ? 'This field' : 'These fields'} can't be filled in: ${names.join(', ')}.`,
  };
}

/**
 * The records as they are now, held until the transaction ends so that two saves of one record take turns. A record that is
 * to be deleted (`going`) also waits for whoever is just pointing a lookup at it, and they for it; an ordinary save holds up neither.
 */
export async function loadForUpdate(ctx: RunContext, object: ObjectModel, ids: readonly string[], deps: SaveDeps, options: { /** Also those in the recycle bin. */ readonly deleted?: boolean; readonly going?: boolean } = {}): Promise<Map<string, { values: RecordValues; secrets: Record<string, string | null> }>> {
  const found = new Map<string, { values: RecordValues; secrets: Record<string, string | null> }>();
  if (ids.length === 0) return found;
  const fields = storedFields(object);
  const reach = ctx.reach?.(object.def.name, 't');
  const { rows } = await ctx.db.query<Record<string, unknown>>(
    `SELECT ${fields.map((f, i) => `t.${quoted(f.column!)} AS c${i}`).join(', ')} FROM ${quoted(object.table)} t
     WHERE t.id = ANY($1::text[])${options.deleted ? '' : ' AND NOT t.isdeleted'}${reach ? ` AND (${reach})` : ''} ORDER BY t.id ${options.going ? 'FOR UPDATE' : 'FOR NO KEY UPDATE'} OF t`, [ids]);
  for (const row of rows) found.set(String(row['c0']), { ...readRow(ctx, object, fields, row, deps) });
  return found;
}

function readRow(ctx: RunContext, object: ObjectModel, fields: readonly FieldModel[], row: Record<string, unknown>, deps: SaveDeps): { values: RecordValues; secrets: Record<string, string | null> } {
  const values: RecordValues = {};
  const secrets: Record<string, string | null> = {};
  fields.forEach((field, i) => {
    if (valueType(field) === 'encryptedstring') secrets[field.name] = row[`c${i}`] as string | null;
    values[field.name] = fromDatabase(ctx, field, row[`c${i}`], deps);
  });
  fillCompounds(object, values);
  return { values, secrets };
}

/**
 * The time of a change: now, but always later than a change that is stored with a later time already. Work that began earlier
 * (a job, a long import) may save after somebody else did, and its change must be seen as the newer one.
 */
export function stampOf(ctx: RunContext, before: RecordValues | undefined): string {
  const times = [before?.['LastModifiedDate'], before?.['SystemModstamp']].map((t) => (typeof t === 'string' ? Date.parse(t) : 0));
  const last = Math.max(...times.filter((t) => !Number.isNaN(t)), 0);
  return (last > ctx.now.getTime() ? new Date(last + 1) : ctx.now).toISOString();
}

/** A new record's values: every field blank, then the defaults, then what the caller gave. */
export function withDefaults(ctx: RunContext, model: Model, object: ObjectModel, id: string, given: RecordValues, deps: SaveDeps): RecordValues {
  const values: RecordValues = {};
  for (const field of storedFields(object)) {
    if (field.name in given) values[field.name] = given[field.name]!;
    else values[field.name] = defaultOf(ctx, model, object, field, deps);
  }
  const now = ctx.now.toISOString();
  Object.assign(values, { Id: given['Id'] ?? id, IsDeleted: false, SystemModstamp: now });
  for (const [name, value] of [['CreatedDate', now], ['CreatedById', ctx.user.id], ['LastModifiedDate', now], ['LastModifiedById', ctx.user.id], ['OwnerId', ctx.user.id]] as const) {
    if (object.byName.has(name.toLowerCase())) values[name] = given[name] ?? value;
  }
  fillCompounds(object, values);
  return values;
}

function defaultOf(ctx: RunContext, model: Model, object: ObjectModel, field: FieldModel, deps: SaveDeps): RecordValues[string] {
  let value: RecordValues[string] = null;
  // A dependent picklist gets no default: what it offers follows from another field.
  if (field.dependentValues) return null;
  if (field.picklist) value = field.picklist.find((p) => p.default && p.active !== false)?.value ?? null;
  if (field.defaultValue !== undefined && typeof field.defaultValue !== 'object') value = field.defaultValue;
  else if (value === null && field.defaultValueFormula) value = evaluateDefault(ctx, model, object, field, deps);
  const result = coerce(field, value, ctx.user.timeZone);
  return result.error ? null : result.value;
}

export function newRow(object: ObjectModel, index: number, id: string, input: SaveInput, given: RecordValues, errors: FieldError[], old: Row['old'], values: RecordValues, secrets: Row['secrets']): Row {
  const isNew = !input.id;
  return {
    index, id, isNew, given, old, secrets, oldSecrets: { ...secrets }, errors,
    change: {
      object: object.def.name, isNew, old: old && { id, object: object.def.name, values: Object.freeze({ ...old }) as RecordValues },
      record: { id, object: object.def.name, values }, given: Object.freeze({ ...given }),
    },
  };
}
