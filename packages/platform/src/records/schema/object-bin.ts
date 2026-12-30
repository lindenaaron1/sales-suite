import type { RunContext } from '../../contracts.js';
import { quoted, tableName } from '../../db/names.js';
import { objectsInBin } from '../../design-store/object-parts.js';
import type { ObjectHook } from '../../design-store/types.js';
import { keyPrefixIn, TO_ANY_RECORD } from '../model-build.js';
import { targetsOf, type FieldModel, type Model, type ObjectModel } from '../model.js';
import { clearLookups, collect, eraseRecords, refillLookups, settleLookup } from '../recycle-bin.js';
import type { TxContext } from '../save/pipeline.js';
import type { SaveDeps } from '../save/types.js';

/** An object that is no longer in the model. The records of others that hung on it are kept under its design's id, as under the id of a deletion. */
export interface GoneObject {
  readonly id: string;
  readonly name: string;
  readonly keyPrefix: string;
}

type Going = Map<ObjectModel, Set<string>>;

const NOT_DELETED = 'isdeleted = false, _deleted_at = NULL, _deleted_by = NULL, _deletion_id = NULL, _deletion_root = NULL';

/** Written into the query, not given to it: only then does PostgreSQL look the prefix up in the index. */
function idsOf({ keyPrefix }: Pick<GoneObject, 'keyPrefix'>): string {
  if (!/^[A-Za-z0-9]{3}$/.test(keyPrefix)) throw new Error('This object has no key prefix.');
  return `'${keyPrefix}%'`;
}

/** The lookups to any record. `stays`: the record is an activity or an e-mail, which outlives what it was about. */
function pointers(model: Model): { readonly object: ObjectModel; readonly field: FieldModel; readonly column: string; readonly stays: boolean }[] {
  return Object.entries(TO_ANY_RECORD).flatMap(([path, which]) => {
    const [name, fieldName] = path.toLowerCase().split('.') as [string, string];
    const object = model.find(name);
    const field = object?.byName.get(fieldName);
    return object && field?.type === 'reference' && field.column ? [{ object, field, column: quoted(field.column), stays: which === 'with activities' }] : [];
  });
}

const add = (going: Going, object: ObjectModel, ids: readonly string[]): void => { if (ids.length > 0) going.set(object, new Set([...going.get(object) ?? [], ...ids])); };

async function markDeleted(ctx: TxContext, going: Going, deletion: { readonly id: string; readonly at: string; readonly by: string }): Promise<void> {
  for (const [object, ids] of going) {
    await ctx.db.query(
      `UPDATE ${quoted(object.table)} SET isdeleted = true, _deleted_at = $2, _deleted_by = $3, _deletion_id = $4, _deletion_root = false WHERE id = ANY($1::text[])`, [[...ids], deletion.at, deletion.by, deletion.id]);
  }
}

/**
 * The records of the object stay as they are. For everything that points at one of them it is as if it was deleted:
 * activities have an empty Related To, and its notes, files, posts, followers, labels and topics are gone.
 */
export async function hideRecords(ctx: TxContext, model: Model, gone: GoneObject): Promise<void> {
  const ids = idsOf(gone);
  const going: Going = new Map();
  for (const { object, field, column, stays } of pointers(model)) {
    if (stays) {
      await ctx.db.query(
        `INSERT INTO crm_cleared_lookups (deletion_id, object, record_id, field, old_value) SELECT $1, $2, id, $3, ${column} FROM ${quoted(object.table)} WHERE ${column} LIKE ${ids}`, [gone.id, object.def.name, field.name]);
      await ctx.db.query(`UPDATE ${quoted(object.table)} SET ${column} = NULL WHERE ${column} LIKE ${ids}`);
    } else {
      const { rows } = await ctx.db.query<{ id: string }>(`SELECT id FROM ${quoted(object.table)} WHERE ${column} LIKE ${ids} AND NOT isdeleted ORDER BY id FOR UPDATE`);
      add(going, object, rows.map((r) => r.id));
      await collect(ctx, model, object, rows.map((r) => r.id), going);
    }
  }
  await clearLookups(ctx, model, going, gone.id);
  const { rows: [design] } = await ctx.db.query<{ at: string }>('SELECT deleted_at AS at FROM crm_designs WHERE id = $1', [gone.id]);
  await markDeleted(ctx, going, { id: gone.id, at: design!.at, by: ctx.user.id });
}

/** Undoes `hideRecords`, and lets the records catch up with what happened to others while they were away. */
export async function showRecords(ctx: TxContext, model: Model, object: ObjectModel, id: string): Promise<void> {
  for (const { table } of model.objects.values()) await ctx.db.query(`UPDATE ${quoted(table)} SET ${NOT_DELETED} WHERE _deletion_id = $1`, [id]);
  await refillLookups(ctx, model, id);

  const table = quoted(object.table);
  const lookups = object.fields.filter((f) => f.type === 'reference' && f.column && !f.system);
  for (const field of lookups) await settleLookup(ctx, model, object, field, null);

  const details = lookups.filter((f) => f.deleteConstraint === 'Cascade');
  // They went with a parent that is back, but could not come back with it. The Recycle Bin shows them now.
  if (details.length > 0) await ctx.db.query(`UPDATE ${table} x SET _deletion_root = true WHERE x.isdeleted AND NOT x._deletion_root AND NOT (${details.map((f) => pointsAt(model, f, `x.${quoted(f.column!)}`, 'deleted')).join(' OR ')})`);

  for (const field of lookups) await catchUp(ctx, model, object, field, field.deleteConstraint === 'Cascade');
}

const pointsAt = (model: Model, field: FieldModel, value: string, which: 'deleted' | 'any'): string =>
  targetsOf(model, field).map((t) => `EXISTS (SELECT 1 FROM ${quoted(t.table)} t WHERE t.id = ${value}${which === 'deleted' ? ' AND t.isdeleted' : ''})`).join(' OR ') || 'false';

/**
 * Links whose records were deleted while nobody watched them: they wait for those records from now on, and are gone when the
 * record was erased. `goAlong`: the records with such a link are deleted too, together with the one they belong to.
 */
async function catchUp(ctx: TxContext, model: Model, object: ObjectModel, field: FieldModel, goAlong: boolean): Promise<void> {
  const [table, column] = [quoted(object.table), quoted(field.column!)];
  for (const target of targetsOf(model, field)) {
    const { rows } = await ctx.db.query<{ id: string; deletion: string; at: string; by: string }>(
      `SELECT x.id, t._deletion_id AS deletion, t._deleted_at AS at, t._deleted_by AS by FROM ${table} x JOIN ${quoted(target.table)} t ON t.id = x.${column}
       WHERE t.isdeleted AND x._deletion_id IS DISTINCT FROM t._deletion_id ORDER BY x.id`);
    for (const deletion of new Set(rows.map((r) => r.deletion))) {
      const those = rows.filter((r) => r.deletion === deletion);
      const ids = those.map((r) => r.id);
      if (goAlong) {
        const going: Going = new Map();
        const { rows: here } = await ctx.db.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY($1::text[]) AND NOT isdeleted`, [ids]);
        add(going, object, here.map((r) => r.id));
        await collect(ctx, model, object, here.map((r) => r.id), going);
        await clearLookups(ctx, model, going, deletion);
        await markDeleted(ctx, going, { id: deletion, at: those[0]!.at, by: those[0]!.by });
      } else {
        await ctx.db.query(`INSERT INTO crm_cleared_lookups (deletion_id, object, record_id, field, old_value) SELECT $2, $3, id, $4, ${column} FROM ${table} WHERE id = ANY($1::text[])`, [ids, deletion, object.def.name, field.name]);
        await ctx.db.query(`UPDATE ${table} SET ${column} = NULL WHERE id = ANY($1::text[])`, [ids]);
      }
    }
  }
  await ctx.db.query(`UPDATE ${table} x SET ${column} = NULL WHERE x.${column} IS NOT NULL AND NOT (${pointsAt(model, field, `x.${column}`, 'any')})`);
}

/**
 * A lookup that comes back catches up with what happened to the records it points at. No record is deleted for it: also
 * where the lookup means "belongs to", its record only waits without the link.
 */
export async function lookupIsBack(ctx: TxContext, model: Model, object: ObjectModel, field: FieldModel): Promise<void> {
  await settleLookup(ctx, model, object, field, null);
  await catchUp(ctx, model, object, field, false);
}

/** Takes the table away for good, after everything elsewhere that belongs to its records. The table goes last, so that it is locked only for a moment. */
export async function eraseTable(ctx: TxContext, model: Model, gone: GoneObject, hooks: SaveDeps['hooks'], objectHook: ObjectHook | null): Promise<void> {
  if (!gone.name.toLowerCase().endsWith('__c')) throw new Error(`The table of the standard object ${gone.name} never goes.`);
  const ids = idsOf(gone);
  const going: Going = new Map();
  for (const object of model.objects.values()) add(going, object, (await ctx.db.query<{ id: string }>(`SELECT id FROM ${quoted(object.table)} WHERE _deletion_id = $1`, [gone.id])).rows.map((r) => r.id));
  for (const { object, column, stays } of pointers(model)) {
    if (stays) {
      await ctx.db.query(`UPDATE ${quoted(object.table)} SET ${column} = NULL WHERE ${column} LIKE ${ids}`);
      continue;
    }
    const { rows } = await ctx.db.query<{ id: string }>(`SELECT id FROM ${quoted(object.table)} WHERE ${column} LIKE ${ids}`);
    add(going, object, rows.map((r) => r.id));
    await collect(ctx, model, object, rows.map((r) => r.id), going);
  }
  for (const [object, own] of going) await eraseRecords(ctx, object, [...own], [], hooks);

  const table = tableName(gone.name);
  const { rows: [there] } = await ctx.db.query<{ there: boolean }>('SELECT to_regclass($1) IS NOT NULL AS there', [quoted(table)]);
  if (there!.there) await ctx.db.query(`DELETE FROM crm_field_history h USING ${quoted(table)} x WHERE h.record_id = x.id`);
  await ctx.db.query(`DELETE FROM crm_cleared_lookups WHERE deletion_id = $1 OR object = $2 OR old_value LIKE ${ids}`, [gone.id, gone.name]);
  await objectHook?.erased(ctx, { name: gone.name, keyPrefix: gone.keyPrefix });

  const { rows: sequences } = await ctx.db.query<{ name: string }>("SELECT relname AS name FROM pg_class WHERE relkind = 'S' AND relnamespace = current_schema()::text::regnamespace AND starts_with(relname, $1)", [`seq_${table}_`]);
  await ctx.db.query(`DROP TABLE IF EXISTS ${quoted(table)}`);
  for (const { name } of sequences) await ctx.db.query(`DROP SEQUENCE ${quoted(name)}`);
}

/** The key prefixes of deleted objects: their records still have them. */
export async function keyPrefixesInBin(ctx: Pick<RunContext, 'db'>): Promise<ReadonlyMap<string, string>> {
  return new Map((await objectsInBin(ctx)).map((o) => [keyPrefixIn(o.body), o.label]));
}
