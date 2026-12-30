import type { ImportPreviewRow } from '../../api.js';
import type { FieldValue, ObjectDescribe, RecordValues, RunContext } from '../../contracts.js';
import type { Records, SaveResult } from '../../records/index.js';
import type { SheetRow } from '../read/table.js';
import { addToCampaign } from './campaigns.js';
import { rowMessage } from './messages.js';
import { readStored, type ReadRow, type RowPlan, type RowPlanner } from './rows.js';
import type { Counts, NewRow, Outcome } from './store.js';

export interface SavedBatch {
  readonly rows: readonly NewRow[];
  readonly plans: readonly RowPlan[];
  /** By place in `plans`; only for rows that were saved or refused by the save. */
  readonly results: ReadonlyMap<number, SaveResult>;
}

/** Set by every save, so an undo neither can nor should put them back. */
const KEPT_BY_SYSTEM: ReadonlySet<string> = new Set(['Id', 'IsDeleted', 'CreatedDate', 'CreatedById', 'LastModifiedDate', 'LastModifiedById', 'SystemModstamp']);

/** Saves one batch of rows. The caller has opened the transaction, and undoes it when this is only a preview. */
export async function saveRows(records: Records, ctx: RunContext, planner: RowPlanner, rows: readonly ReadRow[]): Promise<SavedBatch> {
  const { describe } = planner.checked;
  const plans = await planner.decide(ctx, rows);
  const toSave = plans.flatMap((plan, place) => (plan.action === 'create' ? [{ place, input: { values: plan.values } }]
    : plan.action === 'update' ? [{ place, input: { id: plan.id, values: plan.values } }] : []));
  const saved = await records.saveMany(ctx, describe.name, toSave.map((s) => s.input), { batchSize: Math.max(toSave.length, 1) });
  const results = new Map(toSave.map(({ place }, i) => [place, saved[i]!]));

  const good = plans.flatMap((plan, place) => {
    if (plan.action === 'failed') return [];
    if (plan.action === 'unchanged') return [plan.id];
    const result = results.get(place)!;
    return result.ok ? [result.id] : [];
  });
  const { added, refused } = await addToCampaign(records, ctx, planner.checked, good, planner.held(ctx));
  const updated = new Set(plans.flatMap((plan, place) => (plan.action === 'update' && results.get(place)!.ok ? [plan.id] : [])));
  // Read again after everything has run: automations may have changed more fields than the file did.
  const after = new Map((await readStored(records, ctx, describe, [...updated])).map((r) => [r.id, r.values]));
  const stamps = await stampsOf(records, ctx, describe.name, good.filter((id) => !updated.has(id)));
  for (const [id, values] of after) stamps.set(id, String(values['SystemModstamp']));

  const outcomeOf = (plan: RowPlan, place: number): Pick<NewRow, 'outcome' | 'record_id' | 'message' | 'before'> => {
    if (plan.action === 'failed') return { outcome: 'failed', record_id: plan.id, message: plan.message, before: null };
    if (plan.action === 'unchanged') return { outcome: 'unchanged', record_id: plan.id, message: null, before: null };
    const result = results.get(place)!;
    if (!result.ok) return { outcome: 'failed', record_id: result.id, message: rowMessage(describe, result.errors, planner.held(ctx)), before: null };
    if (plan.action === 'create') return { outcome: 'created', record_id: result.id, message: null, before: null };
    const names = changedNames(result.changed, plan.before, after.get(plan.id));
    if (names.length === 0) return { outcome: 'unchanged', record_id: result.id, message: null, before: null };
    return { outcome: 'updated', record_id: result.id, message: null, before: Object.fromEntries(names.map((name) => [name, plan.before[name] ?? null])) };
  };
  return {
    plans, results,
    rows: plans.map((plan, place) => {
      const outcome = outcomeOf(plan, place);
      const id = outcome.outcome === 'failed' ? '' : outcome.record_id ?? '';
      return { ...outcome, row_no: rows[place]!.number, message: outcome.message ?? refused.get(id) ?? null, stamp: stamps.get(id) ?? null, member_id: added.get(id) ?? null };
    }),
  };
}

/** What the save changed and every stored field that differs since; an encrypted field looks the same to us either way. */
function changedNames(changed: readonly string[], before: RecordValues, after: RecordValues | undefined): string[] {
  const differ = after ? Object.keys(before).filter((name) => (before[name] ?? null) !== (after[name] ?? null)) : [];
  return [...new Set([...changed, ...differ])].filter((name) => !KEPT_BY_SYSTEM.has(name));
}

/** The time of each record's last change. Read again after the save, because automations may have saved it once more. */
export async function stampsOf(records: Pick<Records, 'query'>, ctx: RunContext, object: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { records: found } = await records.query({ ...ctx, source: 'job' }, { object, fields: ['SystemModstamp'], filters: [{ field: 'Id', operator: 'in', value: ids }] });
  return new Map(found.map((r) => [r.id, String(r.values['SystemModstamp'])]));
}

const COUNTED = { created: 'create', updated: 'update', unchanged: 'unchanged', failed: 'failed' } as const satisfies Readonly<Record<Outcome, keyof Counts>>;

export function countRows(before: Counts, { rows, plans }: Pick<SavedBatch, 'rows' | 'plans'>): Counts {
  const counts: { -readonly [K in keyof Counts]: Counts[K] } = { ...before };
  for (const { outcome } of rows) counts[COUNTED[outcome]] += 1;
  const kept = plans.reduce((n, plan) => n + ('kept' in plan ? plan.kept : 0), 0);
  if (kept > 0) counts.kept = (counts.kept ?? 0) + kept;
  return counts;
}

/** A row of the preview: each field that changes, from and to; for a new record each field that gets a value. */
export function previewRow({ plans, results, rows }: SavedBatch, place: number, planner: RowPlanner): ImportPreviewRow {
  const plan = plans[place]!;
  const { row_no, outcome, record_id } = rows[place]!;
  const result = results.get(place);
  const describe = planner.checked.describe;
  const label = (name: string): string => describe.fields.find((f) => f.name === name)?.label ?? name;
  const before: RecordValues = plan.action === 'update' ? plan.before : {};
  const value = (values: RecordValues, name: string): FieldValue => values[name] ?? null;
  return {
    row: row_no, recordId: outcome === 'created' ? null : record_id,
    action: outcome === 'created' ? 'create' : outcome === 'updated' ? 'update' : outcome,
    fields: result?.ok ? result.changed.map((name) => ({ name, label: label(name), from: value(before, name), to: value(result.values, name) })) : [],
  };
}

/** The preview with the names of the records its lookup fields point to. */
export async function withNames(records: Pick<Records, 'objects' | 'query'>, ctx: RunContext, describe: ObjectDescribe, preview: readonly ImportPreviewRow[]): Promise<ImportPreviewRow[]> {
  const lookups = new Set(describe.fields.filter((f) => f.type === 'reference').map((f) => f.name));
  const ids = [...new Set(preview.flatMap((r) => r.fields).filter((f) => lookups.has(f.name)).flatMap((f) => [f.from, f.to]).filter((v): v is string => typeof v === 'string' && v !== ''))];
  if (ids.length === 0) return [...preview];
  const names = new Map<string, string>();
  for (const object of await records.objects()) {
    const own = ids.filter((id) => id.startsWith(object.keyPrefix));
    if (own.length === 0) continue;
    const found = await records.query(ctx, { object: object.name, fields: [object.nameField], filters: [{ field: 'Id', operator: 'in', value: own, literal: true }] });
    for (const r of found.records) names.set(r.id, String(r.values[object.nameField] ?? ''));
  }
  const nameOf = (v: FieldValue): string | undefined => (typeof v === 'string' ? names.get(v) || undefined : undefined);
  return preview.map((r) => ({
    ...r, fields: r.fields.map((f) => {
      if (!lookups.has(f.name)) return f;
      const [fromName, toName] = [nameOf(f.from), nameOf(f.to)];
      return { ...f, ...(fromName !== undefined && { fromName }), ...(toName !== undefined && { toName }) };
    }),
  }));
}

/** The rows of the file in groups. */
export async function* grouped(rows: AsyncIterable<SheetRow>, size: number): AsyncGenerator<SheetRow[]> {
  let group: SheetRow[] = [];
  for await (const row of rows) {
    group.push(row);
    if (group.length < size) continue;
    yield group;
    group = [];
  }
  if (group.length > 0) yield group;
}
