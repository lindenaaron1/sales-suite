import type { Design, JsonObject } from '@sales-suite/platform';
import type { DashboardResult, DashboardRunRequest, DesignListItem, ReportRunRequest } from '@sales-suite/platform/api';
import { ReportError } from '@sales-suite/platform/reports';
import { BadInput, notFound, Refusal, type Input } from '@sales-suite/app-builder';
import { FOLDERS, foldersOf, LEVEL, type ItemKind } from '../data/report-folders.js';
import { visibleDesign } from '../data/visible-design.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { seesAll } from '../records/names-open.js';

/** Everything the person may open, with the folder it is in. */
async function listOf(call: SalesCall, kind: ItemKind): Promise<readonly DesignListItem[]> {
  const { core, ctx, user } = call;
  const { designs } = core.platform;
  const [items, folders, types, about] = await Promise.all([
    designs.listActive(ctx, { kind }) as Promise<Design[]>, designs.listActive(ctx, { kind: FOLDERS[kind] }) as Promise<Design[]>, kind === 'report' ? core.reports.reportTypes(ctx) : [],
    ctx.db.query<{ id: string; created_at: string; created_by: string; viewed: string | null }>(
      'SELECT d.id, d.created_at, d.created_by, v.at AS viewed FROM crm_designs d LEFT JOIN crm_design_views v ON v.design_id = d.id AND v.user_id = $1 WHERE d.kind = $2', [user.id, kind]),
  ]);
  const labels = new Map(folders.map((f) => [f.name, f.label]));
  const typeLabels = new Map(types.map((t) => [t.name, t.label]));
  const more = new Map(about.rows.map((r) => [r.id, r]));
  // A report about an object that the person doesn't see is not there for them.
  const open = kind === 'report' && await core.gate.held(ctx) ? await core.reports.openFor(ctx, items.map((d) => d.body as JsonObject)) : null;
  return items.filter((_, i) => open?.[i] !== false).map((d): DesignListItem => {
    const body = d.body as JsonObject;
    const text = (name: string): string | null => (typeof body[name] === 'string' ? body[name] : null);
    const folder = text('folder') ?? text('folderName');
    const row = more.get(d.id);
    const type = text('reportType');
    return {
      name: d.name, label: d.label, description: text('description'), folder, folderLabel: (folder && labels.get(folder)) ?? folder,
      mine: d.ownerId === user.id, updatedAt: d.updatedAt, updatedBy: d.updatedBy, viewedAt: row?.viewed ? new Date(row.viewed).toISOString() : null,
      ...(row && { createdAt: new Date(row.created_at).toISOString(), createdBy: row.created_by }),
      ...(kind === 'report' && { ...(type && { reportType: typeLabels.get(type) ?? type }), format: text('format') ?? 'Tabular' }), level: LEVEL,
    };
  });
}

/** The name of an object or a field that was made here. All others are the same in every copy of the program, and tell nothing. */
const OWN_NAME = /\w+__c\b/g;
const CLOSED = 'This report can\'t be shown: it uses something that is closed to you or not there any more. Somebody who may use the App Builder can see what it is.';

/** What a saved report or dashboard is refused with names something that the person may not know of, and that they didn't ask for by name. */
async function withoutNames<T>(call: SalesCall, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ReportError && [error.message, ...error.problems.map((p) => p.message)].some((m) => m.match(OWN_NAME)) && !(await seesAll(call))) throw new ReportError(error.code, CLOSED);
    throw error;
  }
}

async function shownDashboard(call: SalesCall, run: (name: string) => Promise<DashboardResult>): Promise<DashboardResult> {
  const result = await run(await opened(call, 'dashboard'));
  if (await seesAll(call)) return result;
  return { ...result, components: Object.fromEntries(Object.entries(result.components).map(([id, part]) => [id, 'error' in part && part.error.match(OWN_NAME) ? { error: CLOSED } : part])) };
}

/** The design of a report. One about an object that the person doesn't see is not there for them, and one that names a closed field is not given. */
async function reportDesign(call: SalesCall): Promise<Design> {
  const { core, ctx, params } = call;
  const design = await visibleDesign(core, ctx, 'report', params.designName('name'));
  if (await seesAll(call)) return design;
  const body = design.body as JsonObject & { readonly reportType?: string; readonly blocks?: readonly { readonly body?: { readonly reportType?: string } }[] };
  if (!(await core.reports.openFor(ctx, [body]))[0]) throw notFound('This report');
  const types = [...new Set([body.reportType, ...(body.blocks ?? []).map((b) => b.body?.reportType)])].flatMap((name) => name || []);
  const open = new Set(JSON.stringify(await Promise.all(types.map((name) => core.reports.reportTypeFields(ctx, name)))).match(OWN_NAME));
  if (JSON.stringify(body).match(OWN_NAME)?.some((name) => !open.has(name))) throw new Refusal(403, 'This report uses fields that are closed to you, so its design is not given. The report itself can be opened.');
  return design;
}

/** Opens a report or a dashboard for the person, which puts it among their recent ones. */
async function opened(call: SalesCall, kind: ItemKind, name = call.params.designName('name')): Promise<string> {
  const { id } = await visibleDesign(call.core, call.ctx, kind, name);
  await call.ctx.db.query('INSERT INTO crm_design_views (user_id, design_id, at) VALUES ($1, $2, $3) ON CONFLICT (user_id, design_id) DO UPDATE SET at = excluded.at', [call.user.id, id, call.ctx.now.toISOString()]);
  return name;
}

/** For the builders, which open one without running it. */
async function viewed(call: SalesCall, kind: ItemKind) {
  await opened(call, kind);
  return { ok: true };
}

async function runReport(call: SalesCall) {
  const request = reportRequest(call.body);
  if (request.name) await opened(call, 'report', request.name);
  return request.name ? withoutNames(call, () => call.core.reports.run(call.ctx, request)) : call.core.reports.run(call.ctx, request);
}

function reportRequest(body: Input): ReportRunRequest {
  if (body.has('name') === body.has('body')) throw new BadInput('Send the name of a report, or the body of the one being edited.');
  const sort = body.has('sort') ? body.within('sort') : null;
  return {
    ...(body.has('name') ? { name: body.designName('name') } : { body: body.object('body') }), ...(body.has('filters') && { filters: body.filters('filters') }),
    ...(body.has('showDetails') && { showDetails: body.bool('showDetails') }), ...(sort && { sort: { field: sort.text('field'), direction: sort.oneOf('direction', ['asc', 'desc'] as const, 'asc') } }),
  };
}

const isOption = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1000;

function chosen(value: unknown): number | null {
  if (value !== null && !isOption(value)) throw new BadInput('"filters" holds the number of each option chosen, or null.');
  return value;
}

function dashboardRequest(from: Input): DashboardRunRequest {
  const given = from.raw('filters');
  // `filters=0,,2` in an address.
  const filters = typeof given === 'string' ? given.split(',').slice(0, 20).map((n) => chosen(n === '' ? null : Number(n))) : from.list('filters', chosen, { max: 20, fallback: [] });
  return filters.length > 0 ? { filters } : {};
}

export const reportRoutes = routesFor('page', [
  { method: 'GET', path: '/reports', need: 'reports', run: (call) => listOf(call, 'report') },
  { method: 'POST', path: '/reports/run', need: 'reports', run: runReport },
  { method: 'GET', path: '/reports/:name', need: 'reports', run: async (call) => { const name = await opened(call, 'report'); return withoutNames(call, () => call.core.reports.run(call.ctx, { name })); } },
  { method: 'GET', path: '/reports/:name/design', need: 'reports', run: reportDesign },
  { method: 'POST', path: '/reports/:name/viewed', need: 'reports', run: (call) => viewed(call, 'report') },
  { method: 'POST', path: '/dashboards/:name/viewed', need: 'reports', run: (call) => viewed(call, 'dashboard') },
  { method: 'GET', path: '/report-types/:name', need: 'reports', run: async ({ core, ctx, params }) => core.reports.reportTypeFields(ctx, params.designName('name')) },
  { method: 'GET', path: '/report-folders/:kind', need: 'reports', run: foldersOf },
  { method: 'GET', path: '/dashboards', need: 'reports', run: (call) => listOf(call, 'dashboard') },
  { method: 'GET', path: '/dashboards/:name', need: 'reports', run: (call) => shownDashboard(call, (name) => call.core.reports.dashboard(call.ctx, name, dashboardRequest(call.query))) },
  { method: 'POST', path: '/dashboards/:name/refresh', need: 'reports', run: (call) => shownDashboard(call, (name) => call.core.reports.refreshDashboard(call.ctx, name, dashboardRequest(call.body))) },
]);

/** For the report and dashboard builders. */
export const reportBuilderRoutes = routesFor('builder', [
  { method: 'POST', path: '/builder/dashboards/preview', need: 'builder', run: async ({ core, ctx, body }) => core.reports.previewDashboard(ctx, body.object('body'), dashboardRequest(body)) },
  { method: 'GET', path: '/builder/report-types', need: 'builder', run: async ({ core, ctx }) => core.reports.reportTypes(ctx) },
  { method: 'GET', path: '/builder/report-types/:name', need: 'builder', run: async ({ core, ctx, params }) => core.reports.reportTypeFields(ctx, params.designName('name')) },
  {
    method: 'POST', path: '/builder/reports/validate', need: 'builder',
    run: async ({ core, ctx, body }) => ({ problems: await core.reports.validate(ctx, body.oneOf('kind', ['report', 'dashboard'] as const, 'report'), body.object('body')) }),
  },
]);
