import type { JsonObject, QuerySpec, RecordChange, RecordValues, RunContext, UserContext } from '../contracts.js';
import { inTransaction } from '../db/database.js';
import { driveInside, newInterview, Programs } from './driver.js';
import type { EngineCore } from './engine-core.js';
import { randomUUID } from 'node:crypto';
import { queryFor } from './ops.js';
import type { Program } from './program.js';
import { Run } from './run.js';
import { lastDue, overAt } from './schedule.js';
import { Scope } from './scope.js';
import { selected, triggerFor } from './triggered.js';
import type { FlowJob, Interview, Trigger } from './types.js';

export interface DueOptions {
  /**
   * The person a job runs for: the one whose save or click started it. Null for somebody who is gone: work in their
   * name stops, and its place in the log says so. What the server started itself goes on as the server without asking.
   */
  readonly user: (ctx: RunContext, id: string) => Promise<UserContext | null>;
  /**
   * The context for a run that a person started themselves (not a save and not a schedule) when it goes on after
   * waiting: with whatever holds for their own requests. Without it, the context as it is.
   */
  readonly forPerson?: (ctx: RunContext) => Promise<RunContext>;
  readonly limit?: number;
}

const GONE = 'This automation was waiting for its next step, but the person it worked for is not here any more. It was stopped.';

/** Runs what is due: scheduled paths, waiting automations and schedule-triggered ones. Each in a transaction of its own. */
export async function runDue(core: EngineCore, ctx: RunContext, options: DueOptions): Promise<number> {
  let done = 0;
  for (let taken = 0; taken < (options.limit ?? 500); taken += 1) {
    const ran = await runNext(core, ctx, options);
    if (ran === null) break;
    if (ran) done += 1;
  }
  done += await runSchedules(core, ctx);
  // What the schedules left to do is theirs, however much else waits; a server that stops now goes on with it the next time.
  for (let taken = 0; taken < MOST_BATCHES && await runNext(core, ctx, options, 'schedule') !== null; taken += 1);
  return done;
}

/** Records of a schedule-triggered automation that are held at the same time, and so also wait for one another. */
const BATCH = 200;
const MOST_BATCHES = 500;

/** An automation that fails takes its place in the log. This is for one that cannot be run at all: it must not hold up the others. */
const TRIES = 3;
const RETRY_MS = 5 * 60_000;

/** Null when nothing is due, false when the job could not be run. */
async function runNext(core: EngineCore, ctx: RunContext, options: DueOptions, kind?: FlowJob['kind']): Promise<boolean | null> {
  const { store } = core.options;
  let job: FlowJob | null = null;
  let isGone = false;
  try {
    const ran = await inTransaction(ctx.db, async (db) => {
      // This work is done again when another save got in its way: what it found the first time does not count.
      isGone = false;
      const inTx: RunContext = { ...ctx, db, source: 'job' };
      const taken = job = await store.takeJob(inTx, kind);
      if (!taken) return null;
      if (taken.kind === 'schedule') {
        for (const i of await runBatch(core, inTx, taken)) core.log(ctx, i.failure!, i.trigger?.change.record.id ?? null, 'scheduled');
        return true;
      }
      const ofTheServer = taken.userId === ctx.user.id;
      const user = ofTheServer ? ctx.user : await options.user(inTx, taken.userId);
      if (!user) {
        // The job is taken off the list with this transaction.
        isGone = true;
        return false;
      }
      const startedByPerson = !ofTheServer && taken.kind === 'wait' && (taken.state as unknown as Interview).trigger === null;
      const failed = await undoneOnFailure(inTx, async (inner) => {
        const forJob: RunContext = { ...inner, user, ...(taken.within && { within: taken.within }) };
        return runJob(core, startedByPerson && options.forPerson ? await options.forPerson(forJob) : forJob, taken);
      });
      for (const i of failed) core.log(ctx, i.failure!, taken.recordId, 'path');
      return true;
    }, { repeatable: true });
    const stopped = job as FlowJob | null;
    if (isGone && stopped) await logPlain(core, ctx, stopped.flow, GONE, stopped.recordId);
    return ran;
  } catch (error) {
    const stuck = job as FlowJob | null;
    if (!stuck) throw error;
    const isLast = await store.jobFailed(ctx, stuck.id, new Date(ctx.now.getTime() + RETRY_MS).toISOString(), TRIES);
    if (isLast) await logStuck(core, ctx, stuck.flow, error, stuck.recordId, stuck.kind === 'schedule' ? 'scheduled' : 'path');
    return false;
  }
}

async function logStuck(core: EngineCore, ctx: RunContext, flow: string, error: unknown, recordId: string | null, kind: 'path' | 'scheduled'): Promise<void> {
  await logPlain(core, ctx, flow, `This automation could not be run in ${TRIES} tries and was set aside: ${error instanceof Error ? error.message : String(error)}`, recordId, kind);
}

async function logPlain(core: EngineCore, ctx: RunContext, flow: string, message: string, recordId: string | null, kind: 'path' | 'scheduled' = 'path'): Promise<void> {
  const source = (await core.program(ctx, flow).catch(() => null))?.source;
  core.log(ctx, { flow, flowLabel: source?.label ?? flow, version: source?.version ?? 0, element: null, elementLabel: null, message }, recordId, kind);
}

class Undone extends Error {
  constructor(readonly failed: readonly Interview[]) {
    super('undone');
  }
}

/** A failed run leaves nothing behind but its place in the log. Returns the runs that failed. */
async function undoneOnFailure(ctx: RunContext, work: (ctx: RunContext) => Promise<readonly Interview[]>): Promise<readonly Interview[]> {
  try {
    await inTransaction(ctx.db, async (db) => {
      const failed = (await work({ ...ctx, db })).filter((i) => i.failure);
      if (failed.length > 0) throw new Undone(failed);
    });
    return [];
  } catch (error) {
    if (error instanceof Undone) return error.failed;
    throw error;
  }
}

async function runJob(core: EngineCore, ctx: RunContext, job: FlowJob): Promise<Interview[]> {
  const run = new Run(core.deps, ctx);
  const programs = new Programs(run);
  if (job.kind === 'wait') {
    const interview = job.state as unknown as Interview;
    for (const frame of interview.frames) if (!await programs.loadStored(ctx, frame)) return [];
    interview.status = 'running';
    interview.frames.at(-1)!.at = interview.resume!.connector;
    interview.resume = null;
    return finish(core, run, programs, [interview]);
  }
  const program = await programs.load(ctx, job.flow);
  const path = program?.source.body.start?.scheduledPaths?.find((p) => (p.name ?? 'AsyncAfterCommit') === job.path);
  const { catalog } = program?.deps ?? {};
  if (!program || !path?.connector || !job.object || !job.recordId) return [];
  const fields = (catalog!.find(job.object)?.fields ?? []).filter((f) => f.type !== 'formula' && f.type !== 'address' && f.type !== 'location').map((f) => f.name);
  // Held first: what the path decides on is still true when it saves.
  await run.deps.records.lock?.(run.system, job.object, [job.recordId]);
  const { records } = await run.deps.records.query(run.system, { object: job.object, fields, filters: [{ field: 'Id', operator: 'equals', value: job.recordId }] });
  const record = records[0];
  if (!record) return [];
  const old = job.state?.['old'] as RecordValues | null | undefined;
  const change: RecordChange = {
    object: job.object, isNew: job.state?.['isNew'] === true, old: old ? { id: record.id, object: job.object, values: old } : null,
    record: { id: record.id, object: job.object, values: { ...record.values } },
  };
  const ran = await finish(core, run, programs, [newInterview(run, program, {}, triggerFor('path', change), path.connector.targetReference)]);
  const date = job.state?.['date'];
  // When it failed, this is undone with the rest of the run: the next change of the record is another chance.
  if (typeof date === 'string') await core.options.store.pathRan(ctx, { flow: job.flow, path: job.path, recordId: job.recordId, date, overAt: overAt(date, job.runAt) });
  return ran;
}

/** Drives runs outside a save, and stores those that wait. */
export async function finish(core: EngineCore, run: Run, programs: Programs, interviews: readonly Interview[]): Promise<Interview[]> {
  await driveInside(core, run, interviews, programs, interviews.flatMap((i) => (i.trigger ? [`${i.frames[0]!.flow}|${i.trigger.change.record.id}`] : [])));
  const waits = interviews.filter((i) => i.status === 'waiting');
  if (waits.length > 0) await core.options.store.addJobs(run.ctx, waits.map((i) => waitJob(run.ctx, i)));
  return [...interviews];
}

export function waitJob(ctx: RunContext, interview: Interview): FlowJob {
  return {
    id: randomUUID(), kind: 'wait', flow: interview.frames[0]!.flow, path: interview.resume!.element, object: null, recordId: null, userId: ctx.user.id,
    runAt: interview.resume!.at, state: interview as unknown as JsonObject, within: ctx.within ?? null,
  };
}

async function runSchedules(core: EngineCore, ctx: RunContext): Promise<number> {
  const { store } = core.options;
  let done = 0;
  for (const program of await core.active(ctx)) {
    const { start } = program.source.body;
    if (start?.triggerType !== 'Scheduled' || !start.schedule || !program.start) continue;
    const due = lastDue(start.schedule, ctx.now, core.options.orgTimeZone());
    if (!due) continue;
    // A time that was over before the person switched it on is no missed one.
    const since = await store.activeSince(ctx, program.name);
    if (since !== null && due < new Date(since)) continue;
    try {
      const failed = await inTransaction(ctx.db, async (db) => {
        const inTx: RunContext = { ...ctx, db, source: 'job' };
        const last = await store.lastScheduledRun(inTx, program.name);
        if (last !== null && new Date(last) >= due) return null;
        await store.setLastScheduledRun(inTx, program.name, due.toISOString());
        return runScheduled(core, inTx, program);
      });
      if (failed === null) continue;
      done += 1;
      for (const i of failed) core.log(ctx, i.failure!, i.trigger?.change.record.id ?? null, 'scheduled');
    } catch (error) {
      if (await store.scheduleFailed(ctx, program.name) < TRIES) continue;
      // Its next time is a new chance.
      await store.setLastScheduledRun(ctx, program.name, due.toISOString());
      await logStuck(core, ctx, program.name, error, null, 'scheduled');
    }
  }
  return done;
}

/**
 * One run when the automation names no object. Else one for each record that matches: they become jobs of a batch each, so that
 * nobody waits for a record until all of them are done.
 */
async function runScheduled(core: EngineCore, ctx: RunContext, program: Program): Promise<Interview[]> {
  const { object } = program.source.body.start!;
  if (!object) return runTogether(core, ctx, program, [null]);
  const run = new Run(core.deps, ctx);
  const { records } = await run.deps.records.query(run.system, startQuery(run, program, ['Id']));
  const id = randomUUID();
  const jobs: FlowJob[] = [];
  for (let at = 0; at < records.length; at += BATCH) {
    jobs.push({
      id: `${id}-${String(jobs.length).padStart(4, '0')}`, kind: 'schedule', flow: program.name, path: '', object, recordId: null, userId: ctx.user.id, runAt: ctx.now.toISOString(),
      state: { ids: records.slice(at, at + BATCH).map((r) => r.id) }, within: null,
    });
  }
  await core.options.store.addJobs(ctx, jobs);
  return [];
}

function startQuery(run: Run, program: Program, fields: readonly string[]): QuerySpec {
  const start = program.source.body.start!;
  const empty = newInterview(run, program, {});
  return queryFor(new Scope(run, program, empty, empty.frames[0]!), start.object!, fields, start.filters, start.filterLogic);
}

/** The records of one job that still match, as they are now. Nobody changes them until their runs are over. */
async function runBatch(core: EngineCore, ctx: RunContext, job: FlowJob): Promise<Interview[]> {
  const program = await core.program(ctx, job.flow);
  const start = program?.source.body.start;
  if (!program || start?.triggerType !== 'Scheduled' || start.object !== job.object) return [];
  const ids = job.state!['ids'] as readonly string[];
  const run = new Run(core.deps, ctx);
  await run.deps.records.lock?.(run.system, start.object!, ids);
  const fields = (program.deps.catalog.find(start.object!)?.fields ?? []).filter((f) => f.type !== 'formula' && f.type !== 'address' && f.type !== 'location').map((f) => f.name);
  const spec = startQuery(run, program, fields);
  const { records } = await run.deps.records.query(run.system, { ...spec, filters: [...spec.filters ?? [], { field: 'Id', operator: 'in', value: ids }], ...(spec.logic && { logic: `(${spec.logic}) AND ${spec.filters!.length + 1}` }) });
  const place = new Map(ids.map((id, i) => [id, i]));
  let triggers = [...records].sort((a, b) => place.get(a.id)! - place.get(b.id)!).map((r) => triggerFor('schedule', { object: r.object, isNew: false, old: null, record: { id: r.id, object: r.object, values: { ...r.values, Id: r.id } } }));
  const failed: Interview[] = [];
  if (start.filterFormula) {
    const answers = await selected(run, program, triggers);
    for (const [trigger, answer] of answers) if (typeof answer === 'object') failed.push({ ...newInterview(run, program, {}, trigger), status: 'failed', failure: answer });
    triggers = triggers.filter((t) => answers.get(t) === true);
  }
  return [...failed, ...await runTogether(core, ctx, program, triggers)];
}

/** The runs of one batch, with limits of their own, as a save has. What fails is undone, and the batch runs again without it. Returns the runs that failed. */
async function runTogether(core: EngineCore, ctx: RunContext, program: Program, triggers: readonly (Trigger | null)[]): Promise<Interview[]> {
  const failed: Interview[] = [];
  let left = triggers;
  while (left.length > 0) {
    const batch = left;
    const refused = await undoneOnFailure(ctx, (inner) => {
      const own = new Run(core.deps, inner);
      const programs = new Programs(own);
      programs.add(program);
      // Each try works on copies: a run changes the values of its trigger.
      return finish(core, own, programs, batch.map((t) => newInterview(own, program, {}, t && triggerFor('schedule', { ...t.change, record: { ...t.change.record, values: t.original } }))));
    });
    if (refused.length === 0) break;
    failed.push(...refused);
    const ids = new Set(refused.map((i) => i.trigger?.change.record.id));
    left = batch.filter((t) => !ids.has(t?.change.record.id));
  }
  return failed;
}
