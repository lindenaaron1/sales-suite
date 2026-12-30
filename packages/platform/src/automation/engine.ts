import type { RunContext, SaveHook } from '../contracts.js';
import type { Platform } from '../platform.js';
import { inTransaction } from '../db/database.js';
import { debugFlow, type DebugRequest, type DebugResult } from './debug.js';
import { newInterview, Programs } from './driver.js';
import { EngineCore, type EngineOptions } from './engine-core.js';
import { finish, runDue, type DueOptions } from './jobs.js';
import type { FlowElement } from './metadata.js';
import { designFlows } from './provider.js';
import { elementsOfPath, objectsRead } from './reach.js';
import { Run, type FlowRecords } from './run.js';
import { outputsOf, Sessions } from './sessions.js';
import { sqlAutomationStore } from './store.js';
import { automationHook } from './triggered.js';
import { FlowError, type FailedRun, type FlowProvider, type FlowSource, type FlowValue, type Interview, type InvocableAction } from './types.js';
import { validateFlow, type FlowProblem } from './validate.js';

export interface AutomationOptions extends Partial<Omit<EngineOptions, 'provider' | 'records' | 'logDb'>>, Pick<EngineOptions, 'logDb'> {
  /** Automations from elsewhere than the platform's designs (tests). */
  readonly provider?: FlowProvider;
}

export interface AutomationEngine {
  /** Give it to `createPlatform` as the first hook; then call `connect`. */
  readonly hook: SaveHook;
  readonly screens: Sessions;
  readonly actions: readonly InvocableAction[];
  connect(platform: Pick<Platform, 'records' | 'designs'>): void;
  /** Runs an automation without screens, in the caller's transaction or one of its own. Throws `FlowError`. */
  run(ctx: RunContext, name: string, inputs?: { readonly [name: string]: FlowValue }): Promise<{ readonly [name: string]: FlowValue }>;
  debug(ctx: RunContext, request: DebugRequest): Promise<DebugResult>;
  /** The job, every few minutes: scheduled paths, waits, schedule-triggered automations. Returns how many ran. */
  runDue(ctx: RunContext, options: DueOptions): Promise<number>;
  validate(ctx: RunContext, source: FlowSource): Promise<FlowProblem[]>;
  /** Every element that a scheduled path of the active version may come to, also in its subflows: what it may do later. */
  elementsOfPath(ctx: RunContext, flow: string, path: string): Promise<readonly FlowElement[]>;
  /** The objects whose records a version (or the active one) finds or is handed, also in its subflows: what its screens may show. */
  objectsRead(ctx: RunContext, flow: string, version?: number): Promise<ReadonlySet<string>>;
  failures(ctx: RunContext, filter?: { readonly flow?: string; readonly limit?: number }): Promise<readonly FailedRun[]>;
  /** The runs that stopped before a deletion and wait for the person, and what becomes of those of one automation (its id). */
  heldRuns(ctx: RunContext): Promise<readonly Interview[]>;
  release(ctx: RunContext, flow: string, goOn: boolean): Promise<void>;
  /** For the daily job: screens that nobody went on with for a week, and failed runs older than three months. */
  purge(ctx: RunContext): Promise<void>;
  /** Resolves when every failed run seen so far is in the log. */
  idle(): Promise<void>;
}

export function createAutomationEngine(options: AutomationOptions): AutomationEngine {
  let platform: Pick<Platform, 'records' | 'designs'> | null = null;
  const connected = (): Pick<Platform, 'records' | 'designs'> => {
    if (!platform) throw new Error('The automation engine is not connected to the platform yet.');
    return platform;
  };
  const core = new EngineCore({
    ...options, provider: options.provider ?? designFlows(() => connected().designs), store: options.store ?? sqlAutomationStore,
    orgTimeZone: options.orgTimeZone ?? (() => Intl.DateTimeFormat().resolvedOptions().timeZone), records: (): FlowRecords => connected().records,
  });
  return {
    hook: automationHook(core),
    screens: new Sessions(core),
    actions: options.actions ?? [],
    connect: (to) => { platform = to; },
    async run(ctx, name, inputs = {}) {
      const program = await core.program(ctx, name);
      if (!program) throw new Error(`The automation ${name} isn't active or doesn't exist.`);
      try {
        return await inTransaction(ctx.db, async (db) => {
          const run = new Run(core.deps, { ...ctx, db });
          run.rollBack = async () => { await db.query('ROLLBACK TO SAVEPOINT flow_run'); };
          await db.query('SAVEPOINT flow_run');
          const programs = new Programs(run);
          programs.add(program);
          const interview = newInterview(run, program, inputs);
          await finish(core, run, programs, [interview]);
          if (interview.failure) throw new FlowError(interview.failure);
          return outputsOf(program, interview);
        });
      } catch (error) {
        if (error instanceof FlowError) core.log(ctx, error.failure, null, 'autolaunched');
        throw error;
      }
    },
    debug: (ctx, request) => debugFlow(core, ctx, request),
    runDue: (ctx, due) => runDue(core, ctx, due),
    validate: async (ctx, source) => validateFlow(core.prepare(source, await core.refresh(ctx)), await core.active(ctx)),
    elementsOfPath: (ctx, flow, path) => elementsOfPath((inner, name) => core.program(inner, name), ctx, flow, path),
    objectsRead: (ctx, flow, version) => objectsRead((inner, name, of) => core.program(inner, name, of), ctx, flow, version),
    failures: (ctx, filter) => core.options.store.failures(ctx, filter),
    heldRuns: (ctx) => core.options.store.heldRuns(ctx),
    release: (ctx, flow, goOn) => core.options.store.release(ctx, flow, goOn),
    purge: (ctx) => core.options.store.purge(ctx),
    idle: () => core.idle(),
  };
}
