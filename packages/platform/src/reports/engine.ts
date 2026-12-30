import type { DashboardResult, DashboardRunRequest, DesignProblem, ReportResult, ReportRunRequest } from '../api.js';
import type { FilterItem, JsonObject, RowRule, RunContext, UserContext } from '../contracts.js';
import type { DesignStore } from '../design-store/types.js';
import { DesignSnapshots } from '../design-store/snapshots.js';
import { FieldCipher, masked } from '../records/crypto.js';
import type { FormulaOptions } from '../records/formula.js';
import { Models } from '../records/models.js';
import { readReport, type CriterionItem, type ReportBody } from './body.js';
import { ReportCore } from './core.js';
import { checkDashboard, previewDashboard, showDashboard, type DashboardOptions } from './dashboard.js';
import { reportTypeFields, reportTypes, type ReportTypeFields, type ReportTypeInfo } from './describe.js';
import { Problems } from './errors.js';
import { exportReport, reportObjects, type ReportExportLayout, type ReportExportTable, type ReportObjects } from './export.js';
import { Guard } from './guard.js';

export interface ReportLimits {
  /** Detail rows on the screen. */
  readonly rows: number;
  /** Groups, or cells of a matrix. */
  readonly groups: number;
  readonly exportRows: number;
  readonly statementMs: number;
  /** Reports running at the same time, and how many more may wait. */
  readonly atOnce: number;
  readonly waiting: number;
}

export const REPORT_LIMITS: ReportLimits = { rows: 2000, groups: 10_000, exportRows: 200_000, statementMs: 30_000, atOnce: 4, waiting: 20 };

/** `computed`, `labels`, `encryptionKey`, `maySeeEncrypted` and `designCheckMs` as given to `createPlatform`. */
export interface ReportEngineOptions extends FormulaOptions, DashboardOptions {
  readonly encryptionKey?: Buffer;
  readonly maySeeEncrypted?: (user: UserContext) => boolean;
  readonly designCheckMs?: number;
  readonly limits?: Partial<ReportLimits>;
  /** Objects whose records not everybody may read: no report, dashboard or export shows them, joins them or filters by them. */
  readonly unreported?: readonly string[];
  /** Single records that no report counts, whoever runs it: the numbers are kept and shown to others. */
  readonly rows?: RowRule;
  /** Records that the person a report runs as may not see at all. */
  readonly rowsFor?: (user: UserContext) => RowRule | null;
  /** Whether the person sees records of this object at all. A report type about one they don't see is not there for them. Yes when absent. */
  readonly sees?: (user: UserContext, object: string) => boolean;
}

/** Every method throws `ReportError`, whose message is for the person, when a design can't be used. */
export interface ReportEngine {
  connect(platform: { readonly designs: Pick<DesignStore, 'getActive' | 'listActive'> }): void;
  /** POST /reports/run and GET /reports/:name. */
  run(ctx: RunContext, request: ReportRunRequest): Promise<ReportResult>;
  export(ctx: RunContext, request: ReportRunRequest, layout: ReportExportLayout): Promise<ReportExportTable>;
  /** The objects whose values `export` would put into the file. Reads no records. */
  exportedObjects(ctx: RunContext, request: ReportRunRequest): Promise<ReportObjects>;
  /** GET /dashboards/:name: the stored numbers, or new ones when there are none yet. */
  dashboard(ctx: RunContext, name: string, request?: DashboardRunRequest): Promise<DashboardResult>;
  /** POST /dashboards/:name/refresh. */
  refreshDashboard(ctx: RunContext, name: string, request?: DashboardRunRequest): Promise<DashboardResult>;
  /**
   * A dashboard being edited, with new numbers and nothing stored. The body itself names the person it is viewed as, so
   * the caller lets in only people who may edit dashboards.
   */
  previewDashboard(ctx: RunContext, body: JsonObject, request?: DashboardRunRequest): Promise<DashboardResult>;
  /** Everything wrong with a body that is being edited. Reads no records. */
  validate(ctx: RunContext, kind: 'report' | 'dashboard', body: JsonObject): Promise<readonly DesignProblem[]>;
  reportTypes(ctx: RunContext): Promise<readonly ReportTypeInfo[]>;
  /** Also for a type without a design: `Lead`, or `Lead$Task.WhoId` for leads with their tasks. */
  reportTypeFields(ctx: RunContext, name: string): Promise<ReportTypeFields>;
  /** For each of these reports: false when a report type it is made of is about an object that the person doesn't see. */
  openFor(ctx: RunContext, reports: readonly JsonObject[]): Promise<readonly boolean[]>;
}

const asCriterion = ({ field, operator, value }: FilterItem): CriterionItem => ({
  column: field, operator, value: Array.isArray(value) ? value.map(String) : value === null || value === undefined ? '' : String(value), columnToColumn: false,
});

export function createReportEngine(options: ReportEngineOptions = {}): ReportEngine {
  const limits = { ...REPORT_LIMITS, ...options.limits };
  const cipher = new FieldCipher(options.encryptionKey ?? null);
  let designs: Pick<DesignStore, 'getActive' | 'listActive'> | null = null;
  const core = new ReportCore({
    formulas: { computed: options.computed, labels: options.labels }, limits: { rows: limits.rows, groups: limits.groups }, unreported: new Set(options.unreported), rows: options.rows, rowsFor: options.rowsFor, sees: options.sees,
    // These copies don't hear of a change made through the platform, so the numbers are asked for each time.
    models: new Models(new DesignSnapshots(options.designCheckMs ?? 0)),
    designs: () => {
      if (!designs) throw new Error('The report engine is not connected to the platform yet.');
      return designs;
    },
    deps: {
      reveal: (ctx, field, stored) => {
        const plain = cipher.decrypt(stored);
        return options.maySeeEncrypted?.(ctx.user) ? plain : masked(field, plain);
      },
    },
  });
  const guard = new Guard(limits);
  const dashboards = { core, guard, options };

  /** The report asked for, with the changes of this look. */
  const asked = async (ctx: RunContext, { name, body, showDetails, sort }: ReportRunRequest): Promise<{ readonly name: string; readonly body: ReportBody }> => {
    const saved = body ? { name: name ?? '', body: readReport(body) } : await core.readSaved(ctx, name ?? '').then(({ design, body: own }) => ({ name: design.name, body: own }));
    return {
      name: saved.name,
      body: { ...saved.body, show: { ...saved.body.show, details: showDetails ?? saved.body.show.details }, sort: sort ? { column: sort.field, descending: sort.direction === 'desc' } : saved.body.sort },
    };
  };

  return {
    connect: (platform) => { designs = platform.designs; },
    run: (ctx, request) => guard.run(ctx, async (inside) => {
      const { name, body } = await asked(inside, request);
      const problems = new Problems();
      const prepared = await core.prepare(inside, body, problems, request.filters?.map(asCriterion));
      problems.stop();
      return core.run(prepared!, name, body.show.details, problems);
    }),
    async export(ctx, request, layout) {
      const { body } = await asked(ctx, request);
      const problems = new Problems();
      const prepared = await core.prepare(ctx, { ...body, chart: null }, problems, request.filters?.map(asCriterion));
      problems.stop();
      return exportReport(prepared!, body.label, ctx, layout, { guard, deps: core.options.deps, maxRows: limits.exportRows, maxGroups: limits.groups });
    },
    async exportedObjects(ctx, request) {
      const { body } = await asked(ctx, request);
      const problems = new Problems();
      const prepared = await core.prepare(ctx, { ...body, chart: null }, problems, request.filters?.map(asCriterion));
      problems.stop();
      return reportObjects(prepared!);
    },
    dashboard: (ctx, name, request = {}) => showDashboard(dashboards, ctx, name, request, false),
    refreshDashboard: (ctx, name, request = {}) => showDashboard(dashboards, ctx, name, request, true),
    previewDashboard: (ctx, body, request = {}) => previewDashboard(dashboards, ctx, body, request),
    async validate(ctx, kind, json) {
      const problems = new Problems();
      if (kind === 'dashboard') {
        await checkDashboard(core, ctx, json, problems);
        return problems.list;
      }
      const body = readReport(json);
      if (body.columns.length === 0 && !body.joined) problems.warn('columns', 'The report has no columns yet, so only groups and totals show.');
      await core.prepare(ctx, body, problems);
      return problems.list;
    },
    reportTypes: (ctx) => reportTypes(core, ctx),
    reportTypeFields: (ctx, name) => reportTypeFields(core, ctx, name),
    async openFor(ctx, reports) {
      const asked = new Map<string, Promise<boolean>>();
      const isClosed = (name: string): Promise<boolean> => asked.get(name) ?? asked.set(name, core.closedTo(ctx, name)).get(name)!;
      return Promise.all(reports.map(async (report) => {
        const body = readReport(report);
        const names = body.joined ? body.blocks.map((b) => b.body.reportType || body.reportType) : [body.reportType];
        return !(await Promise.all(names.map(isClosed))).some(Boolean);
      }));
    },
  };
}
