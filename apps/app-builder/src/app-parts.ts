import { DesignError, type Design, type DesignRef, type JsonObject, type RunContext } from '@sales-suite/platform';
import { inTransaction } from '@sales-suite/platform/db';
import type { AppDeleteCheck } from '@sales-suite/platform/api';
import type { DeletedDesign, DesignStore } from '@sales-suite/platform/design-store';
import { assignmentName, type PageAssignmentBody } from '@sales-suite/platform/page-engine';
import type { BuilderDeps } from './deps.js';
import { forPeople } from './uses.js';

/**
 * What belongs to one app alone: the pages that open in it, and its utility bar. They are parts of the app
 * itself, so they go with it, come back with it and follow its API name.
 */
const assignmentsIn = async ({ platform: { designs } }: BuilderDeps, ctx: RunContext, app: string): Promise<readonly Design<PageAssignmentBody>[]> =>
  ((await designs.list(ctx, { kind: 'pageAssignment' })) as unknown as readonly Design<PageAssignmentBody>[]).filter((a) => a.body.app === app);

export async function appDeleteCheck(deps: BuilderDeps, ctx: RunContext, app: string): Promise<AppDeleteCheck> {
  const check = await deps.platform.schema.previewDeleteApp(ctx, app);
  const kept = await Promise.all(check.kept.map(async (k) => ({ ...k, uses: await forPeople(deps, ctx, k, k.uses) })));
  return { ...check, kept, refused: deps.mustStay({ kind: 'app', name: app }) ?? check.refused };
}

export function renameApp(deps: BuilderDeps, ctx: RunContext, app: Design, to: { readonly name?: string; readonly label?: string; readonly pluralLabel?: string }): Promise<Design> {
  const { designs } = deps.platform;
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const renamed = await designs.rename(tx, { kind: 'app', name: app.name }, to);
    if (renamed.name === app.name) return renamed;
    for (const old of await assignmentsIn(deps, tx, app.name)) {
      const body = { ...old.body, app: renamed.name };
      const ref = { kind: old.kind, name: assignmentName(body) };
      const label = assignmentLabel(body);
      const moved = await designs.rename(tx, old, { name: ref.name, label });
      await designs.save(tx, { ...ref, label, body, baseVersion: moved.version, summary: `The app is now "${renamed.name}"` });
    }
    await deps.appRenamed(tx, app.name, renamed.name);
    return renamed;
  });
}

/** The copy opens the same pages, and gets a utility bar of its own, so that a change in one app stays in that app. */
export function cloneApp(deps: BuilderDeps, ctx: RunContext, app: Design, to: { readonly name: string; readonly label: string }): Promise<Design> {
  const { designs } = deps.platform;
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const made = await designs.clone(tx, { kind: 'app', name: app.name }, to);
    const summary = `Cloned from ${app.label}`;
    for (const old of await assignmentsIn(deps, tx, app.name)) {
      const body = { ...old.body, app: made.name };
      await designs.save(tx, { kind: 'pageAssignment', name: assignmentName(body), label: assignmentLabel(body), body, baseVersion: null, summary });
    }
    const ref = barOf(app.body as JsonObject);
    const bar = ref && (await designs.getActive(tx, ref));
    if (!bar) return made;
    const own = { kind: 'page', name: await freeBarName(deps, tx, made.name) } as const;
    const label = `${made.label} Utility Bar`;
    const { version } = await designs.save(tx, { ...own, label, body: { ...bar.body, masterLabel: label }, baseVersion: null, summary });
    await designs.activate(tx, own, version);
    return designs.save(tx, { kind: 'app', name: made.name, label: made.label, body: { ...(made.body as JsonObject), label: made.label, utilityBar: own.name }, baseVersion: made.version, summary });
  });
}

async function freeBarName({ platform: { designs } }: BuilderDeps, ctx: RunContext, app: string): Promise<string> {
  const base = `${app.slice(0, 64)}_UtilityBar`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}_${n}`;
    if (!(await designs.get(ctx, { kind: 'page', name }))) return name;
  }
}

const assignmentLabel = (body: PageAssignmentBody): string => [body.app, body.pageOrSobjectType, body.role].filter(Boolean).join(': ');

/** What went into the bin in the same moment as a design, by the same person. */
export async function deletedTogether(designs: DesignStore, ctx: RunContext, id: string): Promise<readonly DeletedDesign[]> {
  const bin = await designs.bin(ctx);
  const own = bin.find((d) => d.id === id);
  return bin.filter((d) => own && d.id !== id && d.deletedAt === own.deletedAt && d.deletedBy === own.deletedBy);
}

/** One whose place is taken by now stays in the bin. */
export async function bringBack(designs: DesignStore, ctx: RunContext, id: string): Promise<void> {
  try {
    await designs.undelete(ctx, id);
  } catch (error) {
    if (!(error instanceof DesignError)) throw error;
  }
}

/** An app deleted with the parts that were chosen comes back whole by itself. The rest is for apps from before that. */
export function undeleteApp({ platform: { designs } }: BuilderDeps, ctx: RunContext, app: { readonly id: string; readonly name: string; readonly body: JsonObject }): Promise<Design> {
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    const withIt = await deletedTogether(designs, tx, app.id);
    // The bar first: an app that names a page that is not there would come back without it.
    const bar = barOf(app.body);
    for (const d of withIt) if (d.kind === 'page' && d.name === bar?.name) await bringBack(designs, tx, d.id);
    const back = await designs.undelete(tx, app.id);
    for (const d of withIt) if (d.kind === 'pageAssignment' && d.name.startsWith(`${app.name}.`)) await bringBack(designs, tx, d.id);
    return back;
  });
}

const barOf = (body: JsonObject): DesignRef | null => (typeof body['utilityBar'] === 'string' ? { kind: 'page', name: body['utilityBar'] } : null);
