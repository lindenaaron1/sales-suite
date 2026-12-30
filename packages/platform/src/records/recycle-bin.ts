import { CLOSED_RECORD, SaveError, type CrmRecord, type RecordChange, type RunContext } from '../contracts.js';
import { randomBytes } from 'node:crypto';
import { inTransaction } from '../db/database.js';
import { asWords, quoted } from '../db/names.js';
import { objectsInBin } from '../design-store/object-parts.js';
import { keyPrefixIn } from './model-build.js';
import { targetsOf, type FieldModel, type Model, type ObjectModel } from './model.js';
import { likeText } from './query/conditions.js';
import { fieldSql } from './query/select.js';
import { eachAfter, hooksOf, type TxContext } from './save/pipeline.js';
import { loadForUpdate } from './save/prepare.js';
import { RefusedRows, type SaveDeps } from './save/types.js';

export const RECYCLE_DAYS = 15;
// Every deleted record has a `_deletion_id`. A condition that says so lets PostgreSQL use the index that holds only those.
/** A record that was hidden with its object carries the id of the object's design. */
const NOT_WITH_AN_OBJECT = 'NOT EXISTS (SELECT 1 FROM crm_designs g WHERE g.id = _deletion_id AND g.deleted_at IS NOT NULL)';

export interface BinItem {
  readonly object: string;
  readonly id: string;
  readonly name: string | null;
  readonly deletedAt: string;
  readonly deletedBy: string;
  /** Of the fields that the filter asks for, by name. */
  readonly fields: Readonly<Record<string, string | null>>;
}

export interface BinPage {
  readonly items: BinItem[];
  /** Older ones are there too, whether or not the person may see them. */
  readonly hasMore: boolean;
}

export interface BinFilter {
  readonly object?: string;
  readonly mine?: boolean;
  /**
   * Also what this person owns that went along when somebody else deleted another record, unless that record is in their
   * bin itself: there it brings them back. Such a record comes back only with the one it went with.
   */
  readonly ownOf?: string;
  readonly limit?: number;
  /** Text fields to give with each record, by object. */
  readonly fields?: Readonly<Record<string, readonly string[]>>;
  /** Words that the name or one of `fields` holds. */
  readonly search?: string;
}

const refusal = (code: string, message: string): SaveError => new SaveError([{ field: null, code, message }]);

/** The pseudo-field of the object's own name. */
export function nameSql(object: ObjectModel, alias: string): string {
  const field = object.byName.get(object.def.nameField.toLowerCase());
  return field && field.type !== 'formula' ? fieldSql(alias, object, field) : 'NULL::text';
}

/** A refusal by an after-hook undoes everything, so it reaches the caller as an ordinary refusal. */
async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RefusedRows) throw new SaveError([...error.refused.values()].flat());
    throw error;
  }
}

export function removeRecord(ctx: RunContext, model: Model, object: ObjectModel, id: string, deps: SaveDeps): Promise<readonly Pick<CrmRecord, 'object' | 'id'>[]> {
  if (object.def.name === 'User') throw refusal('INSUFFICIENT_ACCESS_OR_READONLY', "Users can't be deleted. Make the user inactive instead.");
  return refusing(() => inTransaction(ctx.db, async (tx) => {
    const inTx: TxContext = { ...ctx, db: tx };
    const old = (await loadForUpdate(inTx, object, [id], deps, { going: true })).get(id);
    if (!old) throw refusal('ENTITY_IS_DELETED', 'This record was deleted.');

    const going = new Map<ObjectModel, Set<string>>([[object, new Set([id])]]);
    const deletionId = randomBytes(12).toString('hex');
    if (await isPointedAt(inTx, model, object, id)) {
      await collect(inTx, model, object, [id], going);
      await checkRestricted(inTx, model, going, old.values[object.def.nameField]);
      await clearLookups(inTx, model, going, deletionId);
    }
    for (const [target, ids] of going) {
      await tx.query(
        `UPDATE ${quoted(target.table)} SET isdeleted = true, lastmodifieddate = $2, lastmodifiedbyid = $3, systemmodstamp = $2,
           _deleted_at = $2, _deleted_by = $3, _deletion_id = $4, _deletion_root = (id = $5) WHERE id = ANY($1::text[])`,
        [[...ids], ctx.now.toISOString(), ctx.user.id, deletionId, id]);
    }
    const change: RecordChange = { object: object.def.name, isNew: false, old: { id, object: object.def.name, values: old.values }, record: { id, object: object.def.name, values: { ...old.values } } };
    await eachAfter([change], hooksOf(ctx, deps.hooks), () => undefined, (h) => h.afterDelete && ((c) => h.afterDelete!(inTx, c)));
    return [...going].flatMap(([target, ids]) => [...ids].map((one) => ({ object: target.def.name, id: one })));
  }, { repeatable: true }));
}

/** Whether any other record points at this one, also one in the recycle bin. One question for all lookups: a record without any is deleted in a moment. */
async function isPointedAt(ctx: TxContext, model: Model, object: ObjectModel, id: string): Promise<boolean> {
  const lookups = object.children.filter(({ field }) => !field.system && field.deleteConstraint);
  if (lookups.length === 0) return false;
  const { rows: [found] } = await ctx.db.query<{ any: boolean }>(
    `SELECT ${lookups.map(({ object: name, field }) => `EXISTS (SELECT 1 FROM ${quoted(model.object(name).table)} WHERE ${quoted(field.column!)} = $1::text)`).join(' OR ')} AS any`, [id]);
  return found!.any;
}

/** Children that go with their parent (activities, details), and theirs. `hold`: they wait for this transaction, as a delete needs it. */
export async function collect(ctx: Pick<RunContext, 'db'>, model: Model, object: ObjectModel, ids: readonly string[], going: Map<ObjectModel, Set<string>>, hold = true): Promise<void> {
  for (const { object: name, field } of object.children) {
    if (field.system || field.deleteConstraint !== 'Cascade') continue;
    const child = model.object(name);
    const { rows } = await ctx.db.query<{ id: string }>(
      `SELECT id FROM ${quoted(child.table)} WHERE ${quoted(field.column!)} = ANY($1::text[]) AND NOT isdeleted ORDER BY id${hold ? ' FOR UPDATE' : ''}`, [ids]);
    const known = going.get(child) ?? new Set<string>();
    const fresh = rows.map((r) => r.id).filter((i) => !known.has(i));
    if (fresh.length === 0) continue;
    going.set(child, new Set([...known, ...fresh]));
    await collect(ctx, model, child, fresh, going, hold);
  }
}

async function checkRestricted(ctx: TxContext, model: Model, going: ReadonlyMap<ObjectModel, ReadonlySet<string>>, name: unknown): Promise<void> {
  for (const [object, ids] of going) {
    for (const { object: childName, field } of object.children) {
      if (field.system || field.deleteConstraint !== 'Restrict') continue;
      const child = model.object(childName);
      const reach = ctx.reach?.(child.def.name, 't');
      const { rows } = await ctx.db.query<{ name: string | null; open: boolean }>(
        `SELECT ${nameSql(child, 't')} AS name, ${reach ? `(${reach})` : 'TRUE'} AS open FROM ${quoted(child.table)} t
         WHERE t.${quoted(field.column!)} = ANY($1::text[]) AND NOT t.isdeleted AND NOT (t.id = ANY($2::text[])) ORDER BY t.id LIMIT 5`, [[...ids], [...(going.get(child) ?? [])]]);
      if (rows.length > 0) {
        // Of a record out of reach, only that there is one.
        const names = [...new Set(rows.map((r) => (r.open ? r.name ?? '(no name)' : CLOSED_RECORD)))];
        throw refusal('DELETE_FAILED', `Your attempt to delete ${String(name ?? 'this record')} could not be completed because it is associated with the following ${child.def.labelPlural.toLowerCase()}: ${names.join(', ')}`);
      }
    }
  }
}

/** Other records that only pointed here keep a blank lookup; undelete fills it again. */
export async function clearLookups(ctx: TxContext, model: Model, going: ReadonlyMap<ObjectModel, ReadonlySet<string>>, deletionId: string): Promise<void> {
  for (const [object, ids] of going) {
    for (const { object: childName, field } of object.children) {
      if (field.system || field.deleteConstraint !== 'SetNull') continue;
      const child = model.object(childName);
      const column = quoted(field.column!);
      const stays = [[...ids], [...(going.get(child) ?? [])]];
      await ctx.db.query(
        `INSERT INTO crm_cleared_lookups (deletion_id, object, record_id, field, old_value)
         SELECT $3, $4, id, $5, ${column} FROM ${quoted(child.table)} WHERE ${column} = ANY($1::text[]) AND NOT (id = ANY($2::text[]))`,
        [...stays, deletionId, child.def.name, field.name]);
      await ctx.db.query(`UPDATE ${quoted(child.table)} SET ${column} = NULL WHERE ${column} = ANY($1::text[]) AND NOT (id = ANY($2::text[]))`, stays);
    }
  }
}

export function undeleteRecord(ctx: RunContext, model: Model, object: ObjectModel, id: string, deps: SaveDeps): Promise<void> {
  return refusing(() => inTransaction(ctx.db, async (tx) => {
    const inTx: TxContext = { ...ctx, db: tx };
    const reach = ctx.reach?.(object.def.name, 't');
    const { rows } = await tx.query<{ deletion: string; root: boolean }>(
      `SELECT t._deletion_id AS deletion, t._deletion_root AS root FROM ${quoted(object.table)} t WHERE t.id = $1 AND t.isdeleted${reach ? ` AND (${reach})` : ''} FOR UPDATE OF t`, [id]);
    const found = rows[0];
    if (!found) throw refusal('UNDELETE_FAILED', 'Entity is not in the recycle bin');
    await parentsAreBack(inTx, model, object, id);

    const back = `isdeleted = false, lastmodifieddate = $2, lastmodifiedbyid = $3, systemmodstamp = $2, _deleted_at = NULL, _deleted_by = NULL, _deletion_id = NULL, _deletion_root = NULL`;
    const stamp = [ctx.now.toISOString(), ctx.user.id];
    try {
      if (found.root) for (const each of model.objects.values()) await tx.query(`UPDATE ${quoted(each.table)} SET ${back} WHERE _deletion_id = $1`, [found.deletion, ...stamp]);
      else await tx.query(`UPDATE ${quoted(object.table)} SET ${back} WHERE id = $1`, [id, ...stamp]);
    } catch (error) {
      if ((error as { code?: string }).code !== '23505') throw error;
      throw refusal('DUPLICATE_VALUE', "This record can't come back: another record now has one of its unique values.");
    }
    if (found.root) await refillLookups(inTx, model, found.deletion);
    // It was in reach in the bin; where it is now is not asked again.
    const loaded = (await loadForUpdate({ ...inTx, reach: undefined }, object, [id], deps)).get(id)!;
    const change: RecordChange = { object: object.def.name, isNew: false, old: null, record: { id, object: object.def.name, values: loaded.values } };
    await eachAfter([change], deps.hooks, () => undefined, (h) => h.afterUndelete && ((c) => h.afterUndelete!(inTx, c)));
  }, { repeatable: true }));
}

/** A child can only come back alone while its parent is there. An optional link to a parent that was erased is cleared. */
async function parentsAreBack(ctx: TxContext, model: Model, object: ObjectModel, id: string): Promise<void> {
  for (const field of object.fields.filter((f) => f.deleteConstraint === 'Cascade' && f.column)) {
    const column = quoted(field.column!);
    const { rows: [child] } = await ctx.db.query<{ parent: string | null }>(`SELECT ${column} AS parent FROM ${quoted(object.table)} WHERE id = $1`, [id]);
    const parentId = child?.parent;
    const parent = parentId ? targetsOf(model, field).find((t) => parentId.startsWith(t.def.keyPrefix)) : undefined;
    if (!parent) continue;
    const { rows: [found] } = await ctx.db.query<{ isdeleted: boolean }>(`SELECT isdeleted FROM ${quoted(parent.table)} WHERE id = $1 FOR KEY SHARE`, [parentId]);
    const label = parent.def.label.toLowerCase();
    if (found?.isdeleted) throw refusal('UNDELETE_FAILED', `Undelete the ${label} it belongs to first.`);
    if (found) continue;
    if (field.required) throw refusal('UNDELETE_FAILED', `The ${label} it belonged to was deleted for good, so this can't come back.`);
    await ctx.db.query(`UPDATE ${quoted(object.table)} SET ${column} = NULL WHERE id = $1`, [id]);
  }
}

export async function refillLookups(ctx: TxContext, model: Model, deletionId: string): Promise<void> {
  const { rows } = await ctx.db.query<{ object: string; field: string }>('SELECT DISTINCT object, field FROM crm_cleared_lookups WHERE deletion_id = $1', [deletionId]);
  for (const { object: name, field: fieldName } of rows) {
    const object = model.find(name);
    const field = object?.byName.get(fieldName.toLowerCase());
    // The links of a deleted object or a deleted lookup wait on, and are filled when that comes back.
    if (object && field?.type === 'reference') await settleLookup(ctx, model, object, field, deletionId);
  }
}

/** Fills one lookup with the links that wait for it, of one deletion or of all, as far as their records are back. Those of a record that is still deleted wait for that. */
export async function settleLookup(ctx: TxContext, model: Model, object: ObjectModel, field: FieldModel, deletionId: string | null): Promise<void> {
  if (!field.column) return;
  const those = 'c.object = $1 AND c.field = $2 AND ($3::text IS NULL OR c.deletion_id = $3)';
  const params = [object.def.name, field.name, deletionId];
  const { rows } = await ctx.db.query<{ prefix: string }>(`SELECT DISTINCT left(c.old_value, 3) AS prefix FROM crm_cleared_lookups c WHERE ${those}`, params);
  if (rows.length === 0) return;
  const prefixes = new Set(rows.map((r) => r.prefix));
  const targets = targetsOf(model, field).filter((t) => prefixes.has(t.def.keyPrefix)).map((t) => quoted(t.table));
  const waits: string[] = [];
  for (const { id, body } of (await objectsInBin(ctx)).filter((o) => prefixes.has(keyPrefixIn(o.body)))) {
    waits.push(`left(c.old_value, 3) = '${keyPrefixIn(body).replaceAll("'", "''")}'`);
    await ctx.db.query(`UPDATE crm_cleared_lookups c SET deletion_id = $4 WHERE ${those} AND c.deletion_id <> $4 AND ${waits.at(-1)!}`, [...params, id]);
  }
  const column = quoted(field.column);
  for (const table of targets) {
    // Its record may have come back and be deleted anew.
    await ctx.db.query(`UPDATE crm_cleared_lookups c SET deletion_id = t._deletion_id FROM ${table} t WHERE ${those} AND t.id = c.old_value AND t.isdeleted AND c.deletion_id <> t._deletion_id`, params);
    waits.push(`EXISTS (SELECT 1 FROM ${table} t WHERE t.id = c.old_value AND t.isdeleted)`);
    // A lookup that was filled again in the meantime is left as it is.
    await ctx.db.query(`UPDATE ${quoted(object.table)} x SET ${column} = c.old_value FROM crm_cleared_lookups c, ${table} t WHERE ${those} AND x.id = c.record_id AND x.${column} IS NULL AND t.id = c.old_value AND NOT t.isdeleted`, params);
  }
  await ctx.db.query(`DELETE FROM crm_cleared_lookups c WHERE ${those}${waits.map((w) => ` AND NOT (${w})`).join('')}`, params);
}

/**
 * The deletes of other people that took records of this person along, without those whose first record the person finds
 * in the bin themselves, whatever they search for: there it brings them back. Asked in small steps, because nearly always
 * the first one finds nothing, and the rules of every object in one statement cost more than all the rest of the bin.
 */
async function wentWithOthers(ctx: RunContext, model: Model, objects: readonly ObjectModel[], owner: string): Promise<string[]> {
  const owned = objects.filter((o) => o.byName.get('ownerid')?.column);
  if (owned.length === 0) return [];
  const { rows: taken } = await ctx.db.query<{ d: string }>(
    owned.map((o) => `SELECT t._deletion_id AS d FROM ${quoted(o.table)} t WHERE NOT t._deletion_root AND t._deletion_id IS NOT NULL AND t.ownerid = $1::text AND t._deleted_by <> $1::text`).join(' UNION '), [owner]);
  if (taken.length === 0) return [];
  const deletions = taken.map((r) => r.d);
  const all = [...model.objects.values()];
  const { rows: first } = await ctx.db.query<{ o: number }>(
    all.map((o, i) => `SELECT DISTINCT ${i}::int AS o FROM ${quoted(o.table)} t WHERE t._deletion_root AND t._deletion_id = ANY($1::text[])`).join(' UNION ALL '), [deletions]);
  const { rows: seen } = first.length === 0 ? { rows: [] } : await ctx.db.query<{ d: string }>(first.map(({ o }) => {
    const rule = ctx.rows?.(all[o]!.def.name, 't');
    return `SELECT t._deletion_id AS d FROM ${quoted(all[o]!.table)} t WHERE t._deletion_root AND t._deletion_id = ANY($1::text[])${rule ? ` AND (${rule})` : ''}`;
  }).join(' UNION ALL '), [deletions]);
  const inBin = new Set(seen.map((r) => r.d));
  return deletions.filter((d) => !inBin.has(d));
}

/** What was deleted, newest first; records that went along with another are not listed on their own. */
export async function listBin(ctx: RunContext, model: Model, filter: BinFilter): Promise<BinPage> {
  const objects = filter.object ? [model.object(filter.object)] : [...model.objects.values()];
  const limit = filter.limit ?? 200;
  const params: unknown[] = [filter.mine ? ctx.user.id : null, limit + 1];
  const search = filter.search ? `%${likeText(filter.search)}%` : null;
  if (search) params.push(search);
  const alone = filter.ownOf && !filter.mine ? await wentWithOthers(ctx, model, objects, filter.ownOf) : [];
  const parts = objects.map((o) => {
    params.push(o.def.name);
    const at = params.length;
    const asked = (filter.fields?.[o.def.name] ?? []).flatMap((name) => o.byName.get(name.toLowerCase()) ?? []).filter((f) => f.type === 'string');
    const name = nameSql(o, 't');
    const values = asked.map((f) => fieldSql('t', o, f));
    const pairs = asked.map((f, i) => {
      params.push(f.name);
      return `$${params.length}::text, ${values[i]}`;
    });
    const matches = search ? ` AND (${[name, ...values].map((sql) => `${asWords(sql)} ILIKE $3::text`).join(' OR ')})` : '';
    const rule = ctx.rows?.(o.def.name, 't');
    const row = `SELECT $${at}::text AS object, t.id, ${name} AS name, t._deleted_at AS at, t._deleted_by AS by, jsonb_build_object(${pairs.join(', ')}) AS fields FROM ${quoted(o.table)} t`;
    const root = `${row}
      WHERE t._deletion_root AND t._deletion_id IS NOT NULL AND ($1::text IS NULL OR t._deleted_by = $1)${matches}${rule ? ` AND (${rule})` : ''}`;
    if (alone.length === 0 || !o.byName.get('ownerid')?.column) return root;
    params.push(filter.ownOf, alone);
    return `${root} UNION ALL ${row}
      WHERE NOT t._deletion_root AND t._deletion_id = ANY($${params.length}::text[]) AND t.ownerid = $${params.length - 1}::text AND t._deleted_by <> $${params.length - 1}::text${matches}`;
  });
  if (parts.length === 0) return { items: [], hasMore: false };
  const { rows } = await ctx.db.query<{ object: string; id: string; name: string | null; at: string; by: string; fields: Record<string, string | null> }>(`${parts.join(' UNION ALL ')} ORDER BY at DESC, id LIMIT $2::int`, params);
  return { items: rows.slice(0, limit).map((r) => ({ object: r.object, id: r.id, name: r.name, deletedAt: r.at, deletedBy: r.by, fields: r.fields })), hasMore: rows.length > limit };
}

/**
 * Erases for good: the given records, or everything that has been in the bin for 15 days (the job).
 * What went with a deleted object waits for the object: it is erased, or comes back, together with it.
 */
export async function eraseDeleted(ctx: RunContext, model: Model, which: { readonly object: string; readonly ids: readonly string[] } | 'expired', deps: Pick<SaveDeps, 'hooks'>): Promise<number> {
  return inTransaction(ctx.db, async (tx) => {
    const inTx: TxContext = { ...ctx, db: tx };
    let deletions: string[] | null = null;
    if (which !== 'expired') {
      const { rows } = await tx.query<{ d: string }>(`SELECT _deletion_id AS d FROM ${quoted(model.object(which.object).table)} WHERE id = ANY($1::text[]) AND _deletion_root`, [which.ids]);
      deletions = rows.map((r) => r.d);
    }
    const limit = new Date(ctx.now.getTime() - RECYCLE_DAYS * 86_400_000).toISOString();
    let count = 0;
    for (const object of model.objects.values()) {
      const { rows } = await tx.query<{ id: string; d: string }>(
        `SELECT id, _deletion_id AS d FROM ${quoted(object.table)} WHERE isdeleted AND ${deletions ? '_deletion_id = ANY($1::text[])' : `_deletion_id IS NOT NULL AND _deleted_at <= $1::timestamptz AND ${NOT_WITH_AN_OBJECT}`} ORDER BY id FOR UPDATE`, [deletions ?? limit]);
      if (rows.length === 0) continue;
      count += rows.length;
      await eraseRecords(inTx, object, rows.map((r) => r.id), [...new Set(rows.map((r) => r.d))], deps.hooks);
    }
    return count;
  }, { repeatable: true });
}

/** Erases records of one object, with their history and what was remembered about them. */
export async function eraseRecords(ctx: TxContext, object: ObjectModel, ids: readonly string[], deletions: readonly string[], hooks: SaveDeps['hooks']): Promise<void> {
  for (const hook of hooks) await hook.beforeErase?.(ctx, object.def.name, ids);
  await ctx.db.query(`DELETE FROM ${quoted(object.table)} WHERE id = ANY($1::text[])`, [ids]);
  await ctx.db.query('DELETE FROM crm_field_history WHERE record_id = ANY($1::text[])', [ids]);
  await ctx.db.query('DELETE FROM crm_cleared_lookups WHERE deletion_id = ANY($1::text[]) OR record_id = ANY($2::text[])', [deletions, ids]);
}

