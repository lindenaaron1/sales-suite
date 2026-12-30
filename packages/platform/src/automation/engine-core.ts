import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db, FieldError, RunContext } from '../contracts.js';
import { DesignSnapshots } from '../design-store/snapshots.js';
import type { ComputedFunction } from '../formula/index.js';
import { Models } from '../records/models.js';
import type { Budget } from './budget.js';
import { Catalog } from './catalog.js';
import { byOrder, type InOrder } from './order.js';
import { matchesPattern } from './pattern.js';
import type { Effects, Permission } from './permission.js';
import { actionKey, Program } from './program.js';
import type { FlowRecords, RunDeps } from './run.js';
import type { RenderedScreen } from './screens.js';
import type { AutomationStore, FailedRun, FlowError, FlowProvider, FlowSource, FlowValue, InvocableAction, TraceStep } from './types.js';

export interface EngineOptions {
  readonly provider: FlowProvider;
  readonly store: AutomationStore;
  readonly records: () => FlowRecords;
  readonly actions?: readonly InvocableAction[];
  readonly computed?: Readonly<Record<string, ComputedFunction>>;
  readonly labels?: Readonly<Record<string, string>>;
  /** Where failed runs are written, outside the transaction that is undone. */
  readonly logDb: Db;
  /** The time zone of the program, for the start time of automations on a schedule. */
  readonly orgTimeZone: () => string;
  /** False for an automation whose work something else does: its triggers and schedules then start nothing. Asked at every save. */
  readonly runs?: (name: string) => boolean;
  /** Runs before a screen automation starts and reads its first record; not in a debug run that undoes its changes. */
  readonly beforeScreens?: (ctx: RunContext, name: string, recordId: string | null) => Promise<void>;
  /** Looks at the answers of a screen that the automation itself accepts, by component. Its errors show at their component. */
  readonly checkAnswers?: (name: string, values: { readonly [component: string]: FlowValue }) => readonly FieldError[];
  /** Runs after the automation went on from an answered screen, in the same transaction, whatever it did with the answers; when it failed, once its work is undone. `flow` is the automation whose screen it was. `recordId` is the record the run was started on, also when the automation changed its own variable; the same in the other options. */
  readonly afterAnswers?: (ctx: RunContext, recordId: string | null, values: { readonly [component: string]: FlowValue }, flow: string) => Promise<void>;
  /** Looks at a screen right before the person sees it, each time, in the transaction of the click; what it gives back is shown. `flows` are the automation and the ones it called to get there. */
  readonly onScreen?: (ctx: RunContext, flows: readonly string[], recordId: string | null, drawn: RenderedScreen) => Promise<RenderedScreen>;
  /** Decides about what automations delete, and what one that a person starts changes. Without it everything is allowed. */
  readonly permission?: Permission;
  /** Called when the log itself cannot be written. */
  readonly onLogError?: (error: unknown) => void;
}

/** What nested saves need to know about the automations they came from. */
export interface Running {
  /** `flow|record id` of the record-triggered runs in progress: a run is not started again from within itself. */
  readonly active: ReadonlySet<string>;
  readonly trace: TraceStep[] | null;
  readonly rehearsal: boolean;
  readonly budget: Budget;
  readonly effects: Effects | null;
}

/** The prepared automations of one state of the designs, and what all kinds of runs share. */
export class EngineCore {
  readonly actions: ReadonlyMap<string, InvocableAction>;
  readonly running = new AsyncLocalStorage<Running>();
  private readonly models = new Models(new DesignSnapshots(0));
  private stamp: { readonly model: object; readonly flows: string | number } | null = null;
  private catalogNow: Catalog | null = null;
  private programs = new Map<string, Program>();
  private activeNow: readonly Program[] | null = null;
  private readonly logging = new Set<Promise<void>>();

  constructor(readonly options: EngineOptions) {
    this.actions = new Map((options.actions ?? []).map((a) => [actionKey(a.type, a.name), a]));
  }

  get deps(): RunDeps {
    return { records: this.options.records(), actions: this.actions, program: (ctx, name, version) => this.program(ctx, name, version), nameOf: (ctx, id) => this.options.provider.nameOf(ctx, id), mayDelete: async (ctx, flow) => await this.options.permission?.mayDelete(ctx, flow) ?? true, matches: matchesPattern };
  }

  /** Drops what was prepared when a design has changed since. */
  async refresh(ctx: RunContext): Promise<Catalog> {
    const model = await this.models.current(ctx);
    const flows = await this.options.provider.stamp(ctx);
    if (!this.catalogNow || this.stamp?.model !== model || this.stamp.flows !== flows) {
      this.catalogNow = new Catalog(model.objects);
      this.programs = new Map();
      this.activeNow = null;
      this.stamp = { model, flows };
    }
    return this.catalogNow;
  }

  prepare(source: FlowSource, catalog: Catalog): Program {
    return new Program(source, {
      catalog, actions: this.actions, ...(this.options.computed ? { computed: this.options.computed } : {}), ...(this.options.labels ? { labels: this.options.labels } : {}),
    });
  }

  async program(ctx: RunContext, name: string, version?: number): Promise<Program | null> {
    const catalog = await this.refresh(ctx);
    const key = `${name.toLowerCase()}@${version ?? 'active'}`;
    const known = this.programs.get(key);
    if (known) return known;
    const source = await this.options.provider.get(ctx, name, version);
    if (!source) return null;
    const program = this.prepare(source, catalog);
    this.programs.set(key, program);
    this.programs.set(`${name.toLowerCase()}@${source.version}`, program);
    return program;
  }

  async active(ctx: RunContext): Promise<readonly Program[]> {
    const catalog = await this.refresh(ctx);
    this.activeNow ??= (await this.options.provider.active(ctx)).map((s) => this.prepare(s, catalog)).sort(inOrder);
    const { runs } = this.options;
    return runs ? this.activeNow.filter((p) => runs(p.name)) : this.activeNow;
  }

  /** Writes failed runs without holding up the caller, whose transaction may be about to be undone. */
  log(ctx: RunContext, error: FlowError['failure'], recordId: string | null, kind: FailedRun['kind']): void {
    if (ctx.dryRun || this.running.getStore()?.trace) return;
    const { custom, ...failure } = error;
    if (custom) return;
    const run: FailedRun = { ...failure, at: ctx.now.toISOString(), userId: ctx.user.id, recordId, source: ctx.source, kind };
    const written = this.options.store.logFailure({ ...ctx, db: this.options.logDb }, run).catch((e: unknown) => this.options.onLogError?.(e));
    this.logging.add(written);
    void written.finally(() => this.logging.delete(written));
  }

  async idle(): Promise<void> {
    await Promise.all(this.logging);
  }
}

const placed = ({ name, source }: Program): InOrder => ({ name, order: source.body.triggerOrder ?? null, createdAt: source.createdAt });
const inOrder = (a: Program, b: Program): number => byOrder(placed(a), placed(b));
