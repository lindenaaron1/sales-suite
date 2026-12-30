import type { Design } from '../contracts.js';
import { contentsOf, type AppContents, type Unit } from './app-parts.js';
import { IN_FOLDERS, reachable, reaches } from './folder-access.js';
import { bringBack, byKind, changesOf, eraseObject, freeMoment, partOf, raiseGenerations, refuseFixed } from './object-bin.js';
import { deletedDesign, deletedWithApp, type BinRow } from './object-parts.js';
import type { StoredDesign } from './snapshots.js';
import { DesignError, type AppRemoval, type DeletedDesign, type DesignUse } from './types.js';
import type { UseFinder } from './where-used.js';
import { findDesign, finishChange, kindLabel, levelIn, levelToChange, logEvent, mustFind, notAllowed, refuseLockedParts, writeReferences, type TxContext, type WriteDeps } from './write.js';

const labels = (units: readonly { readonly design: StoredDesign }[]): string => units.map(({ design: { newest } }) => `the ${kindLabel(newest.kind)} "${newest.label}"`).join(', ');

const CHANGED = 'What belongs to this app changed in the meantime. Close this window, open it again and look at the list once more.';

export async function appRemoval(ctx: TxContext, deps: WriteDeps, find: UseFinder, name: string): Promise<AppRemoval> {
  const app = await mustFind(ctx, deps, { kind: 'app', name });
  let refused: string | null = null;
  try {
    refuseLockedParts(app, 'deleted');
  } catch (error) {
    if (!(error instanceof DesignError)) throw error;
    refused = error.message;
  }
  const { units, kept, fixed } = await contentsOf(ctx, deps, find, app);
  return {
    refused,
    parts: units.map(({ design: { newest }, parts, always, usedBy }) => ({
      id: newest.id, kind: newest.kind, name: newest.name, label: newest.label, usedBy, ...(always && { always }),
      ...(newest.kind === 'object' && { goes: byKind(ctx, parts.map((p) => p.newest)) }), ...(newest.kind === 'flow' && newest.activeVersion !== null && { active: true as const }),
    })),
    kept: kept.map(({ design: { newest }, uses }) => ({ id: newest.id, kind: newest.kind, name: newest.name, label: newest.label, uses })),
    fixed: fixed.map(({ newest }) => newest.label),
  };
}

function chosenOf({ units }: AppContents, wanted: readonly string[], switchOff: boolean): readonly Unit[] {
  if (wanted.some((id) => !units.some((u) => u.design.newest.id === id))) throw new DesignError('INVALID', CHANGED);
  const chosen = units.filter((u) => u.always || wanted.includes(u.design.newest.id));
  const ids = new Set(chosen.map((u) => u.design.newest.id));
  for (const { design, usedBy, always } of chosen) {
    const users = units.filter((u) => usedBy.includes(u.design.newest.id) && !ids.has(u.design.newest.id));
    if (users.length > 0 && !always) {
      const references = users.map(({ design: { newest } }): DesignUse => ({ id: newest.id, kind: newest.kind, name: newest.name, label: newest.label, places: [] }));
      throw new DesignError('IN_USE', `"${design.newest.label}" can't be deleted while ${labels(users)} stays, because it is used there.`, { references });
    }
  }
  const on = chosen.filter(({ design: { newest } }) => newest.kind === 'flow' && newest.activeVersion !== null);
  if (on.length > 0 && !switchOff) throw new DesignError('IN_USE', `These automations are active: ${on.map((u) => `"${u.design.newest.label}"`).join(', ')}. Deactivate them first, or tick that they are switched off as part of the deletion.`);
  return chosen;
}

/**
 * Puts an app in the bin with the parts that were chosen, in one transaction. `deleted_with` keeps them together, so that
 * the app comes back whole, and `left_by` remembers whose the objects were that stay (`app-owners.ts`).
 */
export async function removeApp(ctx: TxContext, deps: WriteDeps, find: UseFinder, app: StoredDesign, wanted: readonly string[], switchOff: boolean): Promise<DeletedDesign> {
  const { newest } = app;
  refuseLockedParts(app, 'deleted');
  const contents = await contentsOf(ctx, deps, find, app);
  const chosen = chosenOf(contents, wanted, switchOff);
  for (const { design, parts } of chosen) if (design.newest.kind === 'object') await refuseFixed(ctx, design, parts);

  const others = [...new Map(chosen.flatMap(({ design, parts }) => [design, ...parts]).map((d) => [d.newest.id, d.newest])).values()].filter((d) => d.id !== newest.id);
  const moment = await freeMoment(ctx);
  await ctx.db.query(
    `UPDATE crm_designs SET deleted_at = $2, deleted_by = $3, deleted_with = CASE WHEN id = $4 THEN NULL ELSE $4 END, active_version = CASE WHEN kind = 'flow' THEN NULL ELSE active_version END WHERE id = ANY($1::text[])`,
    [[newest.id, ...others.map((d) => d.id)], moment, ctx.user.id, newest.id]);
  await ctx.db.query('UPDATE crm_designs SET left_by = $2 WHERE id = ANY($1::text[]) AND deleted_at IS NULL', [contents.tabbed.map((o) => o.newest.id), newest.id]);
  for (const flow of others.filter((d) => d.kind === 'flow' && d.activeVersion !== null)) await writeReferences(ctx, flow.id);
  await logEvent(ctx, {
    design: newest, action: 'deleted', version: newest.version, summary: others.length === 0 ? `Deleted ${newest.label}` : `Deleted the app ${newest.label} and what was made only for it`, changes: changesOf(byKind(ctx, others), 'removed'),
  });
  await raiseGenerations(ctx, deps, [newest, ...others].map((d) => d.kind));
  for (const { id, kind, name, body } of others.filter((d) => d.kind === 'object')) {
    await finishChange(ctx, deps, { id, kind, name, action: 'delete', before: body, after: null, confirmDataLoss: false, seeding: false });
  }
  return deletedDesign({ ...newest, deleted_at: moment, deleted_by: ctx.user.id, deleted_through: ctx.user.through }, others.length);
}

export async function undeleteApp(ctx: TxContext, deps: WriteDeps, app: BinRow, together: readonly BinRow[]): Promise<Design> {
  await logEvent(ctx, {
    design: { ...app, ownerId: null }, action: 'undeleted', version: null, summary: `Undeleted the app ${app.label} and what was deleted with it`, changes: changesOf(byKind(ctx, together.map(partOf)), 'added'),
  });
  const flows = together.filter((r) => r.kind === 'flow').map((r) => `"${r.label}"`);
  const note = flows.length > 0 ? [`${flows.length === 1 ? 'Its automation came' : 'Its automations came'} back switched off: ${flows.join(', ')}.`] : [];
  const back = await bringBack(ctx, deps, app, together, note);
  // Its folder may have come back with it, so this is asked only now.
  for (const row of together.filter((r) => IN_FOLDERS.includes(r.kind))) {
    const found = (await findDesign(ctx, row))!;
    if (!reaches(await levelIn(ctx, deps, reachable(found)), levelToChange(row.kind))) throw notAllowed(found.newest);
  }
  return back;
}

export async function eraseApp(ctx: TxContext, deps: WriteDeps, app: BinRow): Promise<void> {
  const together = await deletedWithApp(ctx, app.id);
  const objects = together.filter((r) => r.kind === 'object');
  for (const object of objects) await eraseObject(ctx, deps, object, objects.map((o) => o.id));
  await ctx.db.query('DELETE FROM crm_designs WHERE id = ANY($1::text[])', [[app.id, ...together.map((r) => r.id)]]);
  await deps.objectHook?.appErased?.(ctx, app.name);
  await logEvent(ctx, { design: { ...app, ownerId: null }, action: 'erased', version: null, summary: `Erased the app ${app.label}${together.length > 0 ? ' and what was deleted with it' : ''}`, changes: changesOf(byKind(ctx, together.map(partOf)), 'removed') });
  await raiseGenerations(ctx, deps, [app, ...together].map((r) => r.kind));
}
