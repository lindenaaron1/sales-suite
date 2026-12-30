import type { Design, DesignKind, DesignRef, JsonObject, RunContext, UserContext } from '../contracts.js';
import { appRemoval, removeApp } from './app-bin.js';
import { appOwners } from './app-owners.js';
import { deletedAppOf, deletedObjectOf, eraseDesign, inUse, listBin, purgeBin, removeDesign, undeleteDesign } from './bin.js';
import { sameJson } from './diff.js';
import { brokenLock } from './locks.js';
import { IN_FOLDERS, levelOf, reachable, reaches, type Reachable } from './folder-access.js';
import { objectRemoval } from './object-bin.js';
import { NAMED_AFTER_OBJECT, objectOf } from './references.js';
import { baseOfReport } from './report-objects.js';
import { addVersion, amendDesign, checkName, createDesign, restoreVersion, saveDesign, seedDesigns, setActive } from './save.js';
import { DesignSnapshots, type StoredDesign } from './snapshots.js';
import { withoutField } from './take-off.js';
import { takeOut } from './take-out.js';
import { DesignError, type DesignApplier, type DesignEvent, type DesignStore, type DesignUse, type FieldResolver, type ListFilter, type ObjectHook } from './types.js';
import { mentionFinder, useFinder } from './where-used.js';
import {
  aDesign, changeDesigns, findDesign, finishChange, insertVersion, levelIn, levelToChange, logEvent, mustChange, mustFind, refuseLocked, refuseLockedParts, refuseNameInBin, seenBy, usesBeside, withLettingGo, withoutHidden, type TxContext, type WriteDeps,
  type MayChange,
} from './write.js';

export interface DesignStoreOptions {
  readonly applier?: DesignApplier;
  readonly resolveField?: FieldResolver;
  readonly snapshots?: DesignSnapshots;
  /** Who manages every folder of reports and dashboards, and may have a dashboard run as somebody else. Everybody when absent. */
  readonly managesReports?: (user: UserContext) => boolean;
  /** Who may change a design that is locked for everybody else. Nobody when absent. */
  readonly opensFor?: (user: UserContext, design: DesignRef) => boolean;
  readonly mayChange?: MayChange;
  readonly objectHook?: ObjectHook;
}

/** How long a server may use its copies before asking whether another server changed a design. */
export const DESIGN_CHECK_MS = 1000;

export function createDesignStore(options: DesignStoreOptions = {}): DesignStore {
  const snapshots = options.snapshots ?? new DesignSnapshots(DESIGN_CHECK_MS);
  const deps: WriteDeps = {
    snapshots, applier: options.applier ?? null, resolveField: options.resolveField ?? null, managesReports: options.managesReports ?? (() => true), opensFor: options.opensFor ?? (() => false), objectHook: options.objectHook ?? null, mayChange: options.mayChange ?? (() => null),
  };
  const whereUsed = useFinder(options.resolveField ?? null);
  const mentions = mentionFinder(options.resolveField ?? null);
  const levelFor = (ctx: RunContext, design: Reachable) => levelOf(ctx, design, {
    managesReports: deps.managesReports, folder: async (kind, name) => (await snapshots.kind(ctx.db, kind)).get(name.toLowerCase()) ?? null,
  });

  const read = async (ctx: RunContext, ref: DesignRef): Promise<StoredDesign | null> => {
    const found = (await snapshots.kind(ctx.db, ref.kind)).get(ref.name.toLowerCase());
    return found && await levelFor(ctx, reachable(found)) !== null ? seenBy(ctx.user, deps, found) : null;
  };
  /** Fields, layouts and the like have their object in front of their name; a page, a report or an automation says it inside. */
  const ofObject = async (ctx: RunContext, object: string): Promise<(design: StoredDesign) => boolean> => {
    const types = await snapshots.kind(ctx.db, 'reportType');
    return ({ newest: { kind, name, body } }) => {
      if (NAMED_AFTER_OBJECT.has(kind)) return name.toLowerCase().startsWith(`${object}.`);
      const start = body['start'] as JsonObject | null | undefined;
      const about = kind === 'report' ? baseOfReport(body, (type) => types.get(type.toLowerCase())?.newest.body ?? null)
        : kind === 'flow' ? start?.['object'] : kind === 'pageAssignment' ? body['pageOrSobjectType'] : objectOf(kind, name, body);
      return typeof about === 'string' && about.toLowerCase() === object;
    };
  };
  const listOf = async (ctx: RunContext, filter: ListFilter): Promise<StoredDesign[]> => {
    const isOf = filter.object ? await ofObject(ctx, filter.object.toLowerCase()) : () => true;
    const all = [...await snapshots.kind(ctx.db, filter.kind)].filter(([, d]) => isOf(d)).map(([, d]) => d);
    const levels = await Promise.all(all.map((d) => levelFor(ctx, reachable(d))));
    return all.filter((_, i) => levels[i] !== null).map((d) => seenBy(ctx.user, deps, d)).sort((a, b) => a.newest.label.localeCompare(b.newest.label, 'en', { sensitivity: 'base' }));
  };
  /** The ids of the reports, dashboards and folders this person may see, also deleted ones; null for all. */
  const openInFolders = async (ctx: RunContext): Promise<string[] | null> => {
    if (deps.managesReports(ctx.user)) return null;
    const { rows } = await ctx.db.query<{ id: string; kind: DesignKind; owner_id: string | null; created_by: string; body: JsonObject }>(
      `SELECT d.id, d.kind, d.owner_id, d.created_by, v.body FROM crm_designs d JOIN crm_design_versions v ON v.design_id = d.id AND v.version = d.version WHERE d.kind = ANY($1)`, [IN_FOLDERS]);
    const levels = await Promise.all(rows.map((r) => levelFor(ctx, { kind: r.kind, ownerId: r.owner_id, createdBy: r.created_by, body: r.body })));
    return rows.filter((_, i) => levels[i] !== null).map((r) => r.id);
  };
  const versionsOf = async (ctx: RunContext, ref: DesignRef, version: number | null) => {
    const found = await read(ctx, ref);
    if (!found) return [];
    const { rows } = await ctx.db.query<{ version: number; label: string; saved_at: string; saved_by: string; summary: string; body?: JsonObject }>(
      `SELECT version, label, saved_at, saved_by, summary${version === null ? '' : ', body'} FROM crm_design_versions
       WHERE design_id = $1 AND ($2::int IS NULL OR version = $2) ORDER BY version DESC`, [found.newest.id, version]);
    return rows.map((r) => ({ version: r.version, label: r.label, savedAt: r.saved_at, savedBy: r.saved_by, summary: r.summary, body: r.body }));
  };

  const store: DesignStore = {
    get: async (ctx, ref) => (await read(ctx, ref))?.newest as never ?? null,
    getActive: async (ctx, ref) => (await read(ctx, ref))?.active as never ?? null,
    list: async (ctx, filter) => (await listOf(ctx, filter)).map((d) => d.newest) as never,
    listActive: async (ctx, filter) => (await listOf(ctx, filter)).flatMap((d) => d.active ?? []) as never,
    level: async (ctx, ref) => {
      const found = await read(ctx, ref);
      return found && levelFor(ctx, reachable(found));
    },
    lockedParts: async (ctx, ref) => (await read(ctx, ref))?.lockedParts ?? [],
    versions: async (ctx, ref) => (await versionsOf(ctx, ref, null)).map(({ body: _, ...rest }) => rest),
    version: async (ctx, ref, version) => (await versionsOf(ctx, ref, version))[0] as never ?? null,
    generation: async (ctx, kinds) => {
      const numbers = await snapshots.generations(ctx.db);
      return Math.max(0, ...[...numbers].filter(([kind]) => !kinds || kinds.includes(kind)).map(([, n]) => n));
    },

    save: (ctx, input) => saveDesign(ctx, deps, input),
    amend: (ctx, ref, input) => amendDesign(ctx, deps, ref, input),
    seed: (ctx, designs, seedOptions) => seedDesigns(ctx, deps, designs, seedOptions),
    activate: (ctx, ref, version) => setActive(ctx, deps, ref, version),
    deactivate: (ctx, ref) => setActive(ctx, deps, ref, null),
    restore: (ctx, ref, version, saveOptions) => restoreVersion(ctx, deps, ref, version, saveOptions?.confirmDataLoss ?? false),
    whereUsed: async (ctx, target) => {
      const uses = await whereUsed(ctx, target);
      return target.kind === 'field' ? [...await withoutHidden(ctx, deps, await withLettingGo(ctx, uses)), ...await usesBeside(ctx, deps, target.name)] : withoutHidden(ctx, deps, uses);
    },

    withoutUse: async (ctx, target, ref) => {
      const found = await read(ctx, ref);
      if (!found) return { why: 'It is not there any more.' };
      const { newest } = found;
      if (newest.locked) return { why: newest.lockReason ?? 'It is locked.' };
      if (!reaches(await levelFor(ctx, reachable(found)), levelToChange(newest.kind))) return { why: 'It is shared with you only to view.' };
      if (newest.activeVersion !== null && newest.activeVersion !== newest.version) return { why: 'Its newest version is not the active one. Open it and decide which one people get.' };
      const last = target.name.split('.').at(-1)!.toLowerCase();
      // A lookup is written without its ending in a path: `Owner.Name`, `Zone__r.Name`.
      const hint = target.kind === 'field' ? last.replace(/__c$|(?<=.)id$/, '') : last;
      const out = await takeOut(newest.kind, newest.body, (body) => mentions(ctx, target, { kind: newest.kind, name: newest.name, body }), hint, target);
      const broken = out.body && brokenLock(newest.body, out.body, found.lockedParts);
      return broken ? { why: `This part is locked. ${broken.reason}` } : out;
    },

    rename: (ctx, ref, to) => changeDesigns(ctx, async (tx) => {
      const found = await mustChange(tx, deps, ref);
      const { newest } = found;
      const [name, label] = [to.name ?? newest.name, to.label ?? newest.label];
      if (to.pluralLabel !== undefined && ref.kind !== 'object') throw new DesignError('INVALID', 'Only an object has a plural label.');
      // A new label touches no locked part of a field or a value set.
      if (name === newest.name && (ref.kind === 'field' || ref.kind === 'globalValueSet')) refuseLocked(newest);
      else refuseLockedParts(found, 'renamed');
      if (name !== newest.name) {
        checkName({ kind: ref.kind, name });
        const other = await findDesign(tx, { kind: ref.kind, name });
        if (other && other.newest.id !== newest.id) throw new DesignError('DUPLICATE', `There is already ${aDesign(ref.kind)} named "${name}".`);
        await refuseNameInBin(tx, { kind: ref.kind, name, body: newest.body });
        const uses = await withoutHidden(tx, deps, await whereUsed(tx, newest));
        if (uses.length > 0) throw new DesignError('IN_USE', inUse(newest.label, uses).message.replace("can't be deleted", "can't get another API name"), { references: uses });
      }
      if (name === newest.name && label === newest.label && (to.pluralLabel ?? newest.body['pluralLabel']) === newest.body['pluralLabel']) return newest;
      // A version of its own, so that a tab opened before it can't save the old name back.
      const version = newest.version + 1;
      const summary = `Renamed "${newest.label}" to "${label}"`;
      const body = labelled(newest, label, to.pluralLabel);
      await insertVersion(tx, { id: newest.id, version, label, body, summary });
      await tx.db.query(
        'UPDATE crm_designs SET name = $2, label = $3, version = $4, active_version = $5, updated_at = $6, updated_by = $7 WHERE id = $1',
        [newest.id, name, label, version, newest.activeVersion === newest.version ? version : newest.activeVersion, ctx.now.toISOString(), ctx.user.id]);
      await logEvent(tx, {
        design: { ...newest, name, label }, action: 'renamed', version, summary,
        changes: ([['API name', newest.name, name], ['Label', newest.label, label]] as const).filter(([, b, a]) => a !== b)
          .map(([path, before, after]) => ({ path, kind: 'changed' as const, before, after })),
      });
      await finishChange(tx, deps, { id: newest.id, kind: ref.kind, name, oldName: newest.name, action: 'rename', before: newest.body, after: body, confirmDataLoss: false, seeding: false });
      return seenBy(ctx.user, deps, (await findDesign(tx, { kind: ref.kind, name }))!).newest;
    }),

    share: (ctx, ref, ownerId) => changeDesigns(ctx, async (tx) => {
      const found = await mustChange(tx, deps, ref);
      refuseLockedParts(found, 'made private');
      const { newest } = found;
      if (newest.ownerId === ownerId) return newest;
      // Nobody else sees it any more afterwards, so this takes more than changing it.
      if (ownerId !== null && IN_FOLDERS.includes(ref.kind) && found.createdBy !== ctx.user.id && !reaches(await levelIn(tx, deps, reachable(found)), 'manage')) {
        throw new DesignError('NOT_ALLOWED', `Only the person who made "${newest.label}" and people who manage its folder can make it private.`);
      }
      await tx.db.query('UPDATE crm_designs SET owner_id = $2, updated_at = $3, updated_by = $4 WHERE id = $1', [newest.id, ownerId, ctx.now.toISOString(), ctx.user.id]);
      await logEvent(tx, { design: { ...newest, ownerId }, action: 'shared', version: newest.version, summary: ownerId === null ? 'Shared with everyone' : 'Made private' });
      await finishChange(tx, deps, { id: newest.id, kind: ref.kind, name: newest.name, action: 'update', before: newest.body, after: newest.body, confirmDataLoss: false, seeding: false });
      return seenBy(ctx.user, deps, (await findDesign(tx, newest))!).newest;
    }),

    clone: (ctx, ref, to) => changeDesigns(ctx, async (tx) => {
      const { newest } = await mustFind(tx, deps, ref);
      if (ref.kind === 'object') throw new DesignError('INVALID', "An object can't be cloned. Make a new object.");
      if (await findDesign(tx, { kind: ref.kind, name: to.name })) throw new DesignError('DUPLICATE', `There is already ${aDesign(ref.kind)} named "${to.name}".`);
      return createDesign(tx, deps, {
        kind: ref.kind, name: to.name, label: to.label, body: labelled(newest, to.label, undefined), activate: undefined, ownerId: to.ownerId ?? null, summary: `Cloned from ${newest.label}`, action: 'cloned',
      });
    }),

    remove: (ctx, ref, removeOptions) => removeDesign(ctx, deps, whereUsed, ref, removeOptions?.evenIfUsed ?? false, (tx, use, field) => takeFieldOff(tx, deps, options.resolveField ?? null, use, field)),
    objectRemoval: (ctx, object) => objectRemoval(ctx, deps, whereUsed, object),
    appRemoval: (ctx, app) => appRemoval(ctx as TxContext, deps, whereUsed, app),
    appOwners: (ctx) => appOwners(ctx, deps),
    removeApp: (ctx, app, removeOptions) => changeDesigns(ctx, async (tx) =>
      removeApp(tx, deps, whereUsed, await mustChange(tx, deps, { kind: 'app', name: app }), removeOptions?.parts ?? [], removeOptions?.switchOff ?? false)),
    bin: (ctx, filter) => listBin(ctx, deps, filter ?? {}, levelFor),
    deletedObjectOf: (ctx, id) => deletedObjectOf(ctx, id),
    deletedAppOf: (ctx, id) => deletedAppOf(ctx, id),
    undelete: (ctx, id) => undeleteDesign(ctx, deps, id),
    erase: (ctx, id) => eraseDesign(ctx, deps, id),
    purge: (ctx) => purgeBin(ctx, deps),

    history: async (ctx, filter = {}) => {
      const id = filter.ref ? (await read(ctx, filter.ref))?.newest.id ?? '' : null;
      const { rows } = await ctx.db.query<{
        id: number; design_id: string; kind: DesignKind; name: string; label: string; action: DesignEvent['action']; version: number | null; summary: string;
        changes: DesignEvent['changes']; at: string; by_id: string; source: DesignEvent['source']; through: string | null;
      }>(
        `SELECT id, design_id, kind, name, label, action, version, summary, changes, at, by_id, source, through FROM crm_design_events
         WHERE ($1::text IS NULL OR design_id = $1) AND ($2::text[] IS NULL OR kind = ANY($2)) AND ($3::text IS NULL OR lower(split_part(name, '.', 1)) = lower($3))
           AND ($4::text IS NULL OR by_id = $4) AND ($5::bigint IS NULL OR id < $5) AND (owner_id IS NULL OR owner_id = $6 OR ($8::text[] IS NULL AND kind = ANY($9::text[])))
           AND ($8::text[] IS NULL OR kind <> ALL($9::text[]) OR design_id = ANY($8))
         ORDER BY id DESC LIMIT $7`,
        [id, filter.kinds ?? null, filter.object ?? null, filter.by ?? null, filter.before ?? null, ctx.user.id, filter.limit ?? 50, await openInFolders(ctx), IN_FOLDERS]);
      return rows.map((r) => ({
        id: Number(r.id), designId: r.design_id, kind: r.kind, name: r.name, label: r.label, action: r.action, version: r.version, summary: r.summary, changes: r.changes,
        at: r.at, by: r.by_id, source: r.source, ...(r.through === 'AI' && { through: 'AI' as const }),
      }));
    },
  };
  return store;
}

/** The label a design has inside goes along when it shows the same; an object always has it there, and its plural with it. */
function labelled({ kind, label: before, body }: Design, label: string, plural: string | undefined): JsonObject {
  const same = Object.fromEntries(['label', 'masterLabel', 'title'].filter((key) => body[key] === before).map((key) => [key, label]));
  if (kind !== 'object') return { ...body, ...same };
  const isNew = label !== before || label !== body['label'];
  return { ...body, label, ...(plural !== undefined ? { pluralLabel: plural } : isNew && { pluralLabel: pluralOf(label) }) };
}

const pluralOf = (label: string): string => (/[^aeiou]y$/i.test(label) ? `${label.slice(0, -1)}ies` : /(?:s|x|z|ch|sh)$/i.test(label) ? `${label}es` : `${label}s`);

async function takeFieldOff(ctx: TxContext, deps: WriteDeps, resolve: FieldResolver | null, use: DesignUse, field: string): Promise<void> {
  const found = (await findDesign(ctx, use))!;
  const { newest } = found;
  // A list view's filters decide which records it shows, so they are never thinned out behind its owner's back.
  const { filters, ...rest } = newest.body;
  const without = await withoutField(ctx, resolve, objectOf(newest.kind, newest.name, newest.body), newest.kind === 'listView' ? rest : newest.body, field);
  const body = newest.kind === 'listView' && filters !== undefined ? { ...without, filters } : without;
  if (sameJson(body, newest.body)) return;
  await addVersion(ctx, deps, found, {
    label: newest.label, body, summary: `Removed the deleted field ${field}`, activate: undefined, confirmDataLoss: false, action: 'saved',
  });
}
