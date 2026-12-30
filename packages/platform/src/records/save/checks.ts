import type { FieldValue, RunContext, SaveHook, SaveOptions } from '../../contracts.js';
import { quoted, wordOrder } from '../../db/names.js';
import { controllingOf, isOffered, keepOffered, offeredValues } from '../../field-rules.js';
import { evaluateRule } from '../formula.js';
import { isNumber, targetsOf, valueType, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { preloadPaths, rulePaths } from './lookups.js';
import { closedFields, storedFields } from './prepare.js';
import { coerce, fieldError } from './coerce.js';
import type { Batch, Row, SaveDeps } from './types.js';

export function changedFields(object: Batch['object'], row: Row): FieldModel[] {
  return storedFields(object).filter((f) => {
    if (f.name === 'SystemModstamp') return false;
    const now = row.change.record.values[f.name] ?? null;
    if (!row.old) return now !== null;
    // Two different secrets may have the same mask.
    return row.old[f.name] !== now || (row.oldSecrets[f.name] ?? null) !== (row.secrets[f.name] ?? null);
  });
}

/** What the before-save hooks wrote, in the field's own form. A hook may write text into a number field, as a flow may. */
export function readHookChanges(ctx: RunContext, { object, rows }: Batch, before: ReadonlyMap<string, Row['given']>): void {
  for (const row of rows) {
    const values = row.change.record.values;
    const was = before.get(row.id)!;
    for (const name of Object.keys(values)) {
      if (values[name] === was[name]) continue;
      const field = object.byName.get(name.toLowerCase());
      if (!field?.column || field.system) {
        row.errors.push(closedFields([name]));
        continue;
      }
      const result = coerce(field, values[name], ctx.user.timeZone);
      if (result.error) row.errors.push(result.error);
      else values[field.name] = result.value;
    }
  }
}

/**
 * A person can only choose what a dependent picklist offers. When only the controlling field was changed (in a list, or in
 * a window that doesn't show the dependent one), what no longer fits is taken off.
 * Neither an import nor an automation is held to the dependency.
 */
export function checkDependencies(ctx: RunContext, { object, rows }: Batch, hooks: readonly SaveHook[]): void {
  if (ctx.source !== 'page') return;
  const open = rows.filter((row) => !hooks.some((h) => h.mustSave?.(row.change)));
  for (const { field, controlling } of dependents(object)) {
    for (const row of open) {
      const { values } = row.change.record;
      const moved = (row.old?.[controlling.name] ?? null) !== (values[controlling.name] ?? null);
      const offered = offeredValues(field, object.fields, (name) => values[name])!;
      if (!(field.name in row.given)) {
        if (row.old && moved) values[field.name] = keepOffered(values[field.name], offered);
        continue;
      }
      const given = row.given[field.name]!;
      if ((row.old?.[field.name] === given && !moved) || isOffered(given, offered)) continue;
      row.errors.push(fieldError(field, 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST', `${field.label}: this value isn't available for the chosen ${controlling.label}.`));
    }
  }
}

/** The dependent picklists, each after the field that controls it. */
function dependents({ fields }: Batch['object']): { readonly field: FieldModel; readonly controlling: FieldModel }[] {
  const above = (field: FieldModel): FieldModel | null => controllingOf(field, fields) as FieldModel | null;
  const depth = (field: FieldModel): number => {
    let steps = 0;
    for (let at = above(field); at && steps < fields.length; at = above(at)) steps++;
    return steps;
  };
  return fields.flatMap((field) => {
    const controlling = above(field);
    return controlling ? [{ field, controlling, depth: depth(field) }] : [];
  }).sort((a, b) => a.depth - b.depth);
}

/** Required values. A checkbox is never blank, and an auto number is filled in later. */
export function checkRequired({ object, rows }: Batch): void {
  const required = storedFields(object).filter((f) => f.required && f.type !== 'boolean' && f.type !== 'autonumber' && !f.system);
  for (const row of rows) {
    for (const field of required) {
      // A dependent picklist that offers nothing for the chosen value may stay empty.
      if (offeredValues(field, object.fields, (name) => row.change.record.values[name])?.size === 0) continue;
      const blank = (row.change.record.values[field.name] ?? null) === null;
      // An old record that never had the value may be saved as long as nobody blanks it now, except from its own page.
      const broken = blank && (row.isNew || row.old![field.name] !== null || field.name in row.given);
      if (broken) row.errors.push(fieldError(field, 'REQUIRED_FIELD_MISSING', 'Complete this field.'));
    }
  }
}

/** A place needs both its numbers, or neither. */
export function checkPlaces({ object, rows }: Batch): void {
  for (const place of object.fields.filter((f) => f.type === 'location')) {
    const parts = place.parts ?? [];
    for (const row of rows) {
      const missing = parts.filter((p) => (row.change.record.values[p] ?? null) === null);
      if (missing.length === 0 || missing.length === parts.length || !(row.isNew || parts.some((p) => p in row.given))) continue;
      row.errors.push(fieldError(object.byName.get(missing[0]!.toLowerCase())!, 'FIELD_INTEGRITY_EXCEPTION', 'Enter both a latitude and a longitude.'));
    }
  }
}

/** Lookups must point at a record that is there, of an object the field allows. One that is out of reach is not there. */
export async function checkReferences(ctx: RunContext, model: Model, { object, rows }: Batch): Promise<void> {
  const wanted = new Map<ObjectModel, { row: Row; field: FieldModel }[]>();
  for (const field of storedFields(object).filter((f) => f.type === 'reference' && !f.system)) {
    const targets = targetsOf(model, field);
    if (targets.length === 0) continue;
    for (const row of rows) {
      const id = row.change.record.values[field.name];
      const unchanged = row.old ? row.old[field.name] === id : !(field.name in row.given) && field.name === 'OwnerId';
      if (typeof id !== 'string' || unchanged) continue;
      const target = targets.find((t) => id.startsWith(t.def.keyPrefix));
      if (!target) {
        row.errors.push(fieldError(field, 'FIELD_INTEGRITY_EXCEPTION', `${field.label}: a record of this kind can't be chosen here`));
        continue;
      }
      wanted.set(target, [...(wanted.get(target) ?? []), { row, field }]);
    }
  }
  // Held, so that nobody deletes it before this save is over. Whoever is deleting it just now is waited for.
  for (const [target, uses] of wanted) {
    const ids = [...new Set(uses.map(({ row, field }) => row.change.record.values[field.name] as string))];
    const reach = ctx.reach?.(target.def.name, 't');
    const { rows: found } = await ctx.db.query<{ id: string }>(`SELECT t.id FROM ${quoted(target.table)} t WHERE t.id = ANY($1::text[]) AND NOT t.isdeleted${reach ? ` AND (${reach})` : ''} ORDER BY t.id FOR KEY SHARE OF t`, [ids]);
    const there = new Set(found.map((r) => r.id));
    for (const { row, field } of uses) {
      if (!there.has(row.change.record.values[field.name] as string)) row.errors.push(fieldError(field, 'INVALID_CROSS_REFERENCE_KEY', `${field.label}: the chosen record is not there any more`));
    }
  }
}

/** The form in which two values of a unique field are the same: text ignores case unless the field says otherwise. */
export function uniqueKeySql(field: FieldModel, sql: string): string {
  return isNumber(field) || field.caseSensitive ? sql : wordOrder(sql);
}

function uniqueKey(field: FieldModel, value: FieldValue): string {
  return isNumber(field) || field.caseSensitive ? String(value) : String(value).toLowerCase();
}

export function duplicateMessage(field: FieldModel): string {
  return `${field.label}: another record already has this value, and it must be unique.`;
}

/** Finds duplicates before the write, for a message that names the field. The unique index decides in the end. */
export async function checkUnique(ctx: RunContext, { object, rows }: Batch): Promise<void> {
  for (const field of storedFields(object).filter((f) => f.unique && valueType(f) !== 'encryptedstring')) {
    const byKey = new Map<string, Row>();
    for (const row of rows) {
      const value = row.change.record.values[field.name] ?? null;
      if (value === null || row.errors.length > 0 || (row.old && row.old[field.name] === value)) continue;
      const key = uniqueKey(field, value);
      const other = byKey.get(key);
      if (other) row.errors.push(fieldError(field, 'DUPLICATE_VALUE', duplicateMessage(field)));
      else byKey.set(key, row);
    }
    if (byKey.size === 0) continue;
    const keySql = uniqueKeySql(field, `t.${quoted(field.column!)}`);
    const { rows: found } = await ctx.db.query<{ id: string; k: unknown }>(
      `SELECT t.id, ${keySql} AS k FROM ${quoted(object.table)} t WHERE ${keySql} = ANY($1::${isNumber(field) ? 'numeric' : 'text'}[]) AND NOT t.isdeleted`, [[...byKey.keys()]]);
    for (const { id, k } of found) {
      const row = byKey.get(uniqueKey(field, k as FieldValue));
      if (row && row.id !== id) row.errors.push(fieldError(field, 'DUPLICATE_VALUE', duplicateMessage(field)));
    }
  }
}

/** Validation rules: a condition that is true refuses the record. Every broken rule is reported. */
export async function checkRules(ctx: RunContext, model: Model, batch: Batch, deps: SaveDeps): Promise<void> {
  const { object } = batch;
  if (object.rules.length === 0) return;
  const rows = batch.rows.filter((r) => r.errors.length === 0);
  if (rows.length === 0) return;
  const read = await preloadPaths(ctx, model, object, rows.map((r) => r.change.record.values), rulePaths(model, object, object.rules.map((r) => r.formula)), deps);
  const readOld = await preloadPaths(ctx, model, object, rows.map((r) => r.old ?? {}), rulePaths(model, object, object.rules.map((r) => r.formula)), deps);
  rows.forEach((row, i) => {
    const mustSave = deps.hooks.some((h) => h.mustSave?.(row.change));
    for (const rule of mustSave ? object.rules.filter((r) => r.locked) : object.rules) {
      const broken = evaluateRule(ctx, model, object, rule, deps, { values: read[i]!, prior: row.old ? readOld[i]! : null, isNew: row.isNew });
      if (broken === null) row.errors.push({ field: null, code: 'FIELD_FILTER_VALIDATION_EXCEPTION', message: `The validation rule "${rule.name}" has an error, so nothing was saved.` });
      else if (broken) row.errors.push({ field: rule.errorField, code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: rule.message });
    }
  });
}

export function checkConverted(ctx: RunContext, { rows }: Batch, options: SaveOptions): void {
  if (ctx.source === 'migration' || options.allowSystemFields) return;
  for (const row of rows) {
    if (row.old?.['IsConverted'] === true) row.errors.push({ field: null, code: 'CANNOT_UPDATE_CONVERTED_LEAD', message: 'This lead was converted, so it can no longer be changed.' });
  }
}
