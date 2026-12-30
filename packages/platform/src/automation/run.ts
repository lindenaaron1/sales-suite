import type { RecordsService, RecordValues, RunContext, UserContext } from '../contracts.js';
import type { Records } from '../records/index.js';
import { Budget } from './budget.js';
import type { Effects } from './permission.js';
import type { Program } from './program.js';
import type { InvocableAction, TraceStep } from './types.js';

/** A record reached through a lookup is needed first; the caller fetches it for all runs at once and tries again. */
export class NeedsLookup extends Error {
  constructor(readonly object: string, readonly id: string) {
    super(`${object} ${id} is not loaded`);
  }
}

/** The records service; without `saveMany` records are saved one by one. */
export type FlowRecords = RecordsService & Partial<Pick<Records, 'saveMany' | 'lock'>>;

export interface RunDeps {
  readonly records: FlowRecords;
  readonly actions: ReadonlyMap<string, InvocableAction>;
  /** The prepared version; the active one when none is asked for. */
  program(ctx: RunContext, name: string, version?: number): Promise<Program | null>;
  /** The name that an automation has now; null when it was deleted. */
  nameOf(ctx: RunContext, id: string): Promise<string | null>;
  /** Whether an automation may delete while nobody watches. */
  mayDelete(ctx: RunContext, flow: string): Promise<boolean>;
  /** Tests a text with a pattern somebody wrote, for a limited time: `pattern.ts`, which a browser can't load. */
  matches(pattern: string, value: string): boolean;
}

/** What the automations of one save batch, one screen step or one debug run share. */
export class Run {
  ctx: RunContext;
  readonly trace: TraceStep[] | null;
  /** By id: the stored fields of records reached through lookups. Null: there is no such record. */
  private readonly loaded = new Map<string, RecordValues | null>();
  /** Set where Roll Back Records may undo: undoes everything since the step began. */
  rollBack: (() => Promise<void>) | null = null;
  /** Every change is undone at the end. */
  readonly rehearsal: boolean;
  /** Records this run saved, for the page to refresh. */
  readonly changed = new Map<string, string>();
  /** That of the outermost run, once this one is driven inside another. */
  budget = new Budget();
  /** For a run that a person started, also in the automations that its saves set off: what they delete and change. */
  effects: Effects | null;
  /** A save of another run set it off. */
  isInside = false;

  constructor(readonly deps: RunDeps, ctx: RunContext, options: { readonly trace?: TraceStep[] | null; readonly rehearsal?: boolean; readonly effects?: Effects | null } = {}) {
    this.ctx = ctx;
    this.trace = options.trace ?? null;
    this.rehearsal = options.rehearsal === true;
    this.effects = options.effects ?? null;
  }

  /** The context for reads and writes an automation makes: it acts for the system, not within one person's field access. */
  get system(): RunContext {
    return this.ctx.source === 'automation' ? this.ctx : { ...this.ctx, source: 'automation' };
  }

  /** What a rollback cannot undo is not done in a run that is rolled back. */
  leavesOut(action: InvocableAction | undefined): boolean {
    return (this.rehearsal || this.ctx.dryRun === true) && action?.leavesDatabase === true;
  }

  get user(): UserContext {
    return this.ctx.user;
  }

  related(object: string, id: string): RecordValues | null {
    const values = this.loaded.get(id);
    if (values === undefined) throw new NeedsLookup(object, id);
    return values;
  }

  async load(needs: readonly NeedsLookup[], program: Program): Promise<void> {
    const byObject = new Map<string, Set<string>>();
    for (const { object, id } of needs) byObject.set(object, (byObject.get(object) ?? new Set()).add(id));
    for (const [object, ids] of byObject) {
      const fields = (program.deps.catalog.find(object)?.fields ?? []).filter((f) => f.type !== 'formula' && f.type !== 'address' && f.type !== 'location').map((f) => f.name);
      const { records } = await this.deps.records.query(this.system, { object, fields, includeDeleted: true, filters: [{ field: 'Id', operator: 'in', value: [...ids] }] });
      for (const id of ids) this.loaded.set(id, null);
      for (const record of records) this.loaded.set(record.id, record.values);
    }
  }

  /** After a save: what was read before may be old now. */
  forget(): void {
    this.loaded.clear();
  }

  /** The signed-in person's own record was changed: `$User` shows it from here on. */
  userChanged(values: RecordValues): void {
    this.ctx = { ...this.ctx, user: { ...this.ctx.user, values: { ...this.ctx.user.values, ...values } } };
  }
}
