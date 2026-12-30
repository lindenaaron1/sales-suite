import { SAID } from '../api.js';
import type { Design, DesignRef, JsonObject, RunContext } from '../contracts.js';
import { pageChanges, readPage } from '../page-engine/index.js';
import { activeAfterSave } from './activation.js';
import { refuseGone, refuseNewlyGone, withoutDeleted } from './checks.js';
import { changesInWords, type ChangeWords } from './change-words.js';
import { sameJson, summarize } from './diff.js';
import { brokenLock, parseLockPath } from './locks.js';
import type { StoredDesign } from './snapshots.js';
import { DesignError, type AmendDesign, type DesignAction, type SaveDesign, type SeedDesign, type SeedOptions, type SeedOutcome } from './types.js';
import {
  aDesign, changeDesigns, findDesign, finishChange, insertVersion, logEvent, mustChange, newDesignId, raiseGeneration, refuseLocked, refuseNameInBin, seenBy,
  type TxContext, type WriteDeps,
} from './write.js';

export function checkName(ref: DesignRef): void {
  if (ref.name.trim() !== ref.name || ref.name === '') throw new DesignError('INVALID', 'Give it an API name.');
  // In the Builder's addresses this word stands for something that is not saved yet.
  if (ref.name.slice(ref.name.indexOf('.') + 1) === 'new') throw new DesignError('INVALID', 'The API name "new" is used by the App Builder itself. Choose another one, for example "New".');
  // It stands in the address of the app.
  if (ref.kind === 'app' && !/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(ref.name)) throw new DesignError('INVALID', 'The API name of an app starts with a letter and has only letters, digits and underscores. It has at most 80 characters.');
}

function checkUnlocked(found: StoredDesign, body: JsonObject): void {
  refuseLocked(found.newest);
  const broken = brokenLock(found.newest.body, body, found.lockedParts);
  if (broken) throw new DesignError('LOCKED', `This part of "${found.newest.label}" is locked. ${broken.reason}`);
}

interface NewDesign extends DesignRef {
  readonly label: string;
  readonly body: JsonObject;
  readonly activate: boolean | undefined;
  readonly ownerId: string | null;
  readonly summary: string;
  readonly action: DesignAction;
  readonly seed?: SeedDesign;
}

export async function createDesign(ctx: TxContext, deps: WriteDeps, input: NewDesign): Promise<Design> {
  checkName(input);
  if (input.label.trim() === '') throw new DesignError('INVALID', 'Give it a label.');
  if (!input.seed) {
    await refuseNameInBin(ctx, input);
  }
  const id = newDesignId();
  const now = ctx.now.toISOString();
  const active = activeAfterSave(input.kind, null, 1, input.activate);
  await ctx.db.query(
    `INSERT INTO crm_designs (id, kind, name, label, version, active_version, locked, lock_reason, locked_parts, owner_id, created_at, created_by, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8::jsonb, $9, $10, $11, $10, $11)`,
    [id, input.kind, input.name, input.label, active, input.seed?.locked ?? false, input.seed?.lockReason ?? null,
      JSON.stringify(input.seed?.lockedParts ?? []), input.ownerId, now, ctx.user.id]);
  await insertVersion(ctx, { id, version: 1, label: input.label, body: input.body, summary: input.summary });
  await logEvent(ctx, { design: { ...input, id }, action: input.action, version: 1, summary: input.summary });
  await finishChange(ctx, deps, { id, kind: input.kind, name: input.name, action: 'create', before: null, after: input.body, confirmDataLoss: false, seeding: !!input.seed });
  return (await findDesign(ctx, input))!.newest;
}

interface NewVersion {
  readonly label: string;
  readonly body: JsonObject;
  readonly summary: string | undefined;
  readonly activate: boolean | undefined;
  readonly confirmDataLoss: boolean;
  readonly action: DesignAction;
  readonly seed?: SeedDesign;
}

/** Words for the history only: a page put together so oddly that it can't be described is saved all the same. */
function wordsForPage(before: JsonObject, after: JsonObject, { names }: ChangeWords): readonly string[] {
  try {
    return pageChanges(readPage(before), readPage(after), names);
  } catch {
    return [];
  }
}

export async function addVersion(ctx: TxContext, deps: WriteDeps, found: StoredDesign, input: NewVersion): Promise<Design> {
  const { newest } = found;
  const version = newest.version + 1;
  const words = await changesInWords(ctx.db, newest, newest.body, input.body);
  const { changes } = words;
  const summary = input.summary ?? summarize(changes, newest.label, input.label, newest.kind === 'page' ? wordsForPage(newest.body, input.body, words) : []);
  const active = activeAfterSave(newest.kind, newest.activeVersion, version, input.activate);
  await insertVersion(ctx, { id: newest.id, version, label: input.label, body: input.body, summary });
  await ctx.db.query(
    'UPDATE crm_designs SET label = $2, version = $3, active_version = $4, updated_at = $5, updated_by = $6 WHERE id = $1',
    [newest.id, input.label, version, active, ctx.now.toISOString(), ctx.user.id]);
  if (input.seed) await writeLock(ctx, newest.id, input.seed);
  await logEvent(ctx, { design: { ...newest, label: input.label }, action: input.action, version, summary, changes });
  // Schedules and paths ask the history since when an automation is on.
  if (newest.kind === 'flow' && newest.activeVersion === null && active !== null) await logEvent(ctx, { design: { ...newest, label: input.label }, action: 'activated', version, summary: `Activated version ${version}` });
  await finishChange(ctx, deps, {
    id: newest.id, kind: newest.kind, name: newest.name, action: 'update', before: newest.body, after: input.body,
    confirmDataLoss: input.confirmDataLoss, seeding: !!input.seed,
  });
  return seenBy(ctx.user, deps, (await findDesign(ctx, newest))!).newest;
}

export function saveDesign<B>(ctx: RunContext, deps: WriteDeps, input: SaveDesign<B>): Promise<Design<B>> {
  const body = input.body as JsonObject;
  return changeDesigns(ctx, async (tx) => {
    const found = await findDesign(tx, input);
    if (input.baseVersion === null) {
      if (found) throw new DesignError('DUPLICATE', `There is already ${aDesign(input.kind)} named "${input.name}".`);
      return createDesign(tx, deps, {
        kind: input.kind, name: input.name, label: input.label, body, activate: input.activate, ownerId: input.ownerId ?? null,
        summary: input.summary ?? `Created ${input.label}`, action: 'created',
      });
    }
    const current = await mustChange(tx, deps, input);
    const { newest } = current;
    if (newest.version !== input.baseVersion) {
      throw new DesignError('STALE',
        `You were editing version ${input.baseVersion} of "${newest.label}", but version ${newest.version} was saved in the meantime. ${SAID.stale}`,
        { currentVersion: newest.version });
    }
    checkUnlocked(current, body);
    const nothingNew = newest.label === input.label && sameJson(newest.body, body)
      && activeAfterSave(input.kind, newest.activeVersion, newest.version, input.activate) === newest.activeVersion;
    if (nothingNew) return newest;
    const saved = await addVersion(tx, deps, current, {
      label: input.label, body, summary: input.summary, activate: input.activate, confirmDataLoss: input.confirmDataLoss ?? false, action: 'saved',
    });
    // An automation may be saved with mistakes in it; it can't be activated with them.
    if (input.kind !== 'flow') await refuseNewlyGone(tx, deps, newest, saved);
    return saved;
  }) as Promise<Design<B>>;
}

/** Both versions are read once it is this change's turn, so an activation at the same moment isn't undone. */
export function amendDesign(ctx: RunContext, deps: WriteDeps, ref: DesignRef, { baseVersion, summary, change }: AmendDesign): Promise<Design> {
  return changeDesigns(ctx, async (tx) => {
    const { newest, active } = await mustChange(tx, deps, ref);
    const put = ({ kind, name, label, body }: Design, version: number, activate: boolean): Promise<Design> =>
      saveDesign(tx, deps, { kind, name, label, body: change(body), baseVersion: version, summary, ...(activate && { activate }) });
    const saved = await put(active ?? newest, baseVersion, active !== null);
    return active === null || active === newest ? saved : put(newest, saved.version, false);
  });
}

export async function restoreVersion(ctx: RunContext, deps: WriteDeps, ref: DesignRef, version: number, confirmDataLoss: boolean): Promise<Design> {
  return changeDesigns(ctx, async (tx) => {
    const found = await mustChange(tx, deps, ref);
    const { rows } = await tx.db.query<{ label: string; body: JsonObject }>(
      'SELECT label, body FROM crm_design_versions WHERE design_id = $1 AND version = $2', [found.newest.id, version]);
    const old = rows[0];
    if (!old) throw new DesignError('NOT_FOUND', `"${found.newest.label}" has no version ${version}.`);
    const { body, note } = await withoutDeleted(tx, deps, { ...found.newest, body: old.body });
    checkUnlocked(found, body);
    const restored = await addVersion(tx, deps, found, {
      label: old.label, body, summary: `Restored version ${version}${note ? `. ${note}` : ''}`, activate: undefined, confirmDataLoss, action: 'restored',
    });
    // After the change, because from then on this transaction reads every design afresh.
    await refuseGone(tx, deps, restored);
    return note ? { ...restored, note } : restored;
  });
}

export async function setActive(ctx: RunContext, deps: WriteDeps, ref: DesignRef, version: number | null | undefined): Promise<Design> {
  return changeDesigns(ctx, async (tx) => {
    const found = await mustChange(tx, deps, ref);
    const { newest, active } = found;
    refuseLocked(newest);
    const target = version === undefined ? newest.version : version;
    if (target === newest.activeVersion) return newest;
    const { rows } = await tx.db.query<{ body: JsonObject }>(
      'SELECT body FROM crm_design_versions WHERE design_id = $1 AND version = $2', [newest.id, target]);
    if (target !== null && !rows[0]) throw new DesignError('NOT_FOUND', `"${newest.label}" has no version ${target}.`);
    // Switching the design off would switch its locked parts off with it.
    const locked = target === null ? found.lockedParts[0] : brokenLock((active ?? newest).body, rows[0]!.body, found.lockedParts);
    if (locked) throw new DesignError('LOCKED', `"${newest.label}" can't be changed this way. ${locked.reason}`);
    await tx.db.query('UPDATE crm_designs SET active_version = $2, updated_at = $3, updated_by = $4 WHERE id = $1',
      [newest.id, target, ctx.now.toISOString(), ctx.user.id]);
    await logEvent(tx, {
      design: newest, action: target === null ? 'deactivated' : 'activated', version: target ?? newest.activeVersion,
      summary: target === null ? 'Deactivated' : `Activated version ${target}`,
      changes: target === null || !active ? [] : (await changesInWords(tx.db, newest, active.body, rows[0]!.body)).changes,
    });
    await finishChange(tx, deps, { id: newest.id, kind: ref.kind, name: newest.name, action: 'update', before: newest.body, after: newest.body, confirmDataLoss: false, seeding: false });
    if (target !== null && target !== newest.version) await refuseGone(tx, deps, { ...newest, body: rows[0]!.body });
    return seenBy(ctx.user, deps, (await findDesign(tx, newest))!).newest;
  });
}

/** Objects before fields, and both before everything that shows them. */
function seedRank(design: SeedDesign): number {
  const first = ['globalValueSet', 'object', 'field'].indexOf(design.kind);
  return first < 0 ? 3 : first;
}

/** Every name a design ever had, also after it was erased: `listView lead.all`. */
async function namesEverUsed(ctx: TxContext): Promise<ReadonlySet<string>> {
  const { rows } = await ctx.db.query<{ kind: string; name: string }>('SELECT DISTINCT kind, lower(name) AS name FROM crm_design_events');
  return new Set(rows.map((r) => `${r.kind} ${r.name}`));
}

function sameLock({ newest, lockedParts }: StoredDesign, seed: SeedDesign): boolean {
  return newest.locked === (seed.locked ?? false) && newest.lockReason === (seed.lockReason ?? null) && sameJson(lockedParts as never, (seed.lockedParts ?? []) as never);
}

async function writeLock(ctx: TxContext, id: string, seed: SeedDesign): Promise<void> {
  await ctx.db.query('UPDATE crm_designs SET locked = $2, lock_reason = $3, locked_parts = $4::jsonb WHERE id = $1',
    [id, seed.locked ?? false, seed.lockReason ?? null, JSON.stringify(seed.lockedParts ?? [])]);
}

export function seedDesigns(ctx: RunContext, deps: WriteDeps, designs: readonly SeedDesign[], options: SeedOptions): Promise<SeedOutcome> {
  for (const design of designs) for (const part of design.lockedParts ?? []) parseLockPath(part.path);
  const ordered = [...designs].sort((a, b) => seedRank(a) - seedRank(b));
  return changeDesigns(ctx, async (tx) => {
    let [written, kept] = [0, 0];
    const deleted: string[] = [];
    const used = await namesEverUsed(tx);
    for (const seed of ordered) {
      const found = await findDesign(tx, seed);
      if (!found && used.has(`${seed.kind} ${seed.name.toLowerCase()}`)) {
        deleted.push(`${seed.kind} ${seed.name}`);
        continue;
      }
      const lockIsSame = found !== null && sameLock(found, seed);
      const same = found && found.newest.label === seed.label && sameJson(found.newest.body, seed.body) && lockIsSame;
      if (found && (options.existing === 'keep' || same)) {
        kept++;
        // What is locked belongs to the build, whoever wrote the rest.
        if (!lockIsSame) {
          await writeLock(tx, found.newest.id, seed);
          await raiseGeneration(tx, deps, seed.kind);
        }
        continue;
      }
      written++;
      const summary = seed.summary ?? 'Came with Sales Suite';
      const activate = seed.active ?? true;
      if (found) {
        await addVersion(tx, deps, found, { label: seed.label, body: seed.body, summary, activate, confirmDataLoss: false, action: 'saved', seed });
      } else {
        await createDesign(tx, deps, { kind: seed.kind, name: seed.name, label: seed.label, body: seed.body, activate, ownerId: seed.ownerId ?? null, summary, action: 'created', seed });
      }
    }
    // Also when nothing was written: the tables may be missing in a database that got its designs another way.
    await deps.applier?.afterSeed?.(tx);
    return { written, kept, deleted };
  });
}

