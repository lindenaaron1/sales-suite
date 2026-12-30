import type { Design, DesignKind, DesignRef, RunContext } from '../contracts.js';
import type { FolderLevel } from '../folders-api.js';
import { refuseGone, withoutDeleted } from './checks.js';
import { IN_FOLDERS, isFolder, reaches, type Reachable } from './folder-access.js';
import { eraseApp, undeleteApp } from './app-bin.js';
import { eraseObject, removeObject, undeleteObject } from './object-bin.js';
import { appOfDeleted, BIN_DAYS, BIN_SELECT, DAY, DELETED_THROUGH, deletedDesign as deleted, deletedWithApp, objectOfDeleted, objectsInBin, refuseGoneTarget, refuseObjectInBin, type BinRow } from './object-parts.js';
import { addVersion } from './save.js';
import type { UseFinder } from './where-used.js';
import { DesignError, useName, type DeletedDesign, type DesignUse } from './types.js';
import {
  changeDesigns, findDesign, finishChange, kindLabel, levelIn, levelToChange, logEvent, mustChange, notAllowed, refuseLockedParts, usesBeside, withLettingGo, withoutHidden, type TxContext, type WriteDeps,
} from './write.js';

/** The refusal, with the list of what must change first. */
export function inUse(label: string, uses: readonly DesignUse[]): DesignError {
  const list = uses.map((u) => (u.name === '' ? `${u.label.replace(/^A/, 'a')}${u.places.length > 0 ? ` (${u.places.join('; ')})` : ''}` :`${kindLabel(u.kind)} ${useName(u)} (${u.places.join('; ')})`)).join(', ');
  return new DesignError('IN_USE', `"${label}" is used, so it can't be deleted. Remove it first from: ${list}.`, { references: uses });
}

export async function removeDesign(
  ctx: RunContext, deps: WriteDeps, uses: UseFinder, ref: DesignRef, evenIfUsed: boolean,
  takeOff: (ctx: TxContext, use: DesignUse, field: string) => Promise<void>,
): Promise<DeletedDesign> {
  return changeDesigns(ctx, async (tx) => {
    const found = await mustChange(tx, deps, ref);
    const { newest } = found;
    if (ref.kind === 'object') return deleted({ ...newest, deleted_at: await removeObject(tx, deps, uses, found, inUse), deleted_by: ctx.user.id, deleted_through: ctx.user.through });
    refuseLockedParts(found, 'deleted');
    // An object names its layout and compact layout: without them its records would show something else.
    const strict = ref.kind === 'field' || isFolder(ref.kind) || ref.kind === 'layout' || ref.kind === 'compactLayout';
    if (strict || !evenIfUsed) {
      const found = await uses(tx, newest);
      const all = ref.kind === 'field' ? await withLettingGo(tx, found) : found;
      const shows = all.filter((u) => u.letsGo);
      const blocking = all.filter((u) => !u.letsGo);
      const beside = ref.kind === 'field' ? await usesBeside(tx, deps, newest.name) : [];
      if (blocking.length + beside.length > 0) throw inUse(newest.label, [...await withoutHidden(tx, deps, blocking), ...beside]);
      for (const use of shows) await takeOff(tx, use, newest.name);
    }
    if (ref.kind === 'flow' && newest.activeVersion !== null) throw new DesignError('IN_USE', `"${newest.label}" is active. Deactivate it first, then delete it.`);
    const now = ctx.now.toISOString();
    await tx.db.query('UPDATE crm_designs SET deleted_at = $2, deleted_by = $3 WHERE id = $1', [newest.id, now, ctx.user.id]);
    await logEvent(tx, { design: newest, action: 'deleted', version: newest.version, summary: `Deleted ${newest.label}` });
    await finishChange(tx, deps, { id: newest.id, kind: newest.kind, name: newest.name, action: 'delete', before: newest.body, after: null, confirmDataLoss: false, seeding: false });
    return deleted({ ...newest, deleted_at: now, deleted_by: ctx.user.id, deleted_through: ctx.user.through });
  });
}

const reachableRow = (row: BinRow): Reachable => ({ kind: row.kind, ownerId: row.owner_id, createdBy: row.created_by, body: row.body });

/** A deleted private report is there for the owner too: otherwise nobody could bring back the report of somebody who has left. */
const isManaged = (ctx: RunContext, { managesReports }: WriteDeps, row: BinRow): boolean => IN_FOLDERS.includes(row.kind) && managesReports(ctx.user);

export async function listBin(
  ctx: RunContext, deps: WriteDeps, filter: { readonly kind?: DesignKind; readonly object?: string }, levelFor: (ctx: RunContext, design: Reachable) => Promise<FolderLevel | null>,
): Promise<DeletedDesign[]> {
  const { rows } = await ctx.db.query<BinRow>(
    `${BIN_SELECT} AND ($1::text IS NULL OR d.kind = $1) AND ($2::text IS NULL OR lower(split_part(d.name, '.', 1)) = lower($2))
     ORDER BY d.deleted_at DESC, d.label`, [filter.kind ?? null, filter.object ?? null]);
  const objects = await objectsInBin(ctx);
  const { rows: apps } = await ctx.db.query<{ id: string; n: number }>(
    'SELECT a.id, count(*)::int AS n FROM crm_designs a JOIN crm_designs d ON d.deleted_with = a.id WHERE a.deleted_at IS NOT NULL AND d.deleted_at IS NOT NULL GROUP BY a.id');
  const withApp = new Map(apps.map((a) => [a.id, a.n]));
  const alone = rows.filter((r) => !withApp.has(r.deleted_with ?? '') && !objectOfDeleted(objects, r)?.together);
  const levels = await Promise.all(alone.map((r) => (isManaged(ctx, deps, r) ? 'manage' : levelFor(ctx, reachableRow(r)))));
  return alone.filter((_, i) => levels[i] !== null).map((r) => deleted(r, withApp.get(r.id)));
}

export async function deletedAppOf(ctx: RunContext, id: string): Promise<string | null> {
  const { rows: [row] } = await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.id = $1`, [id]);
  return (row && await appOfDeleted(ctx, row))?.label ?? null;
}

export async function deletedObjectOf(ctx: RunContext, id: string): Promise<string | null> {
  const { rows: [row] } = await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.id = $1`, [id]);
  return (row && objectOfDeleted(await objectsInBin(ctx), row)?.object.label) ?? null;
}

async function inBin(ctx: TxContext, deps: WriteDeps, id: string): Promise<BinRow> {
  const { rows: [row] } = await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.id = $1`, [id]);
  const level = !row ? null : isManaged(ctx, deps, row) ? 'manage' : await levelIn(ctx, deps, reachableRow(row));
  if (!row || level === null) throw new DesignError('NOT_FOUND', 'This is no longer in the bin.');
  if (!reaches(level, levelToChange(row.kind))) throw notAllowed(row);
  const app = await appOfDeleted(ctx, row);
  if (app) throw new DesignError('INVALID', `"${row.label}" was deleted with the app "${app.label}". Restore the app, and it comes back too.`);
  const holder = objectOfDeleted(await objectsInBin(ctx), row);
  if (holder?.together) throw new DesignError('INVALID', `"${row.label}" was deleted with the object "${holder.object.label}". Undelete the object, and it comes back too.`);
  return row;
}

export async function undeleteDesign(ctx: RunContext, deps: WriteDeps, id: string): Promise<Design> {
  return changeDesigns(ctx, async (tx) => {
    const row = await inBin(tx, deps, id);
    if (row.kind === 'object') return undeleteObject(tx, deps, row);
    if (row.kind === 'app') await tx.db.query('UPDATE crm_designs SET left_by = NULL WHERE left_by = $1', [row.id]);
    const withApp = row.kind === 'app' ? await deletedWithApp(tx, row.id) : [];
    if (withApp.length > 0) return undeleteApp(tx, deps, row, withApp);
    await refuseObjectInBin(tx, row);
    await refuseGoneTarget(tx, row);
    if (await findDesign(tx, row)) {
      throw new DesignError('DUPLICATE', `There is a new ${kindLabel(row.kind)} named "${row.name}". Rename or delete that one first.`);
    }
    await tx.db.query('UPDATE crm_designs SET deleted_at = NULL, deleted_by = NULL, updated_at = $2, updated_by = $3 WHERE id = $1', [id, ctx.now.toISOString(), ctx.user.id]);
    await logEvent(tx, { design: { ...row, ownerId: row.owner_id }, action: 'undeleted', version: null, summary: `Undeleted ${row.label}` });
    await finishChange(tx, deps, { id, kind: row.kind, name: row.name, action: 'undelete', before: null, after: row.body, confirmDataLoss: false, seeding: false });
    const back = (await findDesign(tx, row))!;
    const { body, note } = await withoutDeleted(tx, deps, row);
    await refuseGone(tx, deps, { ...row, body }, true);
    if (!note) return row.kind === 'field' ? { ...back.newest, note: 'Add it to page layouts again where you want to see it.' } : back.newest;
    return { ...await addVersion(tx, deps, back, { label: row.label, body, summary: note, activate: undefined, confirmDataLoss: false, action: 'saved' }), note };
  });
}

async function eraseRow(ctx: TxContext, deps: WriteDeps, row: BinRow): Promise<void> {
  if (row.kind === 'object') return eraseObject(ctx, deps, row);
  if (row.kind === 'app') return eraseApp(ctx, deps, row);
  await ctx.db.query('DELETE FROM crm_designs WHERE id = $1', [row.id]);
  await logEvent(ctx, { design: { ...row, ownerId: row.owner_id }, action: 'erased', version: null, summary: `Erased ${row.label}` });
  await finishChange(ctx, deps, { id: row.id, kind: row.kind, name: row.name, action: 'erase', before: row.body, after: null, confirmDataLoss: false, seeding: false });
}

export async function eraseDesign(ctx: RunContext, deps: WriteDeps, id: string): Promise<void> {
  await changeDesigns(ctx, async (tx) => eraseRow(tx, deps, await inBin(tx, deps, id)));
}

/**
 * Each one in a transaction of its own, oldest first: a table is locked no longer than it takes, and one that can't go does not keep the others.
 * What an AI program deleted stays, with everything that went with it: the person did not delete it, so only the person erases it.
 */
export async function purgeBin(ctx: RunContext, deps: WriteDeps): Promise<DeletedDesign[]> {
  const limit = new Date(ctx.now.getTime() - BIN_DAYS * DAY).toISOString();
  const { rows } = await ctx.db.query<{ id: string }>(`SELECT d.id FROM crm_designs d WHERE d.deleted_at <= $1 AND ${DELETED_THROUGH} IS DISTINCT FROM 'AI' ORDER BY d.deleted_at, d.id`, [limit]);
  const erased: DeletedDesign[] = [];
  const failures: unknown[] = [];
  for (const { id } of rows) {
    try {
      const gone = await changeDesigns(ctx, async (tx) => {
        const { rows: [row] } = await tx.db.query<BinRow>(`${BIN_SELECT} AND d.id = $1 AND d.deleted_at <= $2`, [id, limit]);
        if (!row || row.deleted_through === 'AI' || await appOfDeleted(tx, row) || objectOfDeleted(await objectsInBin(tx), row)?.together) return null;
        await eraseRow(tx, deps, row);
        return deleted(row);
      });
      if (gone) erased.push(gone);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
  return erased;
}
