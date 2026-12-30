import type { ReportResult } from '../api.js';
import type { Design, JsonObject, RowRule, RunContext, UserContext } from '../contracts.js';
import type { DesignStore } from '../design-store/types.js';
import type { FormulaOptions } from '../records/formula.js';
import type { Models } from '../records/models.js';
import type { QueryDeps } from '../records/query/run.js';
import { mayRead } from '../records/access.js';
import { allRules } from '../records/row-rules.js';
import { readReport, text, type CriterionItem, type ReportBody } from './body.js';
import { plainMessage, ReportError, type Problems } from './errors.js';
import { planJoined, runJoined, type JoinedPlan } from './joined.js';
import { planReport, type ReportPlan } from './plan.js';
import { runReport, type RunLimits } from './run.js';
import { automaticType, ReportSchema } from './schema.js';

export interface CoreOptions {
  readonly formulas: FormulaOptions;
  readonly models: Models;
  readonly designs: () => Pick<DesignStore, 'getActive' | 'listActive'>;
  readonly deps: Pick<QueryDeps, 'reveal'>;
  readonly limits: RunLimits;
  readonly unreported: ReadonlySet<string>;
  readonly rows?: RowRule;
  readonly rowsFor?: (user: UserContext) => RowRule | null;
  readonly sees?: (user: UserContext, object: string) => boolean;
}

export type Prepared = { readonly kind: 'single'; readonly plan: ReportPlan } | { readonly kind: 'joined'; readonly plan: JoinedPlan };

/** What reports, dashboards and exports share: designs in, plans and results out. */
export class ReportCore {
  constructor(readonly options: CoreOptions) {}

  /** The active version. The store answers as if another person's private report were not there. */
  async load(ctx: RunContext, kind: 'report' | 'dashboard', name: string): Promise<Design> {
    const design = await this.options.designs().getActive(ctx, { kind, name }) as Design | null;
    if (!design) throw new ReportError('NOT_FOUND', `There is no ${kind} named "${name}". It may have been deleted.`);
    return design;
  }

  /** Whether the person sees records of this object at all. Yes where nobody says otherwise. */
  sees(ctx: Pick<RunContext, 'user'>, object: string): boolean {
    return this.options.sees?.(ctx.user, object) !== false;
  }

  /** `whoever`: as for somebody who sees every object, to tell a type that is closed from one that is not there. */
  async schema(ctx: RunContext, name: string, whoever = false): Promise<ReportSchema> {
    const model = await this.options.models.current(ctx);
    const design = name === '' ? null : await this.options.designs().getActive(ctx, { kind: 'reportType', name }) as Design | null;
    // Rows that are joined by a lookup tell what is in it, and a type about an object that is closed to the person is not there for them.
    const open = (schema: ReportSchema): boolean => [...schema.tables, ...schema.ups].every(({ lookup }) => lookup === null || mayRead(ctx, lookup)) && (whoever || schema.tables.every((table) => this.sees(ctx, table.object.def.name)));
    const made = design && new ReportSchema(model, design.name, design.label, design.body as JsonObject, this.options.unreported);
    if (made && open(made)) return made;
    const automatic = made ? null : automaticType(model, name);
    const schema = automatic && new ReportSchema(model, name, automatic.label, automatic.body, this.options.unreported);
    if (!schema || !open(schema)) throw new ReportError('INVALID', name === '' ? 'Pick a report type first.' : `There is no report type named "${name}".`);
    return schema;
  }

  /** The report type is there, and the person doesn't see one of the objects it is about. */
  async closedTo(ctx: RunContext, name: string): Promise<boolean> {
    const whole = await this.schema(ctx, name, true).catch((error: unknown) => { if (error instanceof ReportError) return null; throw error; });
    return whole !== null && !whole.tables.every((table) => this.sees(ctx, table.object.def.name));
  }

  /** Null only when `problems` has an error that leaves nothing to plan. */
  async prepare(ctx: RunContext, body: ReportBody, problems: Problems, extra: readonly CriterionItem[] = []): Promise<Prepared | null> {
    const names = body.joined ? body.blocks.map((b) => b.body.reportType || body.reportType) : [body.reportType];
    const schemas = new Map<string, ReportSchema | ReportError>();
    for (const name of names) {
      if (schemas.has(name)) continue;
      try {
        schemas.set(name, await this.schema(ctx, name));
      } catch (error) {
        schemas.set(name, new ReportError('INVALID', plainMessage(error)));
      }
    }
    const single = (own: ReportBody, path: string): ReportPlan | null => {
      const schema = schemas.get(own.reportType)!;
      if (!(schema instanceof ReportError)) return planReport({ ctx: { ...ctx, rows: allRules(this.options.rows, this.options.rowsFor?.(ctx.user)) }, schema, options: this.options.formulas, body: own, extra, path }, problems);
      problems.error(`${path}reportType`, schema.message);
      return null;
    };
    if (body.joined) return { kind: 'joined', plan: planJoined(body, single, problems) };
    const plan = single(body, '');
    return plan && { kind: 'single', plan };
  }

  async run(prepared: Prepared, name: string, details: boolean, problems: Problems): Promise<ReportResult> {
    const { limits, deps } = this.options;
    return prepared.kind === 'joined' ? runJoined(prepared.plan, name, { details, limits, deps }, problems.list) : runReport(prepared.plan, name, { details, limits, deps }, problems.list);
  }

  async readSaved(ctx: RunContext, name: string): Promise<{ readonly design: Design; readonly body: ReportBody }> {
    const design = await this.load(ctx, 'report', name);
    return { design, body: readReport(withLabel(design)) };
  }
}

/** The design's own label wins over the `name` in its body. */
export const withLabel = (design: Design): JsonObject => {
  const body = design.body as JsonObject;
  return { ...body, name: design.label || text(body['name']) || design.name };
};
