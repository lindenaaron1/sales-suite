import type { CrmRecord, FieldValue, FilterItem, QuerySpec, RecordValues } from '../contracts.js';
import { SaveError } from '../contracts.js';
import { inTransaction } from '../db/database.js';
import { LimitError } from '../records/save/limit.js';
import { faultText } from './advance-data.js';
import type { Op, OpResult, Waiting } from './ops.js';
import type { Touched } from './permission.js';
import { actionKey } from './program.js';
import type { Run } from './run.js';
import type { FlowRecord } from './types.js';
import { isBlank } from './values.js';

/** A result per waiting run, or the text of its fault. */
type Outcome = OpResult | string;
type Of<K extends Op['kind']> = Extract<Op, { kind: K }>;

/** Serves runs that wait at the same element with as few queries and saves as possible. */
export async function perform(run: Run, group: readonly Waiting[]): Promise<readonly Outcome[]> {
  const ops = group.map((w) => w.op);
  const { kind } = ops[0]!;
  if (kind !== 'rollback') run.budget.spend(kind === 'get' ? 'searches' : kind === 'action' ? 'actions' : 'saves');
  switch (kind) {
    case 'get': return gets(run, ops as Of<'get'>[]);
    case 'create': {
      const creates = ops as Of<'create'>[];
      if (!creates[0]!.match) return saves(run, creates, 'create', (some) => createAll(run, some));
      run.budget.spend('searches');
      return saves(run, creates, 'create', (some) => createOrUpdate(run, some));
    }
    case 'updateRecords': return saves(run, ops as Of<'updateRecords'>[], 'update', async (some) => {
      await updateAll(run, some[0]!.object, some.flatMap((o) => o.items));
      return some.map(() => ({ nothing: true }));
    });
    case 'updateWhere': return saves(run, ops as Of<'updateWhere'>[], 'update', async (some) => {
      const found = await findAll(run, some.map((o) => o.spec));
      await updateAll(run, some[0]!.spec.object, some.flatMap((o, i) => found[i]!.map((r) => ({ id: r.id, values: o.values }))));
      return some.map(() => ({ nothing: true }));
    });
    case 'deleteRecords': return saves(run, ops as Of<'deleteRecords'>[], 'delete', async (some) => {
      const ids = some.flatMap((o) => o.ids);
      run.budget.spend('records saved', ids.length);
      for (const { object, id } of ids) await remove(run, object, id);
      return some.map(() => ({ nothing: true }));
    });
    case 'deleteWhere': return saves(run, ops as Of<'deleteWhere'>[], 'delete', async (some) => {
      const found = await findAll(run, some.map((o) => o.spec));
      const ids = new Set(found.flat().map((r) => r.id));
      run.budget.spend('records saved', ids.size);
      for (const id of ids) await remove(run, some[0]!.spec.object, id);
      return some.map(() => ({ nothing: true }));
    });
    case 'action': return actions(run, ops as Of<'action'>[]);
    case 'rollback': {
      if (!run.rollBack) return ops.map(() => 'Roll Back Records can only be used in a screen automation or one started by an app.');
      await run.rollBack();
      run.effects?.clear();
      run.forget();
      return ops.map(() => ({ nothing: true }));
    }
    default: throw new Error(`Nothing serves ${kind}.`);
  }
}

async function remove(run: Run, object: string, id: string): Promise<void> {
  for (const gone of await run.deps.records.remove(run.system, object, id)) run.effects?.delete(gone.object, gone.id);
}

/** What a deletion would take, without those that go along. Null when it is refused anyway: then it takes its fault path. */
export async function wouldDelete(run: Run, { op }: Waiting): Promise<readonly Touched[] | null> {
  if (op.kind === 'deleteRecords') return op.ids;
  if (op.kind !== 'deleteWhere') return null;
  try {
    return (await inTransaction(run.ctx.db, (db) => run.deps.records.query({ ...run.system, db }, op.spec))).records.map(({ object, id }) => ({ object, id }));
  } catch (error) {
    if (handled(error) === null) throw error;
    return null;
  }
}

/** A name for errors that automations may handle. Anything else (a lost connection, a mistake in the code) goes up. */
function handled(error: unknown): string | null {
  if (error instanceof SaveError) return error.errors.map((e) => `${e.code}: ${e.message}${e.field ? `: ${e.field}` : ''}`).join('; ');
  const name = (error as Error | null)?.name;
  return name === 'FilterError' || name === 'LogicError' || name === 'UnknownNameError' || name === 'FormulaCompileError' ? (error as Error).message : null;
}

async function gets(run: Run, ops: readonly Of<'get'>[]): Promise<readonly Outcome[]> {
  try {
    if (ops[0]!.countOnly) {
      const counts = new Map<string, number>();
      const out: Outcome[] = [];
      for (const { spec } of ops) {
        const key = JSON.stringify(spec);
        if (!counts.has(key)) counts.set(key, await run.deps.records.count(run.system, { ...spec, fields: ['Id'], sort: [] }));
        out.push({ count: spec.limit === undefined ? counts.get(key)! : Math.min(counts.get(key)!, spec.limit) });
      }
      return out;
    }
    const found = await findAll(run, ops.map((o) => o.spec));
    return found.map((records) => ({ records: records.map((r): FlowRecord => ({ object: r.object, values: { ...r.values, Id: r.id } })) }));
  } catch (error) {
    const text = handled(error);
    if (text === null) throw error;
    return ops.length === 1 ? [faultText('get', text)] : (await Promise.all(ops.map((o) => gets(run, [o])))).map((r) => r[0]!);
  }
}

/** Many queries that differ in one "equals" value become one query. */
async function findAll(run: Run, specs: readonly QuerySpec[]): Promise<readonly (readonly CrmRecord[])[]> {
  const distinct = new Map<string, QuerySpec>();
  for (const spec of specs) distinct.set(JSON.stringify(spec), spec);
  const results = new Map<string, readonly CrmRecord[]>();
  const joined = distinct.size > 1 ? await findJoined(run, [...distinct.values()]) : null;
  let i = 0;
  for (const [key, spec] of distinct) {
    const records = joined ? joined[i++]! : (await run.deps.records.query(run.system, spec)).records;
    run.budget.spend('records found', records.length);
    results.set(key, records);
  }
  return specs.map((spec) => results.get(JSON.stringify(spec))!);
}

async function findJoined(run: Run, specs: readonly QuerySpec[]): Promise<readonly (readonly CrmRecord[])[] | null> {
  const first = specs[0]!;
  const filters = first.filters ?? [];
  if (first.logic || specs.some((s) => s.object !== first.object || s.limit !== first.limit || (s.limit ?? 1) !== 1 || s.logic || s.filters?.length !== filters.length)) return null;
  const varying = filters.flatMap((_, i) => (new Set(specs.map((s) => JSON.stringify(s.filters![i]!.value))).size > 1 ? [i] : []));
  const key = varying.find((i) => filters[i]!.operator === 'equals');
  const isNotMe = (i: number): boolean => filters[i]!.operator === 'notEqual' && filters[i]!.field.toLowerCase() === 'id';
  if (key === undefined || varying.some((i) => i !== key && !isNotMe(i))) return null;
  const { field } = filters[key]!;
  const word = (value: unknown): string => String(value).toLowerCase();
  const values = [...new Set(specs.map((s) => s.filters![key]!.value as FieldValue).filter((v) => v !== null))];
  if (values.some((v) => typeof v !== 'string') || values.some((v) => /^\d{4}-\d{2}-\d{2}/.test(String(v)))) return null;
  const { limit: _limit, ...rest } = first;
  const kept = filters.filter((_, i) => i !== key && !varying.includes(i));
  const { records } = values.length === 0 ? { records: [] } : await run.deps.records.query(run.system, {
    ...rest, fields: [...new Set([...first.fields, field])], filters: [...kept, { field, operator: 'in', value: values } satisfies FilterItem],
  });
  const byValue = new Map<string, CrmRecord[]>();
  for (const record of records) {
    const at = word(record.values[field]);
    const list = byValue.get(at);
    if (list) list.push(record);
    else byValue.set(at, [record]);
  }
  const blanks = specs.filter((s) => s.filters![key]!.value === null);
  const forBlank = new Map<QuerySpec, readonly CrmRecord[]>();
  for (const spec of blanks) forBlank.set(spec, (await run.deps.records.query(run.system, spec)).records);
  return specs.map((spec) => {
    const known = forBlank.get(spec);
    if (known) return known;
    const mine = (byValue.get(word(spec.filters![key]!.value)) ?? []).filter((r) => varying.every((i) => !isNotMe(i) || r.id !== spec.filters![i]!.value));
    return spec.limit === undefined ? mine : mine.slice(0, spec.limit);
  });
}

/** Together first; when that is refused, one by one, so that only the runs at fault take their fault path. */
async function saves<O extends Op>(run: Run, ops: readonly O[], doing: 'create' | 'update' | 'delete', work: (ops: readonly O[]) => Promise<readonly OpResult[]>): Promise<readonly Outcome[]> {
  const used = run.budget.mark();
  const undo = run.effects?.mark();
  try {
    return await inTransaction(run.ctx.db, async (db) => {
      const before = run.ctx;
      run.ctx = { ...before, db };
      try {
        return await work(ops);
      } finally {
        run.ctx = { ...run.ctx, db: before.db };
      }
    });
  } catch (error) {
    undo?.();
    const text = handled(error);
    if (text === null) throw error;
    if (ops.length === 1) return [faultText(doing, text)];
    const out: Outcome[] = [];
    for (const op of ops) {
      run.budget.retry(used);
      out.push((await saves(run, [op], doing, work))[0]!);
    }
    return out;
  } finally {
    run.forget();
  }
}

async function createAll(run: Run, ops: readonly Of<'create'>[]): Promise<readonly OpResult[]> {
  const { records } = run.deps;
  const rows = ops.flatMap((o) => o.values);
  if (rows.length === 0) return ops.map(() => ({ ids: [] }));
  run.budget.spend('records saved', rows.length);
  const { object } = ops[0]!;
  const ids: string[] = [];
  if (records.saveMany && rows.length > 1) {
    const saved = await records.saveMany(run.system, object, rows.map((values) => ({ values })), { allOrNone: true });
    ids.push(...saved.map((r) => r.id!));
  } else for (const values of rows) ids.push((await records.create(run.system, object, values)).id);
  for (const id of ids) {
    run.changed.set(id, object);
    run.effects?.make(object, id);
  }
  let at = 0;
  return ops.map((o) => ({ ids: ids.slice(at, (at += o.values.length)) }));
}

/** Each run looks only once the one before it has saved, so that it finds what that one made. */
async function createOrUpdate(run: Run, ops: readonly Of<'create'>[]): Promise<readonly OpResult[]> {
  const out: OpResult[] = [];
  for (const op of ops) {
    const { spec, one, several, changes } = op.match!;
    const matches = (await findAll(run, [spec]))[0]!.map((r) => r.id);
    if (matches.length === 0) out.push(...await createAll(run, [op]));
    else if (matches.length > 1 && several === 'skip') out.push({ ids: [] });
    else {
      if ((matches.length > 1 ? several : one) === 'update' && Object.keys(changes).length > 0) await updateAll(run, op.object, [{ id: matches[0]!, values: changes }]);
      out.push({ ids: [matches[0]!] });
    }
  }
  return out;
}

async function updateAll(run: Run, object: string, items: readonly { readonly id: string; readonly values: RecordValues }[]): Promise<void> {
  const byId = new Map<string, RecordValues>();
  for (const { id, values } of items) byId.set(id, { ...byId.get(id), ...values });
  if (byId.size === 0) return;
  run.budget.spend('records saved', byId.size);
  const { records } = run.deps;
  const rows = [...byId].map(([id, values]) => ({ id, values }));
  if (records.saveMany && rows.length > 1) await records.saveMany(run.system, object, rows, { allOrNone: true });
  else for (const { id, values } of rows) await records.update(run.system, object, id, values);
  for (const { id, values } of rows) {
    run.changed.set(id, object);
    // What an automation does that a save set off is its own matter, except for what it deletes.
    if (!run.isInside) run.effects?.change(object, id, Object.keys(values));
  }
  const mine = object.toLowerCase() === 'user' ? byId.get(run.user.id) : undefined;
  if (mine) run.userChanged(mine);
}

async function actions(run: Run, ops: readonly Of<'action'>[]): Promise<readonly Outcome[]> {
  const { node } = ops[0]!;
  const action = run.deps.actions.get(actionKey(node.actionType, node.actionName));
  if (!action) return ops.map(() => `The action ${node.actionName} isn't available.`);
  const missing = ops.map((o) => action.inputs.find((i) => i.required && isBlank(o.inputs[i.name] ?? null)));
  if (missing.some(Boolean)) {
    const good = ops.filter((_, i) => !missing[i]);
    const results = good.length > 0 ? await actions(run, good) : [];
    let at = 0;
    return missing.map((input) => (input ? `${input.label} is required.` : results[at++]!));
  }
  if (run.leavesOut(action)) return ops.map(() => ({ outputs: run.ctx.within ? action.importOutputs ?? {} : {} }));
  const used = run.budget.mark();
  try {
    const results = await inTransaction(run.ctx.db, (db) => action.run({ ...run.system, db }, ops.map((o) => o.inputs)));
    return results.map((r) => (r.error === undefined ? { outputs: r.outputs ?? {} } : r.error));
  } catch (error) {
    if (error instanceof LimitError) throw error;
    if (ops.length === 1 || action.leavesDatabase) return ops.map(() => `An error occurred in the action ${action.label}: ${(error as Error).message}`);
    const out: Outcome[] = [];
    for (const op of ops) {
      run.budget.retry(used);
      out.push((await actions(run, [op]))[0]!);
    }
    return out;
  } finally {
    run.forget();
  }
}
