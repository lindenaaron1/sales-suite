import { DesignError, type Design, type DesignRef, type JsonObject, type RunContext } from '@sales-suite/platform';
import type { FlowBody } from '@sales-suite/platform/automation';
import { inTransaction } from '@sales-suite/platform/db';
import type { DesignUse, UseTarget } from '@sales-suite/platform/design-store';
import type { PageAssignmentBody } from '@sales-suite/platform/page-engine';
import { refuseOtherRecordsForAi } from './ai-flows.js';
import type { BuilderDeps } from './deps.js';
import { refuseErrors } from './live-checks.js';
import { problemsOf } from './problems.js';

type Way = { readonly body: JsonObject; readonly why?: undefined } | { readonly body?: undefined; readonly why: string };

/** An app shows a page through the page's tab. */
async function targetIn({ platform: { designs } }: BuilderDeps, ctx: RunContext, target: UseTarget, from: DesignRef): Promise<UseTarget> {
  if (target.kind !== 'page' || from.kind !== 'app') return target;
  const [tabs, app] = await Promise.all([designs.list(ctx, { kind: 'tab' }), designs.get<JsonObject>(ctx, from)]);
  const shown = (app?.body['tabs'] ?? []) as readonly string[];
  const tab = tabs.find((t) => (t.body as JsonObject)['page'] === target.name && shown.includes(t.name));
  return tab ? { kind: 'tab', name: tab.name } : target;
}

async function wayOut(deps: BuilderDeps, ctx: RunContext, target: UseTarget, from: DesignRef): Promise<Way> {
  const { platform: { designs }, automation } = deps;
  const way = await designs.withoutUse(ctx, await targetIn(deps, ctx, target, from), from);
  if (way.why !== undefined || from.kind !== 'flow') return way;
  const flow = (await designs.get<JsonObject>(ctx, from))!;
  const errors = async (body: JsonObject): Promise<readonly string[]> =>
    (await automation.validate(ctx, { name: flow.name, label: flow.label, version: 0, body: body as unknown as FlowBody })).filter((p) => p.severity === 'error').map((p) => p.message);
  const before = await errors(flow.body);
  const made = (await errors(way.body)).find((e) => !before.includes(e));
  return made === undefined ? way : { why: `Without it the automation has an error: ${made}` };
}

/** Says for each use whether a button can take it out there, or why not. */
export function withWaysOut(deps: BuilderDeps, ctx: RunContext, target: UseTarget, uses: readonly DesignUse[]): Promise<readonly DesignUse[]> {
  return Promise.all(uses.map(async (use): Promise<DesignUse> => {
    // What is in a folder is moved or deleted, not taken out.
    if (use.name === '' || target.kind.endsWith('Folder')) return use;
    const ref = { kind: use.kind, name: use.name };
    if (use.kind === 'pageAssignment') return { ...use, takeOut: [ref] };
    const { why } = await wayOut(deps, ctx, target, ref);
    return why === undefined ? { ...use, takeOut: [ref] } : { ...use, stays: why };
  }));
}

/** Takes a design out of others, in one transaction and past the same checks as a save by hand. */
export function takeOut(deps: BuilderDeps, ctx: RunContext, target: UseTarget, from: readonly DesignRef[]): Promise<void> {
  return inTransaction(ctx.db, async (db) => {
    const tx = { ...ctx, db };
    for (const ref of from) await takeOutOf(deps, tx, target, ref);
  });
}

async function takeOutOf(deps: BuilderDeps, ctx: RunContext, target: UseTarget, from: DesignRef): Promise<void> {
  const { designs } = deps.platform;
  const design = await designs.get<JsonObject>(ctx, from) as Design<JsonObject> | null;
  if (!design) return;
  if (from.kind === 'pageAssignment') {
    if ((design.body as unknown as PageAssignmentBody).page === target.name) await designs.remove(ctx, from, { evenIfUsed: true });
    return;
  }
  const way = await wayOut(deps, ctx, target, from);
  if (way.why !== undefined) throw new DesignError('INVALID', `"${design.label}" can't be changed with this button. ${way.why}`);
  const next = { kind: design.kind, name: design.name, label: design.label, body: way.body };
  const isActive = design.activeVersion !== null;
  if (design.kind !== 'flow') {
    const stop = (await problemsOf(deps, ctx, next, design.version)).find((p) => p.severity === 'error');
    if (stop) throw new DesignError('INVALID', stop.message);
  } else if (isActive) {
    await refuseErrors(deps, ctx, next, design.version);
    // It would go on running in a version that the person has not seen.
    await refuseOtherRecordsForAi(deps, ctx, { name: from.name, body: way.body as unknown as FlowBody }, 'The person takes it out in the App Builder.');
  }
  const label = (await designs.get(ctx, target))?.label ?? target.name;
  const saved = await designs.save(ctx, { ...next, baseVersion: design.version, summary: `Removed "${label}"` });
  if (design.kind === 'flow' && isActive && saved.version !== design.version) await designs.activate(ctx, from, saved.version);
}
