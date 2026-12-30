import { randomBytes } from 'node:crypto';
import type { Design, DesignKind, DesignRef, JsonObject, RunContext, UserContext } from '../contracts.js';
import { inTransaction, type DatabaseTx } from '../db/database.js';
import type { FolderLevel } from '../folders-api.js';
import { folderKind, IN_FOLDERS, isFolder, levelOf, reachable, reaches, runsAsAnother, type Reachable } from './folder-access.js';
import { refuseObjectInBin } from './object-parts.js';
import { DESIGN_COLUMNS, DESIGN_TABLES, storedDesign, type DesignSnapshots, type StoredDesign } from './snapshots.js';
import { referencesOf, referenceSteps } from './references.js';
import { DROPS_DELETED_FIELDS } from './take-off.js';
import { DesignError, type AppliedChange, type BodyChange, type DesignAction, type DesignApplier, type DesignUse, type FieldResolver, type ObjectHook } from './types.js';

/** Design changes take turns, so that two people saving at once cannot both start from the same version. */
const LOCK = 4_015_501;

export type TxContext = RunContext & { readonly db: DatabaseTx };

export interface WriteDeps {
  readonly snapshots: DesignSnapshots;
  readonly applier: DesignApplier | null;
  readonly resolveField: FieldResolver | null;
  readonly managesReports: (user: UserContext) => boolean;
  readonly opensFor: (user: UserContext, design: DesignRef) => boolean;
  readonly objectHook: ObjectHook | null;
  readonly mayChange: MayChange;
}
/** Why whoever asks may not change this design in any way, in a sentence for them; null when they may. For designs that decide more than how the program looks. */
export type MayChange = (user: UserContext, design: DesignRef) => string | null;

export function kindLabel(kind: DesignKind): string {
  return kind === 'flow' ? 'automation' : kind.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);
}
/** "an automation", "a page". */
export const aDesign = (kind: DesignKind): string => (/^[aeiou]/.test(kindLabel(kind)) ? `an ${kindLabel(kind)}` : `a ${kindLabel(kind)}`);

export function changeDesigns<T>(ctx: RunContext, work: (ctx: TxContext) => Promise<T>): Promise<T> {
  return inTransaction(ctx.db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    return work({ ...ctx, db: tx });
  }, { repeatable: true });
}

/** Keeps every design as it is until this transaction ends. False while somebody is changing one: waiting for them could make both wait for each other. */
export async function holdDesigns({ db }: Pick<RunContext, 'db'>): Promise<boolean> {
  return (await db.query<{ got: boolean }>('SELECT pg_try_advisory_xact_lock_shared($1) AS got', [LOCK])).rows[0]!.got;
}

/** The design as this transaction sees it. */
export async function findDesign(ctx: TxContext, ref: DesignRef): Promise<StoredDesign | null> {
  const { rows } = await ctx.db.query(
    `SELECT ${DESIGN_COLUMNS} FROM ${DESIGN_TABLES} WHERE d.kind = $1 AND lower(d.name) = lower($2) AND d.deleted_at IS NULL`, [ref.kind, ref.name]);
  return rows[0] ? storedDesign(rows[0] as never) : null;
}

/** As the person sees it: a locked design that is open to them has no lock. Locked parts stay locked. */
export function seenBy(user: UserContext, { opensFor }: WriteDeps, found: StoredDesign): StoredDesign {
  if (!found.newest.locked || !opensFor(user, found.newest)) return found;
  const open = (design: Design): Design => ({ ...design, locked: false, lockReason: null });
  const newest = open(found.newest);
  return { ...found, newest, active: found.active === found.newest ? newest : found.active && open(found.active) };
}

/** What the person may do with a design, with its folder as this transaction sees it. */
export const levelIn = (ctx: TxContext, { managesReports }: WriteDeps, design: Reachable): Promise<FolderLevel | null> =>
  levelOf(ctx, design, { managesReports, folder: (kind, name) => findDesign(ctx, { kind, name }) });

/** A folder itself is changed by those who manage it. */
export const levelToChange = (kind: DesignKind): FolderLevel => (isFolder(kind) ? 'manage' : 'edit');

export function notAllowed({ kind, label }: Pick<Design, 'kind' | 'label'>): DesignError {
  return new DesignError('NOT_ALLOWED', isFolder(kind) ? `Only people who manage the folder "${label}" can change it.` : `The folder of "${label}" is shared with you only to view.`);
}

export async function mustFind(ctx: TxContext, deps: WriteDeps, ref: DesignRef): Promise<StoredDesign> {
  const found = await findDesign(ctx, ref);
  if (!found || await levelIn(ctx, deps, reachable(found)) === null) throw notFound(ref);
  return seenBy(ctx.user, deps, found);
}

/** The same for a design that is about to be changed. */
export async function mustChange(ctx: TxContext, deps: WriteDeps, ref: DesignRef): Promise<StoredDesign> {
  const found = await mustFind(ctx, deps, ref);
  if (!reaches(await levelIn(ctx, deps, reachable(found)), levelToChange(ref.kind))) throw notAllowed(found.newest);
  return found;
}

/** Reports and dashboards can be as well, in their folders. */
const CAN_BE_PRIVATE: readonly DesignKind[] = ['listView', 'emailTemplate'];

/** What the program keeps beside the designs that goes by this field. */
export async function usesBeside(ctx: RunContext, { objectHook }: WriteDeps, field: string): Promise<readonly DesignUse[]> {
  const [object = '', name = ''] = field.split('.');
  return await objectHook?.fieldUses?.(ctx, { object, name }) ?? [];
}

/** Of a use in something the person may not open, only that there is one: it has no name then. */
export function withoutHidden(ctx: RunContext, deps: WriteDeps, uses: readonly DesignUse[]): Promise<DesignUse[]> {
  return Promise.all(uses.map(async (use) => {
    const inFolder = IN_FOLDERS.includes(use.kind);
    if (!inFolder && !CAN_BE_PRIVATE.includes(use.kind)) return use;
    const found = await findDesign(ctx as TxContext, use);
    if (!found || await levelIn(ctx as TxContext, deps, reachable(found)) !== null) return use;
    if (!inFolder && found.newest.ownerId) return { ...use, name: '', label: `A private ${kindLabel(use.kind)} of another person`, ownerId: found.newest.ownerId };
    return { ...use, name: '', label: `A ${kindLabel(use.kind)} you can't open`, places: [] };
  }));
}

/**
 * The uses of a field, each with whether it lets the field go: a layout does, and so do the columns of a
 * list view that only somebody else can change.
 */
export function withLettingGo(ctx: RunContext, uses: readonly DesignUse[]): Promise<DesignUse[]> {
  return Promise.all(uses.map(async (use) => {
    if (DROPS_DELETED_FIELDS.includes(use.kind)) return { ...use, letsGo: true };
    if (use.kind !== 'listView' || use.places.some((p) => p.startsWith('Filters'))) return use;
    const owner = (await findDesign(ctx as TxContext, use))?.newest.ownerId;
    return owner && owner !== ctx.user.id ? { ...use, letsGo: true } : use;
  }));
}

export async function refuseNameInBin(ctx: TxContext, design: DesignRef & { readonly body: JsonObject }): Promise<void> {
  const { kind, name } = design;
  await refuseObjectInBin(ctx, design);
  if (!isFolder(kind)) return;
  // What still lies in the bin would open to whoever makes a new folder of the same name.
  const { rows } = await ctx.db.query(
    `SELECT 1 FROM crm_designs d JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version
     WHERE d.deleted_at IS NOT NULL AND ((d.kind = $1 AND lower(d.name) = lower($2)) OR (d.kind = $3 AND lower(coalesce(v.body->>'folder', v.body->>'folderName')) = lower($2))) LIMIT 1`,
    [kind, name, kind === 'reportFolder' ? 'report' : 'dashboard']);
  if (rows.length > 0) throw new DesignError('DUPLICATE', `A deleted ${kindLabel(kind)} named "${name}", or something that was in it, is still in the bin. Give this one another API name.`);
}

/** Whether the person may leave a report or a dashboard as it is now: in this folder, with these reports, seen through these eyes. */
async function checkPlace(ctx: TxContext, deps: WriteDeps, { kind, name, before, after, action }: AppliedChange): Promise<void> {
  if (folderKind(kind) === null || (action !== 'create' && action !== 'update' && action !== 'undelete')) return;
  if (ctx.source === 'job' || ctx.source === 'migration' || deps.managesReports(ctx.user)) return;
  const design = (await findDesign(ctx, { kind, name }))!;
  if (!reaches(await levelIn(ctx, deps, reachable(design)), 'edit')) {
    throw new DesignError('NOT_ALLOWED', `You can't put "${design.newest.label}" in this folder. Choose one that is shared with you to edit.`);
  }
  if (kind !== 'dashboard' || after === null || before === after) return;
  if (runsAsAnother(ctx.user, after)) {
    throw new DesignError('NOT_ALLOWED', 'This dashboard shows what another person sees, and only the owner can save it that way. In its properties, choose "Me" or "The dashboard viewer" under "View Dashboard As", or save a copy.');
  }
  // Its widgets are worked out with the rights of whoever it runs as, so a name typed in here must not open a report.
  const known = new Set(before === null ? [] : reportsIn(name, before));
  for (const report of reportsIn(name, after).filter((r) => !known.has(r))) {
    const found = await findDesign(ctx, { kind: 'report', name: report });
    if (found && await levelIn(ctx, deps, reachable(found)) === null) throw notFound({ kind: 'report', name: report });
  }
}
const reportsIn = (name: string, body: JsonObject): string[] => referencesOf('dashboard', name, body).filter((r) => r.kind === 'report').map((r) => r.path);

export function notFound(ref: DesignRef): DesignError {
  return new DesignError('NOT_FOUND', `There is no ${kindLabel(ref.kind)} named "${ref.name}".`);
}

export function refuseLocked(design: Design): void {
  if (design.locked) throw new DesignError('LOCKED', `"${design.label}" is locked. ${design.lockReason ?? ''}`.trim());
}

/** For changes that would switch off or remove the locked parts together with the rest. */
export function refuseLockedParts(found: StoredDesign, what: string): void {
  refuseLocked(found.newest);
  const part = found.lockedParts[0];
  if (!part) return;
  const { kind, label } = found.newest;
  // The reason of a field or a value set says by itself that the program needs it.
  throw new DesignError('LOCKED', kind === 'field' || kind === 'globalValueSet' ? `"${label}" can't be ${what}. ${part.reason}` : `"${label}" has locked parts, so it can't be ${what}. ${part.reason}`);
}

export async function insertVersion(ctx: TxContext, design: { id: string; version: number; label: string; body: JsonObject; summary: string }): Promise<void> {
  await ctx.db.query(
    `INSERT INTO crm_design_versions (design_id, version, label, body, summary, saved_at, saved_by) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [design.id, design.version, design.label, JSON.stringify(design.body), design.summary, ctx.now.toISOString(), ctx.user.id]);
}

export function newDesignId(): string {
  return `d${randomBytes(12).toString('hex')}`;
}

export interface EventInput {
  readonly design: Pick<Design, 'id' | 'kind' | 'name' | 'label' | 'ownerId'>;
  readonly action: DesignAction;
  readonly version: number | null;
  readonly summary: string;
  readonly changes?: readonly BodyChange[];
}

export async function logEvent(ctx: TxContext, { design, action, version, summary, changes = [] }: EventInput): Promise<void> {
  await ctx.db.query(
    `INSERT INTO crm_design_events (design_id, kind, name, label, action, version, summary, changes, at, by_id, source, owner_id, through)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13)`,
    [design.id, design.kind, design.name, design.label, action, version, summary, JSON.stringify(changes), ctx.now.toISOString(),
      ctx.user.id, ctx.source, design.ownerId, ctx.user.through ?? null]);
}

/** Rewrites what the design mentions, from its newest and its active version. */
export async function writeReferences(ctx: TxContext, id: string): Promise<void> {
  const { rows } = await ctx.db.query(`SELECT ${DESIGN_COLUMNS} FROM ${DESIGN_TABLES} WHERE d.id = $1`, [id]);
  const { newest, active } = storedDesign(rows[0] as never);
  const bodies = active && active !== newest ? [newest.body, active.body] : [newest.body];
  const seen = new Set<string>();
  const refs = bodies.flatMap((body) => referenceSteps(newest.kind, newest.name, body)).filter((ref) => {
    const key = JSON.stringify(ref);
    return !seen.has(key) && seen.add(key);
  });
  await ctx.db.query('DELETE FROM crm_design_refs WHERE design_id = $1', [id]);
  if (refs.length === 0) return;
  await ctx.db.query(
    `INSERT INTO crm_design_refs (design_id, target_kind, object, path, leaf, place)
     SELECT $1, kind, object, path, leaf, place FROM jsonb_to_recordset($2::jsonb) AS r(kind text, object text, path text, leaf text, place text)`,
    [id, JSON.stringify(refs)]);
}

/** Tells every running server that the designs of a kind changed. */
export async function raiseGeneration(ctx: TxContext, deps: WriteDeps, kind: DesignKind): Promise<void> {
  await ctx.db.query(
    `INSERT INTO crm_design_state (kind, generation) VALUES ($1, nextval('crm_design_generation_seq'))
     ON CONFLICT (kind) DO UPDATE SET generation = EXCLUDED.generation`, [kind]);
  deps.snapshots.noteChange(ctx.db);
}

/** The end of every change: mentions, the kind's number, then what the change does to stored data. */
export async function finishChange(ctx: TxContext, deps: WriteDeps, change: AppliedChange): Promise<void> {
  const refused = change.seeding ? null : deps.mayChange(ctx.user, change) ?? (change.oldName === undefined ? null : deps.mayChange(ctx.user, { kind: change.kind, name: change.oldName }));
  if (refused !== null) throw new DesignError('NOT_ALLOWED', refused);
  if (!change.seeding) await checkPlace(ctx, deps, change);
  if (change.action !== 'erase' && change.action !== 'delete') await writeReferences(ctx, change.id);
  await raiseGeneration(ctx, deps, change.kind);
  if (deps.applier?.kinds.includes(change.kind)) await deps.applier.apply(ctx, change);
}
