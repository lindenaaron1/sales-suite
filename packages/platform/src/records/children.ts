import type { RunContext } from '../contracts.js';
import { quoted } from '../db/names.js';
import type { Model, ObjectModel } from './model.js';

/** The records of one lookup that were given to another record. */
export interface MovedChildren {
  readonly object: string;
  readonly field: string;
  readonly ids: readonly string[];
}

export interface MoveChildrenOptions {
  /**
   * For records that say only that two others belong together (a campaign member, a file's link), by object: the lookup to the
   * other side. One that the receiving record has already stays where it is, or it would be there twice.
   */
  readonly oncePer?: Readonly<Record<string, string>>;
}

/**
 * Gives every record that points at `from` to `to`, also those in the recycle bin, through whichever lookup it points. Like
 * the lookups that a delete clears, this is the program's own work: no automation, validation rule or history runs for it.
 * Call it in a transaction. `returnChildren` undoes it.
 */
export async function moveChildren(ctx: RunContext, model: Model, object: ObjectModel, from: string, to: string, { oncePer = {} }: MoveChildrenOptions = {}): Promise<MovedChildren[]> {
  const moved: MovedChildren[] = [];
  for (const { object: name, field } of object.children) {
    if (field.system || !field.column) continue;
    const child = model.object(name);
    const [table, column] = [quoted(child.table), quoted(field.column)];
    const other = oncePer[name] === undefined ? null : child.byName.get(oncePer[name].toLowerCase())?.column ?? null;
    const isThere = other === null ? '' : ` AND NOT EXISTS (SELECT 1 FROM ${table} o WHERE o.${column} = $2 AND o.${quoted(other)} = t.${quoted(other)} AND NOT o.isdeleted)`;
    const { rows } = await ctx.db.query<{ id: string }>(`UPDATE ${table} t SET ${column} = $2 WHERE t.${column} = $1 AND t.id <> $2${isThere} RETURNING t.id`, [from, to]);
    if (rows.length > 0) moved.push({ object: name, field: field.name, ids: rows.map((r) => r.id).sort() });
  }
  return moved;
}

/** Gives back what `moveChildren` moved to `to`, as far as it is still there. An object or field that is gone since is passed over. */
export async function returnChildren(ctx: RunContext, model: Model, moved: readonly MovedChildren[], from: string, to: string): Promise<void> {
  for (const { object: name, field: fieldName, ids } of moved) {
    const child = model.find(name);
    const column = child?.byName.get(fieldName.toLowerCase())?.column;
    if (child && column) await ctx.db.query(`UPDATE ${quoted(child.table)} SET ${quoted(column)} = $1 WHERE ${quoted(column)} = $2 AND id = ANY($3::text[])`, [from, to, ids]);
  }
}
