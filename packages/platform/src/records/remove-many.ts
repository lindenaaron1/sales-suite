import { randomBytes } from 'node:crypto';
import { SaveError, type FieldError, type RunContext, type SaveHook } from '../contracts.js';
import { inTransaction } from '../db/database.js';
import { quoted } from '../db/names.js';
import type { Model, ObjectModel } from './model.js';
import { removeRecord } from './recycle-bin.js';
import { hooksOf, type TxContext } from './save/pipeline.js';
import type { SaveDeps } from './save/types.js';

/** What goes, by object: the id of each record, and the record of the caller's list that it goes with. */
type Going = Map<ObjectModel, Map<string, string>>;

/** Nothing was changed yet: for these records it matters what became of the ones before them. */
class OneAtATime extends Error {
  constructor(readonly ids: ReadonlySet<string>) {
    super('These records are deleted one at a time.');
  }
}

/**
 * Deletes records just as `removeRecord` does one after the other, each with a deletion of its own, so that each can come
 * back alone. Gives the refused ones with their errors; the others are deleted. Records that have nothing to do with one
 * another go with a few statements for all of them. One that can't go, or that hangs together with another one of the
 * list, takes its own turn, and so does every record when something runs after a delete: it must find the records after it
 * still there.
 */
export async function removeRecords(ctx: RunContext, model: Model, object: ObjectModel, ids: readonly string[], deps: SaveDeps): Promise<Map<string, readonly FieldError[]>> {
  const refused = new Map<string, readonly FieldError[]>();
  const alone = async (id: string): Promise<void> => {
    try {
      await removeRecord(ctx, model, object, id, deps);
    } catch (error) {
      if (!(error instanceof SaveError)) throw error;
      refused.set(id, error.errors);
    }
  };
  const together = async (some: readonly string[]): Promise<void> => {
    if (some.length < 2) {
      for (const id of some) await alone(id);
      return;
    }
    try {
      await inTransaction(ctx.db, (tx) => removeTogether({ ...ctx, db: tx }, model, object, some), { repeatable: true });
    } catch (error) {
      if (!(error instanceof OneAtATime)) throw error;
      let run: string[] = [];
      for (const id of some) {
        if (!error.ids.has(id)) {
          run.push(id);
          continue;
        }
        await together(run);
        run = [];
        await alone(id);
      }
      await together(run);
    }
  };
  if (object.def.name === 'User' || new Set(ids).size < ids.length || await isHeard(ctx, object, hooksOf(ctx, deps.hooks))) for (const id of ids) await alone(id);
  else await together(ids);
  return refused;
}

async function isHeard(ctx: RunContext, object: ObjectModel, hooks: readonly SaveHook[]): Promise<boolean> {
  for (const hook of hooks) if (hook.afterDelete && (!hook.hearsDelete || await hook.hearsDelete(ctx, object.def.name))) return true;
  return false;
}

async function removeTogether(ctx: TxContext, model: Model, object: ObjectModel, ids: readonly string[]): Promise<void> {
  // A record out of the caller's reach takes its own turn, where it is answered like one that is not there.
  const reach = ctx.reach?.(object.def.name, 't') ?? null;
  const { rows } = await ctx.db.query<{ id: string }>(
    `SELECT t.id FROM ${quoted(object.table)} t WHERE t.id = ANY($1::text[]) AND NOT t.isdeleted${reach === null ? '' : ` AND (${reach})`} ORDER BY t.id FOR UPDATE OF t`, [ids]);
  const there = new Set(rows.map((r) => r.id));
  const apart = new Set(ids.filter((id) => !there.has(id)));
  const going: Going = new Map([[object, new Map(ids.map((id) => [id, id]))]]);
  await collect(ctx, model, object, ids, going, apart);
  await findRestricted(ctx, model, going, apart);
  if (apart.size > 0) throw new OneAtATime(apart);

  const deletions = new Map(ids.map((id) => [id, randomBytes(12).toString('hex')]));
  await clearLookups(ctx, model, going, deletions);
  for (const [target, roots] of going) {
    const own = [...roots];
    await ctx.db.query(
      `UPDATE ${quoted(target.table)} t SET isdeleted = true, lastmodifieddate = $2, lastmodifiedbyid = $3, systemmodstamp = $2,
         _deleted_at = $2, _deleted_by = $3, _deletion_id = g.deletion, _deletion_root = g.root
       FROM unnest($1::text[], $4::text[], $5::boolean[]) AS g (id, deletion, root) WHERE t.id = g.id AND t.id = ANY($1::text[])`,
      [own.map(([id]) => id), ctx.now.toISOString(), ctx.user.id, own.map(([, root]) => deletions.get(root)!), own.map(([id, root]) => id === root)]);
  }
}

/** Children that go with their parent, and theirs. When one would go with two records of the list, it matters which of them is first. */
async function collect(ctx: TxContext, model: Model, object: ObjectModel, ids: readonly string[], going: Going, apart: Set<string>): Promise<void> {
  const roots = going.get(object)!;
  for (const { object: name, field } of object.children) {
    if (field.system || field.deleteConstraint !== 'Cascade') continue;
    const child = model.object(name);
    const { rows } = await ctx.db.query<{ id: string; parent: string }>(
      `SELECT id, ${quoted(field.column!)} AS parent FROM ${quoted(child.table)} WHERE ${quoted(field.column!)} = ANY($1::text[]) AND NOT isdeleted ORDER BY id FOR UPDATE`, [ids]);
    if (rows.length === 0) continue;
    const known = going.get(child) ?? new Map<string, string>();
    going.set(child, known);
    const fresh: string[] = [];
    for (const { id, parent } of rows) {
      const root = roots.get(parent)!;
      const other = known.get(id);
      if (other === undefined) {
        known.set(id, root);
        fresh.push(id);
      } else if (other !== root) apart.add(other).add(root);
    }
    if (fresh.length > 0) await collect(ctx, model, child, fresh, going, apart);
  }
}

/** Records that can't go because of others, also when those go with another record of the list: that one may come first or not. */
async function findRestricted(ctx: TxContext, model: Model, going: Going, apart: Set<string>): Promise<void> {
  for (const [object, roots] of going) {
    for (const { object: childName, field } of object.children) {
      if (field.system || field.deleteConstraint !== 'Restrict') continue;
      const child = model.object(childName);
      const [column, own] = [quoted(field.column!), going.get(child)];
      const { rows } = await ctx.db.query<{ parent: string }>(
        `SELECT DISTINCT ${column} AS parent FROM ${quoted(child.table)} WHERE ${column} = ANY($1::text[]) AND NOT isdeleted AND NOT (id = ANY($2::text[]))`, [[...roots.keys()], [...(own?.keys() ?? [])]]);
      for (const { parent } of rows) apart.add(roots.get(parent)!);
      if (!own) continue;
      const { rows: goingToo } = await ctx.db.query<{ id: string; parent: string }>(
        `SELECT id, ${column} AS parent FROM ${quoted(child.table)} WHERE id = ANY($2::text[]) AND ${column} = ANY($1::text[])`, [[...roots.keys()], [...own.keys()]]);
      for (const { id, parent } of goingToo) if (own.get(id) !== roots.get(parent)) apart.add(roots.get(parent)!);
    }
  }
}

/** Records that only pointed at one that goes, and don't go with it, keep a blank lookup; undelete fills it again. */
async function clearLookups(ctx: TxContext, model: Model, going: Going, deletions: ReadonlyMap<string, string>): Promise<void> {
  for (const [object, roots] of going) {
    const gone = [[...roots.keys()], [...roots.values()].map((root) => deletions.get(root)!)];
    for (const { object: childName, field } of object.children) {
      if (field.system || field.deleteConstraint !== 'SetNull') continue;
      const child = model.object(childName);
      const column = quoted(field.column!);
      const own = [...(going.get(child) ?? [])];
      const params = [...gone, own.map(([id]) => id), own.map(([, root]) => deletions.get(root)!)];
      const pointsAt = `t.${column} = ANY($1::text[]) AND t.${column} = g.id AND NOT EXISTS (SELECT 1 FROM unnest($3::text[], $4::text[]) AS o (id, deletion) WHERE o.id = t.id AND o.deletion = g.deletion)`;
      const { rows } = await ctx.db.query(
        `INSERT INTO crm_cleared_lookups (deletion_id, object, record_id, field, old_value)
         SELECT g.deletion, $5, t.id, $6, t.${column} FROM ${quoted(child.table)} t, unnest($1::text[], $2::text[]) AS g (id, deletion) WHERE ${pointsAt} RETURNING 1`, [...params, child.def.name, field.name]);
      if (rows.length > 0) await ctx.db.query(`UPDATE ${quoted(child.table)} t SET ${column} = NULL FROM unnest($1::text[], $2::text[]) AS g (id, deletion) WHERE ${pointsAt}`, params);
    }
  }
}
