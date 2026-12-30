import { SaveError, type FieldError, type RecordChange, type RecordValues, type RefusedRecords, type RunContext, type SaveHook, type SaveOptions } from '../../contracts.js';
import type { DatabaseTx } from '../../db/database.js';
import type { Model, ObjectModel } from '../model.js';
import { changedFields, checkConverted, checkDependencies, checkPlaces, checkReferences, checkRequired, checkRules, checkUnique, readHookChanges } from './checks.js';
import { LimitError } from './limit.js';
import { checkLookupFilters } from './lookup-filter.js';
import { loadForUpdate, newRecordId, newRow, readInput, stampOf, withDefaults } from './prepare.js';
import { applyStandardBehaviour } from './standard.js';
import { RefusedRows, type Batch, type Row, type SaveDeps, type SaveInput, type SaveResult } from './types.js';
import { finishValues, insertRows, updateRows, writeHistory } from './write.js';

export type TxContext = RunContext & { readonly db: DatabaseTx };

/** A chain of automations that set each other off is stopped after this many saves inside saves. */
const MAX_DEPTH = 16;
const depths = new WeakMap<object, number>();

export interface BatchInput {
  readonly index: number;
  /** The id a new record will get, the same when the batch is tried again. */
  readonly newId: string;
  readonly input: SaveInput;
}

export function numbered(object: ObjectModel, inputs: readonly SaveInput[]): BatchInput[] {
  return inputs.map((input, index) => ({ index, input, newId: newRecordId(object) }));
}

/**
 * Saves records of one object, in this order: old record, before-save hooks (automations, then the
 * locked rules), checks, write, history, after-save hooks. Records that fail a check are left out; the rest are saved. A
 * record that must be saved and fails because of an automation is tried once more without the automations.
 * Throws `RefusedRows` when an after-save hook refuses a record, because then everything must be undone first.
 */
export async function saveBatch(ctx: TxContext, model: Model, object: ObjectModel, inputs: readonly BatchInput[], options: SaveOptions, deps: SaveDeps): Promise<Map<number, SaveResult>> {
  const depth = (depths.get(ctx.db.root) ?? 0) + 1;
  if (depth > MAX_DEPTH) throw new LimitError(`Automations on ${object.def.label} keep setting each other off (more than ${MAX_DEPTH} saves inside one another).`);
  depths.set(ctx.db.root, depth);
  try {
    return await runBatch(ctx, model, object, inputs, options, deps);
  } finally {
    depths.set(ctx.db.root, depth - 1);
  }
}

async function runBatch(ctx: TxContext, model: Model, object: ObjectModel, inputs: readonly BatchInput[], options: SaveOptions, deps: SaveDeps): Promise<Map<number, SaveResult>> {
  const all = await prepare(ctx, model, object, inputs, options, deps);
  const good = (): Row[] => all.filter((r) => r.errors.length === 0);

  checkConverted(ctx, { object, rows: good() }, options);
  // Before the hooks: what an automation does to the controlling field is not the person's choice.
  checkDependencies(ctx, { object, rows: good() }, deps.hooks);
  const asked = new Map(good().map((r) => [r, { ...r.change.record.values }]));
  const hooks = hooksOf(ctx, deps.hooks);
  const byAutomations = await makeReady(ctx, model, object, good(), deps, hooks);
  await withoutAutomations(ctx, model, object, all.filter((r) => r.errors.length > 0 && byAutomations.has(r)), asked, deps);

  const saved: Batch = { object, rows: good() };
  for (const { change } of saved.rows) if (mustSave(change, deps.hooks)) (change as { mustSave?: boolean }).mustSave = true;
  const changed = new Map<number, readonly string[]>();
  await insertRows(ctx, { object, rows: saved.rows.filter((r) => r.isNew) }, deps);
  await updateRows(ctx, { object, rows: saved.rows.filter((r) => !r.isNew) }, deps);
  for (const row of saved.rows) {
    finishValues(object, row);
    changed.set(row.index, changedFields(object, row).filter((f) => !f.system).map((f) => f.name));
  }
  await writeHistory(ctx, saved);
  await runAfter(ctx, saved.rows, hooks);

  return new Map(all.map((row): [number, SaveResult] => [row.index, row.errors.length > 0
    ? { ok: false, id: row.isNew ? null : row.id, errors: row.errors }
    : { ok: true, id: row.id, created: row.isNew, changed: changed.get(row.index)!, values: row.change.record.values }]));
}

/** The before-save hooks and every check; what is wrong is in the errors of the row. Gives the rows that a hook which may fail refused or changed. */
async function makeReady(ctx: TxContext, model: Model, object: ObjectModel, rows: readonly Row[], deps: SaveDeps, hooks: readonly SaveHook[]): Promise<ReadonlySet<Row>> {
  const byAutomations = await runBefore(ctx, object, rows, hooks);
  const batch: Batch = { object, rows: rows.filter((r) => r.errors.length === 0) };
  for (const row of batch.rows) {
    applyStandardBehaviour(ctx, object, row);
    finishValues(object, row);
  }
  checkRequired(batch);
  checkPlaces(batch);
  await checkReferences(ctx, model, batch);
  await checkLookupFilters(ctx, model, batch, deps);
  await checkUnique(ctx, batch);
  await checkRules(ctx, model, batch, deps);
  return byAutomations;
}

/** The hooks that run: an import may leave out the automations that people make. */
export const hooksOf = (ctx: Pick<RunContext, 'withoutAutomations'>, hooks: readonly SaveHook[]): readonly SaveHook[] => (ctx.withoutAutomations ? hooks.filter((h) => !h.mayFail) : hooks);

const mustSave = (change: RecordChange, hooks: readonly SaveHook[]): boolean => hooks.some((h) => h.mustSave?.(change));

/**
 * Refused rows that an automation had a hand in, once more as the caller gave them. Only the other hooks can tell whether a
 * change must be saved, and they may not have seen the row before. One that need not be keeps its first errors.
 */
async function withoutAutomations(ctx: TxContext, model: Model, object: ObjectModel, rows: readonly Row[], asked: ReadonlyMap<Row, RecordValues>, deps: SaveDeps): Promise<void> {
  if (rows.length === 0 || !deps.hooks.some((h) => h.mustSave)) return;
  const first = new Map(rows.map((row) => [row, row.errors.splice(0)]));
  for (const row of rows) row.change.record.values = { ...asked.get(row)! };
  await makeReady(ctx, model, object, rows, deps, deps.hooks.filter((h) => !h.mayFail));
  for (const row of rows) {
    if (!mustSave(row.change, deps.hooks)) row.errors.splice(0, row.errors.length, ...first.get(row)!);
    else if (row.errors.length === 0) for (const hook of deps.hooks) hook.overruled?.(ctx, row.change, first.get(row)!);
  }
}

async function prepare(ctx: TxContext, model: Model, object: ObjectModel, inputs: readonly BatchInput[], options: SaveOptions, deps: SaveDeps): Promise<Row[]> {
  const old = await loadForUpdate(ctx, object, inputs.flatMap(({ input }) => input.id ?? []), deps);
  const seen = new Set<string>();
  return inputs.map(({ index, input, newId }) => {
    const isNew = !input.id;
    const { given, errors } = readInput(ctx, object, input.values, isNew, options);
    const id = input.id ?? (given['Id'] as string | undefined) ?? newId;
    const before = isNew ? null : old.get(input.id!);
    if (!isNew && !before) errors.push({ field: null, code: 'ENTITY_IS_DELETED', message: 'This record was deleted.' });
    if (seen.has(id)) errors.push({ field: null, code: 'DUPLICATE_VALUE', message: `The same record is in the list twice: ${id}` });
    seen.add(id);
    if (isNew) return newRow(object, index, id, input, given, errors, null, withDefaults(ctx, model, object, id, given, deps), {});
    const now = stampOf(ctx, before?.values);
    const stamps: RecordValues = { LastModifiedDate: given['LastModifiedDate'] ?? now, LastModifiedById: given['LastModifiedById'] ?? ctx.user.id, SystemModstamp: now };
    return newRow(object, index, id, input, given, errors, before?.values ?? {}, { ...before?.values, ...given, ...stamps }, { ...before?.secrets });
  });
}

function errorsOf(error: unknown): readonly FieldError[] | null {
  return error instanceof SaveError ? error.errors : null;
}

async function runBefore(ctx: TxContext, object: ObjectModel, rows: readonly Row[], hooks: readonly SaveHook[]): Promise<ReadonlySet<Row>> {
  const byAutomations = new Set<Row>();
  for (const hook of hooks) {
    const open = rows.filter((r) => r.errors.length === 0);
    if (open.length === 0 || !(hook.beforeSaveMany ?? hook.beforeSave)) continue;
    const before = new Map(open.map((r) => [r.id, { ...r.change.record.values }]));
    if (hook.beforeSaveMany) {
      const refused = await hook.beforeSaveMany(ctx, open.map((r) => r.change));
      for (const row of open) row.errors.push(...(refused?.get(row.id)?.errors ?? []));
    } else {
      for (const row of open) {
        try {
          await hook.beforeSave!(ctx, row.change);
        } catch (error) {
          const errors = errorsOf(error);
          if (!errors) throw error;
          row.errors.push(...errors);
        }
      }
    }
    readHookChanges(ctx, { object, rows: open }, before);
    if (!hook.mayFail) continue;
    const differs = (row: Row): boolean => Object.entries(row.change.record.values).some(([name, value]) => before.get(row.id)![name] !== value);
    for (const row of open) if (row.errors.length > 0 || differs(row)) byAutomations.add(row);
  }
  return byAutomations;
}

async function runAfter(ctx: TxContext, rows: readonly Row[], hooks: readonly SaveHook[]): Promise<void> {
  if (rows.length === 0) return;
  await eachAfter(rows.map((r) => r.change), hooks, (h) => h.afterSaveMany && ((c) => h.afterSaveMany!(ctx, c)), (h) => h.afterSave && ((c) => h.afterSave!(ctx, c)));
}

/** Runs one kind of after-hook; a refusal is thrown with the records it is about. */
export async function eachAfter(
  changes: readonly RecordChange[], hooks: readonly SaveHook[],
  many: (hook: SaveHook) => ((changes: readonly RecordChange[]) => Promise<RefusedRecords | void>) | undefined,
  one: (hook: SaveHook) => ((change: RecordChange) => Promise<void>) | undefined,
): Promise<void> {
  for (const hook of hooks) {
    const [all, single] = [many(hook), one(hook)];
    if (all) {
      const refused = await all(changes);
      if (refused && refused.size > 0) throw new RefusedRows(new Map([...refused].map(([id, e]) => [id, e.errors])));
    } else if (single) {
      for (const change of changes) {
        try {
          await single(change);
        } catch (error) {
          const errors = errorsOf(error);
          if (!errors) throw error;
          throw new RefusedRows(new Map([[change.record.id, errors]]));
        }
      }
    }
  }
}
