import type { DashboardResult, DashboardRunRequest, ReportResult } from '../api.js';
import type { Design, JsonObject, RunContext, UserContext } from '../contracts.js';
import { isHiddenFrom } from '../records/access.js';
import { readDashboard, type CriterionItem, type DashboardBody, type DashboardWidget } from './body.js';
import type { ReportCore } from './core.js';
import { Problems, ReportError } from './errors.js';
import type { Guard } from './guard.js';
import { resultKey, storedResult, storeResult } from './store.js';
import { checkWidget, runWidget, showsReport } from './widget.js';

export interface DashboardOptions {
  /** The person with this id or user name as a request of theirs would give them; null when there is none (active). */
  readonly userFor?: (idOrUsername: string) => Promise<UserContext | null>;
  /** Whether this person may look through someone else's eyes. Nobody when absent. */
  readonly mayViewAs?: (viewer: UserContext, other: UserContext) => boolean;
  /**
   * Whether a dashboard shows this person their own figures whoever it is set to be viewed as: where several people work
   * with the program, nobody looks through the eyes of another.
   */
  readonly alwaysViewer?: (viewer: UserContext) => boolean;
  /** Changes whenever the records change that this person may see. Stored figures are kept under it. Empty when nothing is closed to them. */
  readonly reachOf?: (user: UserContext) => string;
}

/** The limits. */
const MOST = { widgets: 25, filters: 5, options: 50 } as const;

const nameOf = ({ values, id }: UserContext): string => (typeof values['Name'] === 'string' && values['Name'] !== '' ? values['Name'] : [values['FirstName'], values['LastName']].filter(Boolean).join(' ')) || id;

/** "View Dashboard As": me, another person, or whoever looks. */
async function runningUser(body: DashboardBody, viewer: UserContext, viewAs: string | undefined, options: DashboardOptions): Promise<UserContext> {
  const isViewer = (who: string): boolean => who === viewer.id || who.toLowerCase() === String(viewer.values['Username'] ?? '').toLowerCase();
  if (options.alwaysViewer?.(viewer)) {
    if (viewAs !== undefined && !isViewer(viewAs)) throw new ReportError('INVALID', 'You can\'t view this dashboard as that person.');
    return viewer;
  }
  if (viewAs !== undefined && !isViewer(viewAs)) {
    const other = body.viewerMayChoose ? await options.userFor?.(viewAs) : null;
    if (!other || !options.mayViewAs?.(viewer, other)) throw new ReportError('INVALID', 'You can\'t view this dashboard as that person.');
    return other;
  }
  if (body.runAs === 'viewer' || body.viewerMayChoose || viewAs !== undefined) return viewer;
  if (body.runningUser === null) throw new ReportError('INVALID', 'This dashboard has nobody to be viewed as. Edit it and choose a person.');
  if (isViewer(body.runningUser)) return viewer;
  const person = await options.userFor?.(body.runningUser);
  if (!person) throw new ReportError('INVALID', 'The person this dashboard is viewed as is not an active user. Edit the dashboard and choose another one.');
  return person;
}

function chosenFilters(body: DashboardBody, wanted: readonly (number | null)[] = []): (number | null)[] {
  return body.filters.map(({ name, options }, i) => {
    const choice = wanted[i] ?? null;
    if (choice !== null && !options[choice]) throw new ReportError('INVALID', `The filter "${name}" has no such choice.`);
    return choice;
  });
}

function criteriaFor(widget: DashboardWidget, body: DashboardBody, chosen: readonly (number | null)[]): CriterionItem[] {
  return chosen.flatMap((choice, i) => {
    const column = widget.filterColumns[i];
    if (choice === null || !column) return [];
    const { operator, values } = body.filters[i]!.options[choice]!;
    return [{ column, operator, value: values.length === 1 ? values[0]! : values, columnToColumn: false }];
  });
}

export interface DashboardDeps {
  readonly core: ReportCore;
  readonly guard: Guard;
  readonly options: DashboardOptions;
}

/** The reports of the widgets that this person can't open (any more). Numbers stored before that are not theirs to see. */
async function closedReports({ options }: ReportCore, ctx: RunContext, body: DashboardBody): Promise<string[]> {
  const names = new Set(body.widgets.filter(showsReport).flatMap((w) => w.report ?? []));
  const designs = await Promise.all([...names].map(async (name) => ({ name, design: await options.designs().getActive(ctx, { kind: 'report', name }) })));
  return designs.filter((d) => d.design === null).map((d) => d.name).sort();
}

/** The fields that are hidden from this person's role. Numbers stored before one of them was hidden are not theirs to see. */
async function hiddenFields({ options }: ReportCore, ctx: RunContext, user: UserContext): Promise<string[]> {
  const { objects } = await options.models.current(ctx);
  return [...objects.values()].flatMap((o) => o.fields.filter((f) => isHiddenFrom(user, f)).map((f) => `${o.def.name}.${f.name}`)).sort();
}

/** The stored result, or new numbers when there is none yet or `refresh` asks for them. */
export async function showDashboard({ core, guard, options }: DashboardDeps, ctx: RunContext, name: string, request: DashboardRunRequest, refresh: boolean): Promise<DashboardResult> {
  const design = await core.load(ctx, 'dashboard', name);
  const body = readDashboard(design.body as JsonObject);
  const user = await runningUser(body, ctx.user, request.viewAs, options);
  const filters = chosenFilters(body, request.filters);
  const key = resultKey(design, user, filters, await closedReports(core, { ...ctx, user }, body), options.reachOf?.(user), await hiddenFields(core, ctx, user));
  const whole = { dashboard: design, runningUser: { id: user.id, name: nameOf(user) }, filters };

  const known = refresh ? null : await storedResult(ctx.db, key, design.version);
  if (known) return { ...whole, ...known };
  const fresh = { components: await runWidgets(core, guard, { ...ctx, user }, body, filters), asOf: ctx.now.toISOString() };
  await storeResult(ctx.db, key, design, fresh);
  return { ...whole, ...fresh };
}

/** A dashboard that is being edited, with new numbers. Nothing is stored. */
export async function previewDashboard({ core, guard, options }: DashboardDeps, ctx: RunContext, json: JsonObject, request: DashboardRunRequest): Promise<DashboardResult> {
  const problems = new Problems();
  await checkDashboard(core, ctx, json, problems);
  problems.stop();
  const body = readDashboard(json);
  const chosen = await runningUser(body, ctx.user, request.viewAs, options);
  // Whoever edits a dashboard could otherwise look at any figure through the eyes of the person it runs as.
  const user = chosen.id === ctx.user.id || options.mayViewAs?.(ctx.user, chosen) ? chosen : ctx.user;
  const filters = chosenFilters(body, request.filters);
  const asOf = ctx.now.toISOString();
  const dashboard: Design = {
    id: '', kind: 'dashboard', name: '', label: body.title, body: json, version: 0, activeVersion: null, locked: false, lockReason: null, ownerId: null, updatedAt: asOf, updatedBy: ctx.user.id,
  };
  return { dashboard, runningUser: { id: user.id, name: nameOf(user) }, filters, components: await runWidgets(core, guard, { ...ctx, user }, body, filters), asOf };
}

function runWidgets(core: ReportCore, guard: Guard, ctx: RunContext, body: DashboardBody, filters: readonly (number | null)[]): Promise<DashboardResult['components']> {
  return guard.run(ctx, async (own) => {
    const results: Record<string, ReportResult | { readonly error: string }> = {};
    for (const widget of body.widgets.filter(showsReport)) results[widget.id] = await oneWidget(core, own, widget, criteriaFor(widget, body, filters));
    return results;
  });
}

/** One widget that can't be shown says why in its own place; the others still show. */
async function oneWidget(core: ReportCore, ctx: RunContext, widget: DashboardWidget, extra: readonly CriterionItem[]): Promise<ReportResult | { readonly error: string }> {
  try {
    return await runWidget(core, ctx, widget, extra);
  } catch (error) {
    if (error instanceof ReportError) return { error: error.message };
    throw error;
  }
}

export async function checkDashboard(core: ReportCore, ctx: RunContext, json: JsonObject, problems: Problems): Promise<void> {
  const body = readDashboard(json);
  if (body.widgets.length === 0) problems.warn('dashboardGridComponents', 'The dashboard has no widgets yet.');
  if (body.widgets.length > MOST.widgets) problems.error('dashboardGridComponents', `A dashboard can have at most ${MOST.widgets} widgets; this one has ${body.widgets.length}.`);
  if (body.filters.length > MOST.filters) problems.error('dashboardFilters', `A dashboard can have at most ${MOST.filters} filters; this one has ${body.filters.length}.`);
  if (body.runAs === 'specified' && !body.viewerMayChoose && body.runningUser === null) problems.error('runningUser', 'Choose the person the dashboard is viewed as.');
  body.filters.forEach(({ name, options }, i) => {
    const at = `dashboardFilters[${i}]`;
    if (name === '') problems.error(at, 'Every dashboard filter needs a name.');
    if (options.length === 0) problems.error(at, `The filter "${name}" has no choices.`);
    if (options.length > MOST.options) problems.error(at, `A dashboard filter can have at most ${MOST.options} choices.`);
    if (!body.widgets.some((w) => w.filterColumns[i])) problems.warn(at, `The filter "${name}" works on no widget. Choose its field on the widgets.`);
  });
  const ids = body.widgets.map((w) => w.id);
  for (const [i, widget] of body.widgets.entries()) {
    const at = `dashboardGridComponents[${i}]`;
    const { column, width, height, row } = widget.place;
    if (ids.indexOf(widget.id) !== i) problems.error(at, `Two widgets have the same id, "${widget.id}".`);
    if (column < 0 || row < 0 || width < 1 || height < 1 || column + width > body.gridColumns) problems.error(at, `"${widget.title || 'A widget'}" does not fit on the dashboard's ${body.gridColumns} columns.`);
    if (showsReport(widget)) await checkWidget(core, ctx, widget, at, problems);
  }
}
