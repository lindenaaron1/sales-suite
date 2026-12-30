import { SaveError, type JsonObject, type RecordChange, type RefusedRecords, type RunContext, type SaveHook } from '../contracts.js';
import { inTransaction } from '../db/database.js';
import { fail as failRun, priorScope } from './advance.js';
import { driveInside, newInterview, Programs } from './driver.js';
import type { EngineCore } from './engine-core.js';
import { FormulaFault } from './formulas.js';
import { randomUUID } from 'node:crypto';
import type { FlowCondition } from './metadata.js';
import type { Program } from './program.js';
import { waitJob } from './jobs.js';
import { NeedsLookup, Run } from './run.js';
import { DAY, isOver, pathTime } from './schedule.js';
import { Scope } from './scope.js';
import { WAIT_AFTER_SAVE } from './validate.js';
import type { FlowFailure, FlowJob, Interview, Trigger } from './types.js';

type Phase = 'before' | 'after' | 'delete';
const TRIGGERS: Record<Phase, string> = { before: 'RecordBeforeSave', after: 'RecordAfterSave', delete: 'RecordBeforeDelete' };

type History = WeakMap<RecordChange, { readonly ran: readonly Program[]; readonly stopped?: FlowFailure }>;

const failureOf = ({ name, source }: Program, message: string, elementLabel: string | null = null): FlowFailure =>
  ({ flow: name, flowLabel: source.label, version: source.version, element: null, elementLabel, message });

/** The run list leaves a Custom Error out, because it is meant for the person who saves. One that counted for nothing is a failure like others. */
function withoutCustom({ custom: _, ...failure }: FlowFailure): FlowFailure {
  return failure;
}

/** Runs record-triggered automations around saves. */
export function automationHook(core: EngineCore): SaveHook {
  /** What ran before the save, until it is known whether the record is saved without it. */
  const had: History = new WeakMap();
  const run = (phase: Phase) => (ctx: RunContext, changes: readonly RecordChange[]) => runTriggered(core, ctx, phase, changes, had);
  return {
    name: 'automations',
    mayFail: true,
    beforeSaveMany: run('before'),
    afterSaveMany: run('after'),
    overruled(ctx, change, errors) {
      const { ran = [], stopped } = had.get(change) ?? {};
      const said = errors.map((e) => e.message).join(' ');
      // Any other failure is in the list already.
      if (stopped?.custom) core.log(ctx, withoutCustom(stopped), change.record.id, 'record');
      if (!stopped) for (const program of ran) core.log(ctx, failureOf(program, `The record was saved without what the automations set before the save: ${said}`), change.record.id, 'record');
    },
    hearsDelete: async (ctx, object) => (await core.active(ctx)).some((program) => starts(program, 'delete', object)),
    async afterDelete(ctx, change) {
      const refused = await runTriggered(core, ctx, 'delete', [change], had);
      const error = refused.get(change.record.id);
      if (error) throw error;
    },
  };
}

function starts({ source: { body: { start } } }: Program, phase: Phase, object: string): boolean {
  return start?.triggerType === TRIGGERS[phase] && start.object?.toLowerCase() === object.toLowerCase();
}

function applies(program: Program, phase: Phase, object: string, change: RecordChange): boolean {
  if (!starts(program, phase, object)) return false;
  if (phase === 'delete') return true;
  const start = program.source.body.start!;
  return start.recordTriggerType === 'CreateAndUpdate' || start.recordTriggerType === (change.isNew ? 'Create' : 'Update');
}

export function triggerFor(phase: Trigger['phase'], change: RecordChange): Trigger {
  // Before a save the automation changes the record itself; later it works on a copy of its own.
  const own = phase === 'before' ? change : { ...change, record: { ...change.record, values: { ...change.record.values } } };
  return { phase, object: change.object, change: own, original: { ...change.record.values } };
}

/** True when the record meets the entry conditions, and with "only when updated to meet", when it did not before. */
export function meets(run: Run, program: Program, trigger: Trigger): boolean {
  const { start } = program.source.body;
  if (!start || (!start.filters?.length && !start.filterFormula)) return true;
  const interview = newInterview(run, program, {}, trigger);
  const scope = new Scope(run, program, interview, interview.frames[0]!);
  const conditions = (start.filters ?? []).map((f): FlowCondition => ({ leftValueReference: `$Record.${f.field}`, operator: f.operator, rightValue: f.value ?? null }));
  const test = (s: Scope): boolean => (start.filterFormula ? s.formula(start.filterFormula) === true : s.holds(start.filterLogic, conditions, true));
  if (!test(scope)) return false;
  return !start.doesRequireRecordChangedToMeetCriteria || trigger.change.isNew || !trigger.change.old || !test(priorScope(scope));
}

export async function selected(run: Run, program: Program, triggers: readonly Trigger[]): Promise<Map<Trigger, boolean | FlowFailure>> {
  const answers = new Map<Trigger, boolean | FlowFailure>();
  let open = triggers;
  while (open.length > 0) {
    const needs: NeedsLookup[] = [];
    const again: Trigger[] = [];
    for (const trigger of open) {
      try {
        answers.set(trigger, meets(run, program, trigger));
      } catch (error) {
        if (error instanceof NeedsLookup) {
          needs.push(error);
          again.push(trigger);
        } else if (error instanceof FormulaFault) {
          answers.set(trigger, failureOf(program, error.message, 'Start'));
        } else throw error;
      }
    }
    if (needs.length > 0) await run.load(needs, program);
    open = again;
  }
  return answers;
}

async function runTriggered(core: EngineCore, ctx: RunContext, phase: Phase, changes: readonly RecordChange[], had: History): Promise<RefusedRecords> {
  const refused = new Map<string, SaveError>();
  if (changes.length === 0) return refused;
  const { object } = changes[0]!;
  const outer = core.running.getStore();
  for (const program of await core.active(ctx)) {
    const triggers = changes
      .filter((c) => !refused.has(c.record.id) && applies(program, phase, object, c) && !outer?.active.has(`${program.name}|${c.record.id}`))
      .map((c) => triggerFor(phase, c));
    if (triggers.length === 0) continue;
    const run = new Run(core.deps, ctx, { trace: outer?.trace ?? null, rehearsal: outer?.rehearsal ?? false });
    const answers = await selected(run, program, triggers);
    const fail = ({ change }: Trigger, failure: FlowFailure): void => {
      const { id } = change.record;
      if (phase === 'before') had.set(change, { ran: had.get(change)?.ran ?? [], stopped: failure });
      if (!change.mustSave) refused.set(id, saveError(failure));
      core.log(ctx, change.mustSave ? withoutCustom(failure) : failure, id, 'record');
    };
    for (const [trigger, answer] of answers) if (typeof answer === 'object') fail(trigger, answer);
    const entered = triggers.filter((t) => answers.get(t) === true);
    if (phase === 'before') for (const { change } of entered) had.set(change, { ran: [...had.get(change)?.ran ?? [], program] });
    if (phase === 'after') await schedulePaths(core, run, program, entered, triggers.filter((t) => answers.get(t) === false));
    if (entered.length === 0 || !program.start) continue;

    const go = async (db: RunContext['db'], some: readonly Trigger[]): Promise<readonly Interview[]> => {
      const own = db === ctx.db ? run : new Run(core.deps, { ...ctx, db }, { trace: outer?.trace ?? null, rehearsal: outer?.rehearsal ?? false });
      const programs = new Programs(own);
      programs.add(program);
      const interviews = some.map((t) => newInterview(own, program, {}, t));
      await driveInside(core, own, interviews, programs, some.map((t) => `${program.name}|${t.change.record.id}`));
      // One in the main path is refused when the automation is saved; this one came from an automation that it runs.
      for (const i of interviews.filter((one) => one.status === 'waiting')) {
        // An error of its own that comes after the deletion could no longer stop this save.
        if (!i.resume!.going) failRun(i, program, i.resume!.element, WAIT_AFTER_SAVE);
        else if (program.source.body.customErrors?.length) failRun(i, program, i.resume!.element, NO_YES);
        else await core.options.store.addJobs(own.ctx, [waitJob(own.ctx, i)]);
      }
      return interviews.filter((i) => i.failure);
    };
    const failed = entered.some((t) => t.change.mustSave) ? await undoingItsOwn(ctx, entered, go) : await go(ctx.db, entered);
    for (const { trigger, failure } of failed) fail(trigger!, failure!);
  }
  return refused;
}

/**
 * An automation after a save that stands whatever the automation does: for a record that must be saved its failed run leaves
 * nothing behind, and it runs again for the other records of the batch, which were saved and undone with it.
 */
async function undoingItsOwn(ctx: RunContext, entered: readonly Trigger[], go: (db: RunContext['db'], some: readonly Trigger[]) => Promise<readonly Interview[]>): Promise<readonly Interview[]> {
  const set: Interview[] = [];
  let left = entered;
  while (left.length > 0) {
    // Each try works on copies: a run changes the values of its trigger.
    const some = left.map((t) => triggerFor('after', { ...t.change, record: { ...t.change.record, values: t.original } }));
    let failed: readonly Interview[] = [];
    await inTransaction(ctx.db, async (db) => {
      failed = await go(db, some);
      if (failed.some((i) => i.trigger!.change.mustSave)) throw new Undone();
    }).catch((error: unknown) => { if (!(error instanceof Undone)) throw error; });
    const dropped = failed.filter((i) => i.trigger!.change.mustSave);
    if (dropped.length === 0) return [...set, ...failed];
    set.push(...dropped);
    const ids = new Set(dropped.map((i) => i.trigger!.change.record.id));
    left = left.filter((t) => !ids.has(t.change.record.id));
  }
  return set;
}

class Undone extends Error {}

const NO_YES = 'It would delete records, and your AI has changed something in this program since you switched it on. Switch it off and on again in the App Builder to say yes.';

/** What the person sees when an automation stops their save. */
export function saveError(failure: FlowFailure): SaveError {
  if (failure.custom) return failure.custom;
  return new SaveError([{
    field: null, code: 'CANNOT_EXECUTE_FLOW_TRIGGER',
    message: `We can't save this record because the automation “${failure.flowLabel}” failed. ${failure.message}`,
  }]);
}

/** Puts scheduled paths on the list of jobs, moves them when their date moves, and drops them when the record no longer qualifies. */
async function schedulePaths(core: EngineCore, run: Run, program: Program, entered: readonly Trigger[], left: readonly Trigger[]): Promise<void> {
  const paths = program.source.body.start?.scheduledPaths?.filter((p) => p.connector && (p.pathType === 'AsyncAfterCommit' || p.timeSource)) ?? [];
  if (paths.length === 0) return;
  const { store } = core.options;
  const updated = [...entered, ...left].filter((t) => !t.change.isNew).map((t) => t.change.record.id);
  const waiting = program.source.body.start!.doesRequireRecordChangedToMeetCriteria ? left.filter((t) => !stillMeets(run, program, t)) : left;
  const drop = new Set([...entered, ...waiting].map((t) => t.change.record.id));
  const cancel = updated.filter((id) => drop.has(id));
  const dropped = cancel.length > 0 ? await store.cancelJobs(run.ctx, program.name, cancel) : [];
  // An import or undo moves the follow-up that a person's save set off, but it stays that person's: only what it set off itself is muted.
  const theirs = new Map(run.ctx.within ? dropped.filter((j) => j.within === null).map((j) => [`${j.path}|${j.recordId}`, j.userId]) : []);
  const early = new Map<string, string[]>();
  const waited = new Set(dropped.map((j) => `${j.path}|${j.recordId}`));
  const again = entered.filter((t) => !t.change.isNew).map((t) => t.change.record.id);
  const byDate = paths.some((p) => p.timeSource === 'RecordField');
  // A record that meets the conditions anew starts anew, and so does one that left them in between.
  const anew = !byDate ? [] : program.source.body.start!.doesRequireRecordChangedToMeetCriteria ? cancel : waiting.filter((t) => !t.change.isNew).map((t) => t.change.record.id);
  if (anew.length > 0) await store.forgetPathsRun(run.ctx, program.name, anew);
  const ran = new Map(byDate && again.length > 0 ? (await store.pathsRun(run.ctx, program.name, again)).map((r) => [`${r.path}|${r.recordId}`, r.date]) : []);
  const jobs = entered.flatMap((trigger) => paths.flatMap((path): FlowJob[] => {
    const { record, old, isNew } = trigger.change;
    const date = path.recordField ? record.values[path.recordField] ?? null : null;
    const at = pathTime(path, date, run.ctx.now, core.options.orgTimeZone());
    if (!at) return [];
    const name = path.name ?? 'AsyncAfterCommit';
    const over = path.timeSource === 'RecordField' && at.getTime() < run.ctx.now.getTime() - DAY && isOver(date, run.ctx.now, core.options.orgTimeZone());
    const moved = !old || (old.values[path.recordField ?? ''] ?? null) !== date;
    // One that waits already and is late, because the program was off or it failed and is tried again, still runs.
    if (over && (moved || !waited.has(`${name}|${record.id}`))) {
      const label = path.label ?? name;
      // Said once, and not again at every later change of an old record.
      if (moved) early.set(label, [...early.get(label) ?? [], record.id]);
      return [];
    }
    // It ran for this date already. Said nowhere: that is how it should be.
    if (path.timeSource === 'RecordField' && at <= run.ctx.now && ran.get(`${name}|${record.id}`) === String(date)) return [];
    const person = theirs.get(`${name}|${record.id}`);
    return [{
      id: randomUUID(), kind: 'path', flow: program.name, path: name, object: trigger.object, recordId: record.id, userId: person ?? run.user.id, runAt: at.toISOString(),
      state: { old: (old?.values ?? null) as JsonObject | null, isNew, ...(path.timeSource === 'RecordField' && { date: String(date) }) }, within: person === undefined ? run.ctx.within ?? null : null,
    }];
  }));
  if (jobs.length > 0) await store.addJobs(run.ctx, jobs);
  // One line for all of them: an import may bring thousands of old records.
  for (const [label, ids] of early) {
    const what = ids.length === 1 ? 'a record' : `${ids.length} records`;
    core.log(run.ctx, failureOf(program, `The path "${label}" was left out for ${what}: its date is in the past, and its time was over more than a day ago.`, 'Start'), ids.length === 1 ? ids[0]! : null, 'path');
  }
}

function stillMeets(run: Run, program: Program, trigger: Trigger): boolean {
  const { start } = program.source.body;
  const always = { ...program.source, body: { ...program.source.body, start: { ...start, doesRequireRecordChangedToMeetCriteria: false } } };
  try {
    return meets(run, Object.assign(Object.create(program) as Program, { source: always }), trigger);
  } catch {
    return true;
  }
}

