import { SAID } from '../api.js';
import { SaveError, type Json, type RecordChange, type RecordValues, type RunContext, type UserContext } from '../contracts.js';
import { inTransaction, rolledBack } from '../db/database.js';
import { DesignError } from '../design-store/types.js';
import { newInterview, Programs } from './driver.js';
import type { EngineCore } from './engine-core.js';
import { finish } from './jobs.js';
import { Effects, MustAsk, settle, type Question } from './permission.js';
import type { Program } from './program.js';
import { NeedsLookup, Run } from './run.js';
import { outputsOf } from './sessions.js';
import { meets, saveError, triggerFor } from './triggered.js';
import { FlowError, type FlowSource, type FlowValue, type TraceStep } from './types.js';

export interface DebugRequest {
  readonly name: string;
  readonly version?: number;
  /** A body that is not saved yet. */
  readonly draft?: FlowSource;
  readonly inputs?: { readonly [name: string]: FlowValue };
  readonly runAs?: UserContext;
  /** Undoes every change at the end. On unless switched off. */
  readonly rollback?: boolean;
  /** For a record-triggered automation: the record, and the values it is changed to in this rehearsal. */
  readonly record?: { readonly id?: string; readonly values?: RecordValues };
  /** A scheduled path to run in place of the immediate one. */
  readonly path?: string;
  readonly skipEntryConditions?: boolean;
  /** As at the start of an automation with screens, for a run that isn't undone. */
  readonly about?: Json;
  readonly confirmed?: number | null;
}

export interface DebugResult {
  readonly status: 'finished' | 'failed' | 'waiting' | 'notEntered';
  readonly trace: readonly TraceStep[];
  readonly message: string | null;
  readonly outputs: { readonly [name: string]: FlowValue };
  /** The triggering record at the end, for automations that run before a save. */
  readonly record: RecordValues | null;
  readonly changed: readonly { readonly object: string; readonly id: string }[];
  /** In place of everything else: nothing has run. */
  readonly question?: Question;
}

/** Runs an automation without screens once and tells what every element did. */
export async function debugFlow(core: EngineCore, given: RunContext, request: DebugRequest): Promise<DebugResult> {
  const program = request.draft ? core.prepare(request.draft, await core.refresh(given)) : await core.program(given, request.name, request.version);
  if (!program) throw new DesignError('NOT_FOUND', `The automation ${request.name} doesn't exist.`);
  const trace: TraceStep[] = [];
  const rollback = request.rollback !== false;
  const ctx: RunContext = { ...given, user: request.runAs ?? given.user, ...(rollback && { dryRun: true }) };
  const work = (db: RunContext['db']): Promise<DebugResult> => once(core, { ...ctx, db }, program, request, trace, rollback);
  try {
    return await (rollback ? rolledBack(ctx.db, work) : inTransaction(ctx.db, work));
  } catch (error) {
    if (error instanceof MustAsk) return { status: 'notEntered', trace: [], message: null, outputs: {}, record: null, changed: [], question: await core.options.permission!.question(given, error.click) };
    if (!(error instanceof FlowError)) throw error;
    return { status: 'failed', trace, message: error.failure.custom?.message ?? error.failure.message, outputs: {}, record: null, changed: [] };
  }
}

async function once(core: EngineCore, ctx: RunContext, program: Program, request: DebugRequest, trace: TraceStep[], rehearsal: boolean): Promise<DebugResult> {
  const run = new Run(core.deps, ctx, { trace, rehearsal, effects: rehearsal ? null : new Effects() });
  const programs = new Programs(run);
  programs.add(program);
  const { start } = program.source.body;
  const phase = start?.triggerType === 'RecordBeforeSave' ? 'before' : request.path ? 'path' : 'after';
  const asked = start?.object && request.record ? await changeFor(run, start.object, request.record) : null;
  const change = asked?.isNew && phase !== 'before' && rehearsal ? await savedFirst(run, program, asked) : asked;
  const trigger = change && triggerFor(phase, change);
  if (trigger && !request.skipEntryConditions) {
    const entered = await settled(run, program, () => meets(run, program, trigger));
    trace.push({ flow: program.name, element: '$start', label: 'Start', kind: 'Start', lines: [entered ? 'The record meets the entry conditions.' : 'The record does not meet the entry conditions.'] });
    if (!entered) return { status: 'notEntered', trace, message: null, outputs: {}, record: null, changed: [] };
  }
  const path = request.path ? start?.scheduledPaths?.find((p) => (p.name ?? 'AsyncAfterCommit') === request.path) : undefined;
  const interview = newInterview(run, program, request.inputs ?? {}, trigger, path ? path.connector?.targetReference ?? null : undefined);
  await finish(core, run, programs, [interview]);
  if (interview.failure) {
    trace.push({ flow: program.name, element: '$end', label: 'Error', kind: 'Error', lines: [trigger ? saveError(interview.failure).message : interview.failure.message], failed: true });
    throw new FlowError(interview.failure);
  }
  await settle(core, run, interview, request.about ?? null, request.confirmed ?? null);
  return {
    status: interview.status === 'waiting' ? 'waiting' : 'finished', trace, message: null, outputs: outputsOf(program, interview),
    record: phase === 'before' ? trigger?.change.record.values ?? null : null, changed: [...run.changed].map(([id, object]) => ({ object, id })),
  };
}

async function settled<T>(run: Run, program: Program, work: () => T): Promise<T> {
  for (;;) {
    try {
      return work();
    } catch (error) {
      if (!(error instanceof NeedsLookup)) throw error;
      await run.load([error], program);
    }
  }
}

/** After a save the new record exists, and the automation may change it: the rehearsal saves it too, and undoes that with the rest. */
async function savedFirst(run: Run, program: Program, change: RecordChange): Promise<RecordChange> {
  const { object, record: { values } } = change;
  try {
    const made = await inTransaction(run.ctx.db, (db) => run.deps.records.create({ ...run.system, db, withoutAutomations: true }, object, values));
    return { ...change, record: { id: made.id, object, values: { ...made.values, Id: made.id } } };
  } catch (error) {
    if (!(error instanceof SaveError)) throw error;
    const why = error.errors.map(({ field, message }) => {
      const label = field && `${program.deps.catalog.path(object, [field])?.field.label ?? field}: `;
      // Some messages begin with the field themselves.
      return label && !message.startsWith(label) ? label + message : message;
    }).join(' ');
    run.trace?.push({ flow: program.name, element: '$start', label: 'Start', kind: 'Start', lines: [`${SAID.recordNotSaved} ${why}`] });
    return change;
  }
}

async function changeFor(run: Run, object: string, record: NonNullable<DebugRequest['record']>): Promise<RecordChange> {
  const found = record.id ? await run.deps.records.get(run.system, object, record.id) : null;
  if (record.id && !found) throw new DesignError('NOT_FOUND', 'This record was deleted or doesn\'t exist.');
  const id = found?.id ?? '';
  return {
    object, isNew: !found, old: found && { id, object, values: { ...found.values } },
    record: { id, object, values: { ...found?.values, ...record.values, ...(found ? { Id: id } : {}) } },
  };
}
