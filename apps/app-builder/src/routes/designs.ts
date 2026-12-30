import { DESIGN_KINDS, DesignError, type Design, type DesignKind, type DesignRef, type JsonObject, type PageBody, type RunContext } from '@sales-suite/platform';
import type { DesignProblem, DesignSaved } from '@sales-suite/platform/api';
import { shapeProblems, type FlowBody } from '@sales-suite/platform/automation';
import { inTransaction } from '@sales-suite/platform/db';
import { assignmentName, HOME_TARGET, type PageAssignmentBody } from '@sales-suite/platform/page-engine';
import { refuseOtherRecordsForAi, refuseUnderCallersForAi } from '../ai-flows.js';
import { appDeleteCheck, cloneApp, renameApp } from '../app-parts.js';
import type { BuilderDeps } from '../deps.js';
import { BadInput, Input } from '../http/input.js';
import { notFound, Refusal, type ApiCall, type ApiRoute } from '../http/route.js';
import { checkDesign, refuseErrors, restoreVersion } from '../live-checks.js';
import { lostNames } from '../lost-names.js';
import { deactivatePage, removePage } from '../page-tabs.js';
import { problemsOf } from '../problems.js';
import { takeOut } from '../take-out.js';
import { takesOut } from '../takes-out.js';
import { naming, usesOf } from '../uses.js';

const refOf = ({ params }: ApiCall): DesignRef => ({ kind: params.oneOf('kind', DESIGN_KINDS), name: params.designName('name') });

export function designRoutes(deps: BuilderDeps): readonly ApiRoute[] {
  const { designs } = deps.platform;

  const mustGet = async (ctx: RunContext, ref: DesignRef): Promise<Design> => {
    const design = await designs.get(ctx, ref);
    if (!design || (design.ownerId !== null && design.ownerId !== ctx.user.id)) throw notFound('This design');
    return design;
  };
  const refuseLeaving = (ref: DesignRef): void => {
    const why = deps.mustStay(ref);
    if (why) throw new Refusal(403, why);
  };

  async function save({ ctx, body }: ApiCall, ref: DesignRef): Promise<DesignSaved> {
    const label = body.text('label', { max: 255 }).trim();
    if (!label) throw new BadInput('Enter a label.');
    const baseVersion = body.has('baseVersion') && body.raw('baseVersion') !== null ? body.int('baseVersion', { min: 1 }) : null;
    const before = baseVersion === null ? null : await mustGet(ctx, ref);
    const content = body.object('body');
    const lost = await lostNames(deps, ctx, { ...ref, body: content }, (before?.body as JsonObject | undefined) ?? null);
    const problems = [...await problemsOf(deps, ctx, { ...ref, label, body: content }, baseVersion ?? 0), ...lost.map((message): DesignProblem => ({ severity: 'error', message, at: null }))];
    // A page with an error can't be saved. An automation can, but it can't be activated; only what is no automation at all isn't kept.
    const stops = ref.kind === 'flow' ? shapeProblems(content) : problems.filter((p) => p.severity === 'error');
    if (stops.length > 0) throw new DesignError('INVALID', stops[0]!.message, { problems: [...new Set(stops.map((p) => p.message))] });
    const design = await designs.save(ctx, { ...ref, ...(baseVersion === null && ownerOf(ref.kind, ctx, body)), label, body: content, baseVersion, summary: body.text('summary', { max: 500, fallback: '' }) || undefined, confirmDataLoss: body.bool('confirmDataLoss', false) });
    return { design, problems };
  }

  async function activate({ ctx, params, query, body }: ApiCall): Promise<Design> {
    const ref = refOf({ ctx, params, query, body });
    const design = await mustGet(ctx, ref);
    if (body.raw('version') === null) {
      refuseLeaving(ref);
      // Every record holds them, so one that is off would open a gap in every check.
      if (ref.kind === 'object' || ref.kind === 'field') throw new Refusal(403, `${ref.kind === 'object' ? 'An object' : 'A field'} can't be switched off.`);
      if (ref.kind === 'flow') await refuseUnderCallersForAi(deps, ctx, ref.name);
      return ref.kind === 'page' ? deactivatePage(deps, ctx, design) : designs.deactivate(ctx, ref);
    }
    const version = body.int('version', { min: 1, fallback: design.version });
    const wanted = version === design.version ? design : await designs.version(ctx, ref, version);
    if (!wanted) throw notFound('This version');
    await refuseErrors(deps, ctx, { ...ref, label: wanted.label, body: wanted.body }, version);
    if (ref.kind === 'flow') await refuseOtherRecordsForAi(deps, ctx, { name: ref.name, body: wanted.body as unknown as FlowBody });
    const assignments = body.has('assignment') && ref.kind === 'page' ? assignmentsOf(body) : [];
    return inTransaction(ctx.db, async (db) => {
      const tx = { ...ctx, db };
      const active = await designs.activate(tx, ref, version);
      for (const assignment of assignments) await assignPage(tx, active as Design<unknown> as Design<PageBody>, assignment);
      return active;
    });
  }

  async function assignPage(ctx: RunContext, page: Design<PageBody>, { app, role, remove }: Assignment): Promise<void> {
    const home = page.body.type === 'HomePage';
    const target = home ? HOME_TARGET : page.body.sobjectType;
    if (!target) throw new BadInput('An app page is opened from a tab and is not assigned.');
    const body: PageAssignmentBody = { app, role, actionName: home ? 'Tab' : 'View', pageOrSobjectType: target, formFactor: 'Large', page: page.name };
    const ref = { kind: 'pageAssignment', name: assignmentName(body) } as const;
    const known = await designs.get<PageAssignmentBody>(ctx, ref);
    if (remove) {
      if (known?.body.page === page.name) await designs.remove(ctx, ref, { evenIfUsed: true });
      return;
    }
    await designs.save(ctx, { ...ref, label: [app, target, role].filter(Boolean).join(': '), body, baseVersion: known?.version ?? null, summary: `${page.label} opens here` });
  }

  return [
    {
      method: 'GET', path: '/builder/designs',
      run: async ({ ctx, query }) => designs.list(ctx, { kind: query.oneOf('kind', DESIGN_KINDS), ...(query.has('object') && { object: query.name('object') }) }),
    },
    {
      method: 'GET', path: '/builder/designs/:kind/:name',
      run: async (call) => {
        const ref = refOf(call);
        const design = await mustGet(call.ctx, ref);
        const lockedParts = await designs.lockedParts(call.ctx, ref);
        if (!call.query.has('version')) return { ...design, lockedParts, takesOut: takesOut(design.body) };
        const version = await designs.version(call.ctx, ref, call.query.int('version', { min: 1 }));
        if (!version) throw notFound('This version');
        return { ...design, label: version.label, body: version.body, version: version.version, updatedAt: version.savedAt, updatedBy: version.savedBy, lockedParts };
      },
    },
    {
      method: 'POST', path: '/builder/designs',
      run: async (call) => {
        if (call.body.raw('baseVersion') !== undefined && call.body.raw('baseVersion') !== null) throw new BadInput('A new design has no earlier version.');
        return save(call, { kind: call.body.oneOf('kind', DESIGN_KINDS), name: call.body.designName('name') });
      },
    },
    {
      // Everything a save would say, with nothing kept.
      method: 'POST', path: '/builder/designs/check',
      run: async ({ ctx, body }) => ({ problems: await checkDesign(deps, ctx, { kind: body.oneOf('kind', DESIGN_KINDS), name: body.designName('name'), label: body.text('label', { max: 255 }), body: body.object('body') }) }),
    },
    {
      method: 'PUT', path: '/builder/designs/:kind/:name',
      run: async (call) => {
        if (call.body.raw('baseVersion') === undefined || call.body.raw('baseVersion') === null) throw new BadInput('"baseVersion" is missing.');
        return save(call, refOf(call));
      },
    },
    { method: 'POST', path: '/builder/designs/:kind/:name/activate', run: activate },
    {
      method: 'POST', path: '/builder/designs/:kind/:name/clone',
      run: async (call) => {
        const ref = refOf(call);
        const design = await mustGet(call.ctx, ref);
        const to = { name: call.body.designName('name'), label: call.body.text('label', { max: 255 }) };
        return ref.kind === 'app' ? cloneApp(deps, call.ctx, design, to) : designs.clone(call.ctx, ref, { ...to, ownerId: null, ...ownerOf(ref.kind, call.ctx, call.body) });
      },
    },
    {
      method: 'POST', path: '/builder/designs/:kind/:name/rename',
      run: async (call) => {
        const ref = refOf(call);
        const design = await mustGet(call.ctx, ref);
        if (call.body.has('name') && call.body.designName('name') !== ref.name) refuseLeaving(ref);
        const to = { ...(call.body.has('name') && { name: call.body.designName('name') }), ...(call.body.has('label') && { label: labelOf(call.body, 'label') }), ...(call.body.has('pluralLabel') && { pluralLabel: labelOf(call.body, 'pluralLabel') }) };
        return ref.kind === 'app' ? renameApp(deps, call.ctx, design, to) : designs.rename(call.ctx, ref, to);
      },
    },
    {
      method: 'POST', path: '/builder/designs/:kind/:name/restore',
      run: async (call) => {
        const ref = refOf(call);
        return restoreVersion(deps, call.ctx, call.body, await mustGet(call.ctx, ref), call.body.int('version', { min: 1 }));
      },
    },
    {
      method: 'DELETE', path: '/builder/designs/:kind/:name',
      run: async (call) => {
        const ref = refOf(call);
        const design = await mustGet(call.ctx, ref);
        refuseLeaving(ref);
        if (ref.kind === 'app') return designs.removeApp(call.ctx, design.name);
        return ref.kind === 'page' ? removePage(deps, call.ctx, design) : designs.remove(call.ctx, ref);
      },
    },
    { method: 'POST', path: '/builder/apps/:app/delete-check', run: async ({ ctx, params }) => appDeleteCheck(deps, ctx, params.designName('app')) },
    {
      method: 'POST', path: '/builder/apps/:app/delete',
      run: async ({ ctx, params, body }) => {
        const ref = { kind: 'app', name: params.designName('app') } as const;
        await mustGet(ctx, ref);
        refuseLeaving(ref);
        return designs.removeApp(ctx, ref.name, { parts: body.texts('parts', { fallback: [], max: 2000 }), switchOff: body.bool('switchOff', false) });
      },
    },
    {
      method: 'GET', path: '/builder/designs/:kind/:name/versions',
      run: async (call) => {
        const ref = refOf(call);
        await mustGet(call.ctx, ref);
        const versions = await designs.versions(call.ctx, ref);
        const names = await deps.names(call.ctx, versions.map((v) => v.savedBy));
        return versions.map((v) => ({ ...v, savedBy: names.get(v.savedBy) ?? 'Sales Suite' }));
      },
    },
    {
      method: 'GET', path: '/builder/uses',
      run: async ({ ctx, query }) => {
        const uses = await usesOf(deps, ctx, { kind: query.oneOf('kind', DESIGN_KINDS), name: query.designName('name') });
        const value = query.textOrNull('value');
        return value === null ? uses : naming(deps, ctx, uses, value);
      },
    },
    {
      method: 'POST', path: '/builder/uses/take-out',
      run: async ({ ctx, body }) => {
        const refIn = (from: Input): DesignRef => ({ kind: from.oneOf('kind', DESIGN_KINDS), name: from.designName('name') });
        const from = body.list('from', (item) => refIn(new Input(item, '"from"')), { max: 50 });
        await takeOut(deps, ctx, refIn(new Input(body.object('target'), '"target"')), from);
        return { ok: true };
      },
    },
  ];
}

/** Everything else is part of the program and always there for everybody. */
const CAN_BE_PRIVATE: ReadonlySet<DesignKind> = new Set(['listView', 'report', 'dashboard', 'emailTemplate']);
const NEVER_PRIVATE = 'Only list views, reports, dashboards and e-mail templates can be private.';

function labelOf(body: Input, name: 'label' | 'pluralLabel'): string {
  const label = body.text(name, { max: 255 }).trim();
  if (!label) throw new BadInput('Enter a label.');
  return label;
}

/** `"shared": false` keeps a new design for the person alone. */
function ownerOf(kind: DesignKind, ctx: RunContext, body: Input): { readonly ownerId?: string } {
  if (body.bool('shared', true)) return {};
  if (!CAN_BE_PRIVATE.has(kind)) throw new BadInput(NEVER_PRIVATE);
  return { ownerId: ctx.user.id };
}

interface Assignment {
  readonly app: string | null;
  readonly role: string | null;
  readonly remove: boolean;
}

/** One place, or a list of them: everyone (no app), an app, or an app and a role. */
function assignmentsOf(body: Input): readonly Assignment[] {
  const given = body.raw('assignment');
  if (given === null) return [];
  return new Input({ list: Array.isArray(given) ? given : [given] }, '"assignment"').list('list', (item) => {
    const from = new Input(item, '"assignment"');
    const [app, role] = [from.textOrNull('app', 80), from.textOrNull('role', 80)];
    if (role && !app) throw new BadInput('A page for a role needs an app too.');
    return { app, role, remove: from.bool('remove', false) };
  }, { max: 50 });
}
