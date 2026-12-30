import type { FieldValue, LookupFilter, QuerySpec, RecordValues, RunContext } from '../../contracts.js';
import { LOOKUP_FILTER_MESSAGE, sourcePath } from '../../field-rules.js';
import { ofTheSystem } from '../access.js';
import { targetsOf, UnknownNameError, type Model, type ObjectModel } from '../model.js';
import { pathValues } from '../path-values.js';
import { FilterError } from '../query/conditions.js';
import { LogicError } from '../query/logic.js';
import { runQuery, type QueryDeps } from '../query/run.js';
import { fieldError } from './coerce.js';
import { rulePaths } from './lookups.js';
import { storedFields } from './prepare.js';
import type { Batch, Row, SaveDeps } from './types.js';

type Resolved = NonNullable<QuerySpec['lookupFilter']>;

const USER = '$User.';

function ofUser(ctx: RunContext, name: string): FieldValue {
  if (name === 'Id') return ctx.user.id;
  const key = Object.keys(ctx.user.values).find((k) => k.toLowerCase() === name.toLowerCase());
  return (key && ctx.user.values[key]) ?? null;
}

/** A lookup filter with the values it compares with, one for each record of the object that has the lookup. */
export async function resolveFilter(ctx: RunContext, model: Model, object: ObjectModel, filter: LookupFilter, records: readonly RecordValues[], deps: QueryDeps): Promise<Resolved[]> {
  const paths = [...new Set(filter.items.flatMap((i) => sourcePath(i.valueField) ?? []))];
  const sources = paths.length > 0 ? await pathValues(ctx, model, object, records, paths, deps) : records.map(() => ({}) as RecordValues);
  return sources.map((source) => ({
    logic: filter.logic,
    filters: filter.items.map(({ field, operator, value, valueField }) => {
      if (!valueField) return { field, operator, value };
      const path = sourcePath(valueField);
      const own = path !== null ? source[path] ?? null : valueField.startsWith(USER) ? ofUser(ctx, valueField.slice(USER.length)) : null;
      return { field, operator, value: own, literal: true };
    }),
  }));
}

/**
 * Required lookup filters: a filled lookup must point at a record that fits, also when nobody changed the lookup in this
 * save. An automation is held to one only when it changed the lookup or what
 * the filter compares with on this record: a record that stopped fitting must not stop the work that automations do on it.
 * The program's own jobs and the loading of designs are not held to them, and a change that must be saved is never
 * stopped by one.
 */
export async function checkLookupFilters(ctx: RunContext, model: Model, { object, rows }: Batch, deps: SaveDeps): Promise<void> {
  if (ctx.source === 'migration' || ctx.source === 'job') return;
  for (const field of storedFields(object)) {
    const [target] = targetsOf(model, field);
    if (!field.lookupFilter || field.lookupFilter.optional || !target) continue;
    const deciding = ctx.source === 'automation' ? [field.name, ...comparedFields(model, object, field.lookupFilter)] : null;
    const filled = rows.filter((r) => typeof r.change.record.values[field.name] === 'string' && r.errors.length === 0
      && (!deciding || !r.old || deciding.some((name) => (r.old![name] ?? null) !== (r.change.record.values[name] ?? null)))
      && !deps.hooks.some((h) => h.mustSave?.(r.change)));
    if (filled.length === 0) continue;
    const refuse = (row: Row, message: string): void => { row.errors.push(fieldError(field, 'FIELD_FILTER_VALIDATION_EXCEPTION', message)); };
    try {
      for (const { lookupFilter, uses } of await groupsOf(ctx, model, object, field.lookupFilter, filled, deps)) {
        const ids = [...new Set(uses.map((r) => r.change.record.values[field.name] as string))];
        const { records } = await runQuery(model, ofTheSystem(ctx), { object: target.def.name, fields: ['Id'], filters: [{ field: 'Id', operator: 'in', value: ids }], lookupFilter }, deps);
        const fits = new Set(records.map((r) => r.id));
        for (const row of uses) if (!fits.has(row.change.record.values[field.name] as string)) refuse(row, field.lookupFilter.errorMessage ?? LOOKUP_FILTER_MESSAGE);
      }
    } catch (error) {
      if (!(error instanceof FilterError || error instanceof LogicError || error instanceof UnknownNameError)) throw error;
      for (const row of filled) refuse(row, `The lookup filter of "${field.label}" has an error, so nothing was saved.`);
    }
  }
}

/** The stored fields of the record itself that a filter's `$Source` side comes from, through formulas and lookups too. */
function comparedFields(model: Model, object: ObjectModel, filter: LookupFilter): string[] {
  return rulePaths(model, object, filter.items.flatMap((i) => sourcePath(i.valueField) ?? [])).flatMap((path) => {
    const dot = path.indexOf('.');
    return (dot > 0 ? object.byRelationship.get(path.slice(0, dot).toLowerCase()) : object.byName.get(path.toLowerCase()))?.name ?? [];
  });
}

/** The rows by what the filter asks of them, so that a batch needs one query for each question and not for each row. */
async function groupsOf(ctx: RunContext, model: Model, object: ObjectModel, filter: LookupFilter, rows: readonly Row[], deps: SaveDeps): Promise<{ readonly lookupFilter: Resolved; readonly uses: Row[] }[]> {
  const resolved = await resolveFilter(ctx, model, object, filter, rows.map((r) => r.change.record.values), deps);
  const groups = new Map<string, { readonly lookupFilter: Resolved; readonly uses: Row[] }>();
  resolved.forEach((lookupFilter, i) => {
    const key = JSON.stringify(lookupFilter);
    const group = groups.get(key) ?? { lookupFilter, uses: [] };
    group.uses.push(rows[i]!);
    groups.set(key, group);
  });
  return [...groups.values()];
}
