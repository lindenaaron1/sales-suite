import type { Design, DesignKind, JsonObject, RunContext } from '../contracts.js';
import { usingGone, withoutDeleted } from './checks.js';
import { BIN_SELECT, isPartOf, kindRank, objectOfDeleted, objectsInBin, placesNaming, type BinRow } from './object-parts.js';
import { addVersion } from './save.js';
import { DESIGN_COLUMNS, DESIGN_TABLES, storedDesign, type StoredDesign } from './snapshots.js';
import { DROPS_DELETED_FIELDS } from './take-off.js';
import { DesignError, type BodyChange, type DesignUse, type ObjectRemoval } from './types.js';
import type { UseFinder } from './where-used.js';
import { findDesign, finishChange, kindLabel, logEvent, notFound, raiseGeneration, refuseLockedParts, withoutHidden, type TxContext, type WriteDeps } from './write.js';

interface Removal {
  readonly parts: readonly StoredDesign[];
  readonly uses: readonly DesignUse[];
  /** The apps that show its tab. */
  readonly apps: readonly StoredDesign[];
}

const isTabOf = (parts: readonly StoredDesign[], tab: string): boolean => parts.some(({ newest }) => newest.kind === 'tab' && newest.name.toLowerCase() === tab.toLowerCase());
export const tabsIn = (body: JsonObject): string[] => (Array.isArray(body['tabs']) ? body['tabs'].filter((t): t is string => typeof t === 'string') : []);

/** Every design in use that has the object's name somewhere: its parts, and whatever may use it. */
async function designsNaming(ctx: Pick<RunContext, 'db'>, object: string): Promise<StoredDesign[]> {
  const { rows } = await ctx.db.query(
    `SELECT ${DESIGN_COLUMNS} FROM ${DESIGN_TABLES} WHERE d.deleted_at IS NULL
       AND (strpos(lower(d.name), $1) > 0 OR strpos(lower(v.body::text), $1) > 0 OR strpos(lower(a.body::text), $1) > 0)`, [object.toLowerCase()]);
  return rows.map((r) => storedDesign(r as never));
}

/** Throws for an object that never goes: a standard one, a locked one, and one that came with the program. */
export async function refuseFixed(ctx: Pick<RunContext, 'db'>, found: StoredDesign, parts: readonly StoredDesign[]): Promise<void> {
  refuseStandard(found.newest);
  for (const design of [found, ...parts]) refuseLockedParts(design, 'deleted');
  await refuseSeeded(ctx, found.newest, parts.map((p) => p.newest.id));
}

function refuseStandard({ name, label }: Pick<Design, 'name' | 'label'>): void {
  if (!name.toLowerCase().endsWith('__c')) throw new DesignError('INVALID', `"${label}" is a standard object. Only custom objects can be deleted.`);
}

async function refuseSeeded(ctx: Pick<RunContext, 'db'>, { id, label }: Pick<Design, 'id' | 'label'>, partIds: readonly string[]): Promise<void> {
  const { rows } = await ctx.db.query(
    "SELECT 1 FROM crm_design_events WHERE design_id = ANY($1::text[]) AND action = 'created' AND source = 'migration' LIMIT 1", [[id, ...partIds]]);
  if (rows.length > 0) throw new DesignError('INVALID', `"${label}" came with the program, so it can't be deleted.`);
}

/** What goes with the object, and everything outside it that uses it. */
export async function removalOf(ctx: RunContext, deps: WriteDeps, find: UseFinder, { newest: object }: StoredDesign): Promise<Removal> {
  const naming = (await designsNaming(ctx, object.name)).filter(({ newest }) => newest.id !== object.id);
  const parts = naming.filter(({ newest }) => isPartOf(object.name, newest));
  const partIds = new Set([object.id, ...parts.map((p) => p.newest.id)]);
  const apps: StoredDesign[] = [];
  const uses = new Map<string, DesignUse>();
  const add = (use: DesignUse): void => {
    if (!partIds.has(use.id)) uses.set(use.id, { ...use, places: [...new Set([...uses.get(use.id)?.places ?? [], ...use.places])] });
  };

  for (const design of naming) {
    const { newest, active } = design;
    if (partIds.has(newest.id)) continue;
    const isApp = newest.kind === 'app' && [newest, active].some((d) => d && tabsIn(d.body).some((t) => isTabOf(parts, t)));
    if (isApp) apps.push(design);
    const places = [newest, active].flatMap((d) => (d ? placesNaming(object.name, isApp ? { ...d.body, tabs: [] } : d.body) : []));
    if (places.length > 0) add({ id: newest.id, kind: newest.kind, name: newest.name, label: newest.label, places });
  }
  // What points at a part without naming the object: a path through "Related To", a page that opens one of its pages.
  for (const { newest: { kind, name } } of parts) if (kind === 'field' || kind === 'page') for (const use of await find(ctx, { kind, name })) add(use);

  // A formula or a rule that reads across names only the lookup it goes through.
  for (const { kind, name } of [...uses.values()].filter((u) => u.kind === 'field')) {
    for (const use of await find(ctx, { kind, name })) if (use.kind === 'field' || use.kind === 'validationRule') add(use);
  }
  for (const kind of ['reportType', 'report'] as const) {
    for (const { name } of [...uses.values()].filter((u) => u.kind === kind)) {
      for (const use of await find(ctx, { kind, name })) if (use.kind === 'report' || use.kind === 'dashboard') add(use);
    }
  }
  const inOrder = [...uses.values()].sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
  return { parts, apps, uses: [...await withoutHidden(ctx, deps, inOrder), ...await deps.objectHook?.uses(ctx, object.name) ?? []] };
}

const isHidden = (ctx: RunContext, { ownerId }: Pick<Design, 'ownerId'>): boolean => ownerId !== null && ownerId !== ctx.user.id;

export function byKind(ctx: RunContext, parts: readonly Pick<Design, 'kind' | 'label' | 'ownerId'>[]): ObjectRemoval['goes'] {
  const kinds = [...new Set(parts.map((p) => p.kind))].sort((a, b) => kindRank(a) - kindRank(b));
  return kinds.map((kind) => {
    const those = parts.filter((p) => p.kind === kind);
    return { kind, count: those.length, labels: those.filter((p) => !isHidden(ctx, p)).map((p) => p.label).sort((a, b) => a.localeCompare(b)) };
  });
}

/** One line for each kind, so that the history shows one entry that says it all. */
export function changesOf(goes: ObjectRemoval['goes'], change: 'added' | 'removed'): BodyChange[] {
  return goes.map(({ kind, count, labels }) => {
    const hidden = count - labels.length;
    const what = [...labels, ...(hidden > 0 ? [`${hidden} private`] : [])].join(', ');
    const words = kindLabel(kind);
    return { path: `${words.charAt(0).toUpperCase()}${words.slice(1)} (${count})`, kind: change, before: change === 'removed' ? what : null, after: change === 'added' ? what : null };
  });
}

export async function objectRemoval(ctx: RunContext, deps: WriteDeps, find: UseFinder, name: string): Promise<ObjectRemoval> {
  const found = await findDesign(ctx as TxContext, { kind: 'object', name });
  if (!found) throw notFound({ kind: 'object', name });
  const { parts, uses, apps } = await removalOf(ctx, deps, find, found);
  const refused = await refuseFixed(ctx, found, parts).then(() => null, (error: unknown) => {
    if (error instanceof DesignError) return error.message;
    throw error;
  });
  return { refused, uses, goes: byKind(ctx, parts.map((p) => p.newest)), apps: apps.map((a) => a.newest.label) };
}

/** A moment that nothing else in the bin has, for things that are deleted in one go. */
export async function freeMoment(ctx: TxContext): Promise<string> {
  const { rows: [last] } = await ctx.db.query<{ at: string | null }>('SELECT max(deleted_at) AS at FROM crm_designs WHERE deleted_at >= $1', [ctx.now.toISOString()]);
  return new Date(last?.at ? new Date(last.at).getTime() + 1 : ctx.now.getTime()).toISOString();
}

/** Puts an object in the bin with everything that belongs to it. */
export async function removeObject(ctx: TxContext, deps: WriteDeps, find: UseFinder, found: StoredDesign, inUse: (label: string, uses: readonly DesignUse[]) => DesignError): Promise<string> {
  const { newest: object } = found;
  refuseStandard(object);
  const { parts, uses, apps } = await removalOf(ctx, deps, find, found);
  await refuseFixed(ctx, found, parts);
  if (uses.length > 0) throw inUse(object.label, uses);

  for (const app of apps) {
    const { newest } = app;
    await addVersion(ctx, deps, app, {
      label: newest.label, body: { ...newest.body, tabs: tabsIn(newest.body).filter((t) => !isTabOf(parts, t)) }, summary: `Removed the tab of the deleted object ${object.label}`,
      activate: undefined, confirmDataLoss: false, action: 'saved',
    });
  }

  const moment = await freeMoment(ctx);
  await ctx.db.query('UPDATE crm_designs SET deleted_at = $2, deleted_by = $3 WHERE id = ANY($1::text[])', [[object.id, ...parts.map((p) => p.newest.id)], moment, ctx.user.id]);
  await logEvent(ctx, {
    design: object, action: 'deleted', version: object.version, summary: `Deleted the object ${object.label} and everything that belongs to it`, changes: changesOf(byKind(ctx, parts.map((p) => p.newest)), 'removed'),
  });
  await raiseGenerations(ctx, deps, parts.map((p) => p.newest.kind));
  await finishChange(ctx, deps, { id: object.id, kind: 'object', name: object.name, action: 'delete', before: object.body, after: null, confirmDataLoss: false, seeding: false });
  return moment;
}

export async function raiseGenerations(ctx: TxContext, deps: WriteDeps, kinds: readonly DesignKind[]): Promise<void> {
  for (const kind of new Set(kinds)) await raiseGeneration(ctx, deps, kind);
}

/** The designs in the bin that belong to a deleted object: those deleted with it, and those deleted before on their own. */
async function partsInBin(ctx: TxContext, object: BinRow): Promise<{ readonly together: BinRow[]; readonly earlier: BinRow[] }> {
  const { rows } = await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.id <> $1`, [object.id]);
  const parts = rows.filter((r) => isPartOf(object.name, r));
  const isTogether = (row: BinRow): boolean => objectOfDeleted([object], row)?.together === true;
  return { together: parts.filter(isTogether), earlier: parts.filter((r) => !isTogether(r)) };
}

export const partOf = (r: BinRow): Pick<Design, 'kind' | 'label' | 'ownerId'> => ({ kind: r.kind, label: r.label, ownerId: r.owner_id });

/** Brings the object back with everything that was deleted with it. Parts deleted before on their own stay in the bin. */
export async function undeleteObject(ctx: TxContext, deps: WriteDeps, object: BinRow): Promise<Design> {
  const { together } = await partsInBin(ctx, object);
  await logEvent(ctx, {
    design: { ...object, ownerId: null }, action: 'undeleted', version: null, summary: `Undeleted the object ${object.label} and what was deleted with it`, changes: changesOf(byKind(ctx, together.map(partOf)), 'added'),
  });
  return bringBack(ctx, deps, object, together);
}

/** Takes a design and what was deleted with it out of the bin in one go. The answer's note says what is not as it was. */
export async function bringBack(ctx: TxContext, deps: WriteDeps, first: BinRow, together: readonly BinRow[], said: readonly string[] = []): Promise<Design> {
  const all = [first, ...together];
  for (const row of all) {
    if (await findDesign(ctx, row)) throw new DesignError('DUPLICATE', `There is a new ${kindLabel(row.kind)} named "${row.name}". Rename or delete that one first.`);
  }
  await ctx.db.query('UPDATE crm_designs SET deleted_at = NULL, deleted_by = NULL, deleted_with = NULL WHERE id = ANY($1::text[])', [all.map((r) => r.id)]);
  await ctx.db.query('UPDATE crm_designs SET updated_at = $2, updated_by = $3 WHERE id = $1', [first.id, ctx.now.toISOString(), ctx.user.id]);
  await raiseGenerations(ctx, deps, all.map((r) => r.kind));
  for (const row of all.filter((r) => r.kind === 'object')) {
    await finishChange(ctx, deps, { id: row.id, kind: 'object', name: row.name, action: 'undelete', before: null, after: row.body, confirmDataLoss: false, seeding: false });
  }

  const notes = [...said];
  for (const row of together.filter((r) => DROPS_DELETED_FIELDS.includes(r.kind))) {
    const { body, note } = await withoutDeleted(ctx, deps, row);
    if (!note) continue;
    notes.push(`${row.label}: ${note}`);
    row.body = body;
    await addVersion(ctx, deps, (await findDesign(ctx, row))!, { label: row.label, body, summary: note, activate: undefined, confirmDataLoss: false, action: 'saved' });
  }
  for (const { design, gone } of await usingGone(ctx, deps, all)) {
    // Records can't be read with a field or a rule that points nowhere. Anything else can be put right afterwards.
    if (['object', 'field', 'validationRule'].includes(design.kind)) throw new DesignError('INVALID', `The ${kindLabel(design.kind)} "${design.label}" uses something that was deleted since: ${gone}. Bring that back first.`);
    notes.push(`The ${kindLabel(design.kind)} "${design.label}" uses something that was deleted since: ${gone}.`);
  }
  const back = (await findDesign(ctx, first))!.newest;
  return notes.length > 0 ? { ...back, note: notes.join(' ') } : back;
}

/** Erases the object for good, with all its parts in the bin, its records and what hangs on them. `also`: the ids of what is erased in the same go. */
export async function eraseObject(ctx: TxContext, deps: WriteDeps, object: BinRow, also: readonly string[] = []): Promise<void> {
  const { together, earlier } = await partsInBin(ctx, object);
  const others = (await objectsInBin(ctx)).filter((o) => o.id !== object.id && !also.includes(o.id));
  const { rows } = await ctx.db.query<BinRow>(`${BIN_SELECT} AND d.kind = 'field'`);
  for (const field of rows) {
    const holder = objectOfDeleted(others, field);
    if (holder?.together && placesNaming(object.name, field.body).length > 0) {
      throw new DesignError('IN_USE', `The deleted object "${holder.object.label}" has a lookup to "${object.label}" and could never come back without it. Erase or undelete "${holder.object.label}" first.`);
    }
  }
  const parts = [...together, ...earlier];
  // Nothing of the kind gets into the bin. Its records would be gone for good, so this is asked once more.
  refuseStandard(object);
  await refuseSeeded(ctx, object, together.map((r) => r.id));
  await ctx.db.query('DELETE FROM crm_designs WHERE id = ANY($1::text[])', [[object.id, ...parts.map((r) => r.id)]]);
  await logEvent(ctx, { design: { ...object, ownerId: null }, action: 'erased', version: null, summary: `Erased the object ${object.label}, everything that belonged to it and its records`, changes: changesOf(byKind(ctx, parts.map(partOf)), 'removed') });
  await finishChange(ctx, deps, { id: object.id, kind: 'object', name: object.name, action: 'erase', before: object.body, after: null, confirmDataLoss: false, seeding: false });
}
