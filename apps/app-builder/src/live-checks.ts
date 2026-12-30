import { DesignError, refuseGoneTarget, type Design, type DesignRef, type JsonObject, type RunContext } from '@sales-suite/platform';
import { layoutInUse, type AnalysisContext, type CompactLayoutBody } from '@sales-suite/platform/page-engine';
import type { FlowBody } from '@sales-suite/platform/automation';
import { refuseOtherRecordsForAi } from './ai-flows.js';
import { guarded } from './ai-guard.js';
import { undeleteApp } from './app-parts.js';
import type { DesignProblem } from '@sales-suite/platform/api';
import type { BuilderDeps } from './deps.js';
import type { Input } from './http/input.js';
import { lostNames } from './lost-names.js';
import { undeletePage } from './page-tabs.js';
import { problemsOf } from './problems.js';
import { rolledBack } from '@sales-suite/platform/db';

export interface Content extends DesignRef {
  readonly label: string;
  readonly body: JsonObject;
}

/**
 * Refuses a body with an error in it, however it comes into use: saved, activated, restored or brought back from the bin.
 * An automation with errors can be saved; it is asked about here only when it is to run.
 */
export async function refuseErrors(deps: BuilderDeps, ctx: RunContext, content: Content, version = 0, advice = ''): Promise<void> {
  const errors = (await problemsOf(deps, ctx, content, version)).filter((p) => p.severity === 'error');
  if (errors.length === 0) return;
  const start = content.kind === 'flow' ? "This automation can't be activated: " : '';
  throw new DesignError('INVALID', `${start}${errors[0]!.message}${advice}`, { problems: errors.map((p) => p.message) });
}

/** What a record page shows besides its own components: the page layout and the compact layout of its object. */
export async function analysisContext({ platform: { designs } }: BuilderDeps, ctx: RunContext, object: string | null | undefined): Promise<AnalysisContext> {
  if (!object) return {};
  const [layout, def] = await Promise.all([layoutInUse(designs, ctx, object), designs.getActive<{ compactLayoutAssignment?: string }>(ctx, { kind: 'object', name: object })]);
  const compact = await designs.getActive<CompactLayoutBody>(ctx, { kind: 'compactLayout', name: `${object}.${def?.body.compactLayoutAssignment ?? 'System_Default'}` });
  return { layout: layout && { label: layout.label, body: layout.body }, compactLayoutFields: compact?.body.fields ?? [] };
}

/** What a save of this body would say. It is tried out in a transaction that is undone. */
export async function checkDesign(deps: BuilderDeps, ctx: RunContext, content: Content): Promise<readonly DesignProblem[]> {
  const { designs } = deps.platform;
  const ref = { kind: content.kind, name: content.name };
  const known = await designs.get<JsonObject>(ctx, ref);
  const lost = await lostNames(deps, ctx, content, known?.body ?? null);
  const problems = [...await problemsOf(deps, ctx, content), ...lost.map((message): DesignProblem => ({ severity: 'error', message, at: null }))];
  if (problems.some((p) => p.severity === 'error')) return problems;
  return rolledBack(ctx.db, async (db) => {
    const tx = { ...ctx, db, dryRun: true };
    try {
      await guarded(deps, tx, (inside) => designs.save(inside, { ...ref, label: content.label, body: content.body, baseVersion: known?.version ?? null, confirmDataLoss: true }));
      return problems;
    } catch (error) {
      if (!(error instanceof DesignError)) throw error;
      const said = error.details.problems?.length ? error.details.problems : [error.message];
      return [...problems, ...said.map((message): DesignProblem => ({ severity: 'error', message, at: null }))];
    }
  });
}

/** Goes back to an earlier version, after the same checks as a save. */
export async function restoreVersion(deps: BuilderDeps, ctx: RunContext, body: Input, design: Design, version: number): Promise<Design> {
  const { designs } = deps.platform;
  const ref = { kind: design.kind, name: design.name };
  const earlier = await designs.version<JsonObject>(ctx, ref, version);
  if (!earlier) throw new DesignError('NOT_FOUND', 'This version is not there any more.');
  if (design.kind !== 'flow') await refuseErrors(deps, ctx, { ...ref, label: earlier.label, body: earlier.body });
  return designs.restore(ctx, ref, version, { confirmDataLoss: body.bool('confirmDataLoss', false) });
}

/** Brings a design back from the bin. An automation that was active would run again, so it is checked too. */
export async function undelete(deps: BuilderDeps, ctx: RunContext, id: string): Promise<Design> {
  const { rows: [found] } = await ctx.db.query<Content & { active: boolean }>(
    `SELECT d.kind, d.name, d.label, v.body, d.active_version IS NOT NULL AS active FROM crm_designs d
     JOIN crm_design_versions v ON v.design_id = d.id AND v.version = COALESCE(d.active_version, d.version)
     WHERE d.id = $1 AND d.deleted_at IS NOT NULL AND (d.owner_id IS NULL OR d.owner_id = $2)`, [id, ctx.user.id]);
  if (found) await refuseGoneTarget(ctx, found);
  if (found && (found.kind !== 'flow' || found.active)) await refuseErrors(deps, ctx, found, 0, ' If it uses something that was deleted, bring that back first. If that was erased, make a new one with the same API name.');
  if (found?.kind === 'flow' && found.active) await refuseOtherRecordsForAi(deps, ctx, { name: found.name, body: found.body as unknown as FlowBody }, 'The person brings it back in the App Builder.');
  if (found?.kind === 'app') return undeleteApp(deps, ctx, { ...found, id });
  return found?.kind === 'page' ? undeletePage(deps, ctx, id) : deps.platform.designs.undelete(ctx, id);
}
