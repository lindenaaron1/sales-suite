import type { FieldError, Json, JsonObject, RunContext, UserContext } from '../contracts.js';
import type { FlowScreenView } from '../api.js';
import { SaveError } from '../contracts.js';
import { inTransaction, rolledBack } from '../db/database.js';
import { newInterview, Programs } from './driver.js';
import type { EngineCore } from './engine-core.js';
import { finish } from './jobs.js';
import { Effects, MustAsk, settle } from './permission.js';
import type { FlowSource, FlowValue, Frame, Interview, StoredSession, TraceStep } from './types.js';
import { FlowError } from './types.js';
import { Run } from './run.js';
import { randomUUID } from 'node:crypto';
import { ScreenStep, type RenderedScreen, type ScreenAnswers } from './screens.js';
import type { Program } from './program.js';

export interface StartRequest {
  readonly recordId?: string | null;
  readonly inputs?: { readonly [name: string]: FlowValue };
  /** Debug only. */
  readonly debug?: DebugOptions;
  /** Where the person started it and the like, for `Permission`. It is kept with the run. */
  readonly about?: Json;
  readonly confirmed?: number | null;
}

export interface DebugOptions {
  /** Undoes every change at the end of each step. */
  readonly rollback: boolean;
  readonly runAs?: UserContext;
  /** A saved version that is not active, or a body that is not saved at all. */
  readonly version?: number;
  readonly draft?: FlowSource;
}

/** What a screen automation answers: the shared view, and what only the engine's own callers need. */
export interface FlowRunView extends FlowScreenView {
  /** Send it back with the next click: a second click on the same screen then changes nothing. */
  readonly step: number;
  readonly outputs: { readonly [name: string]: FlowValue };
  /** An error no fault path took. The run stays on the screen before it. */
  readonly failure: string | null;
}

export interface SubmitRequest {
  readonly values?: ScreenAnswers;
  readonly step?: number;
  /** The yes to the question that came in place of the next screen. */
  readonly confirmed?: number | null;
}

/** The answers of one screen, with the automation whose screen it is: the one that was started, or one it called. */
type Answered = { readonly flow: string; readonly values: { readonly [component: string]: FlowValue } };

interface Begun {
  readonly interview: Interview;
  readonly errors: readonly FieldError[];
  /** Goes on to the next screen, whose default values are then set. */
  readonly arrives: boolean;
  /** What a click answered, for the option `afterAnswers`. */
  readonly answered?: Answered;
}

const isRecordId = (name: string): boolean => name.toLowerCase() === 'recordid';

interface SessionState {
  readonly interview: Interview;
  /** The record the run was started on, whatever the automation does with its own variable. */
  readonly recordId: string | null;
  readonly about?: Json;
  readonly debug: { readonly rollback: boolean; readonly runAs: UserContext | null; readonly draft: FlowSource | null; readonly trace: TraceStep[] } | null;
}

export class SessionNotFound extends Error {
  constructor() {
    super('This automation has ended. Start it again.');
    this.name = 'SessionNotFound';
  }
}

/** No version of it is active, or it was deleted. */
export class FlowNotActive extends Error {
  constructor() {
    super('This automation is switched off or was deleted. Someone who uses the App Builder can activate it.');
    this.name = 'FlowNotActive';
  }
}

/** The error a person sees when a run fails where no fault path takes over. */
const UNHANDLED = 'This automation stopped because of an error';

/** Screen automations: each click is one transaction, and between clicks the run is kept in the database. */
export class Sessions {
  constructor(private readonly core: EngineCore) {}

  async start(ctx: RunContext, name: string, request: StartRequest): Promise<FlowRunView> {
    const { debug } = request;
    const program = debug?.draft ? this.core.prepare(debug.draft, await this.core.refresh(ctx)) : await this.core.program(ctx, name, debug?.version);
    if (!program) throw new FlowNotActive();
    const state = debug ? { rollback: debug.rollback, runAs: debug.runAs ?? null, draft: debug.draft ?? null, trace: [] as TraceStep[] } : null;
    const inputs = { ...request.inputs };
    const recordInput = program.source.body.variables?.find((v) => v.isInput && isRecordId(v.name));
    if (request.recordId && recordInput && !(recordInput.name in inputs)) inputs[recordInput.name] = request.recordId;
    const given = (recordInput && inputs[recordInput.name]) || request.recordId;
    const recordId = typeof given === 'string' && given !== '' ? given : null;
    if (!debug?.rollback) await this.core.options.beforeScreens?.(ctx, name, recordId);

    return this.step(ctx, { interview: null as never, recordId, about: request.about ?? null, debug: state }, null, request.confirmed ?? null, async (run, programs) => {
      programs.add(program);
      return { interview: newInterview(run, program, inputs), errors: [], arrives: true };
    });
  }

  async next(ctx: RunContext, runId: string, request: SubmitRequest): Promise<FlowRunView> {
    return this.resume(ctx, runId, request, async (screen, interview, program, answered) => {
      const { shown, errors: wrong } = await screen.answer(request.values ?? {});
      const errors = await screen.check(shown, wrong);
      if (errors.length > 0) return errors;
      const given = screen.given(shown);
      const refused = this.core.options.checkAnswers?.(interview.frames[0]!.flow, given) ?? [];
      if (refused.length > 0) return [...refused];
      const frame = interview.frames.at(-1)!;
      frame.screens.push(screen.screen.name);
      frame.at = screen.screen.connector?.targetReference ?? null;
      interview.status = 'running';
      this.note(screen.run, program, screen, 'Next');
      answered({ flow: frame.flow, values: given });
      return [];
    });
  }

  async previous(ctx: RunContext, runId: string, request: SubmitRequest): Promise<FlowRunView> {
    return this.resume(ctx, runId, request, async (screen, interview, program) => {
      const frame = interview.frames.at(-1)!;
      await screen.answer(request.values ?? {});
      const before = frame.screens.pop();
      if (before) {
        frame.at = before;
        interview.status = 'screen';
        this.note(screen.run, program, screen, 'Previous');
      }
      return [];
    });
  }

  /** Shows the screen again for answers that are not final, because they decide which components show. */
  async refresh(ctx: RunContext, runId: string, request: SubmitRequest): Promise<FlowRunView> {
    return this.resume(ctx, runId, request, async (screen) => {
      await screen.answer(request.values ?? {});
      return [];
    }, true);
  }

  private note(run: Run, program: Program, { screen, frame }: ScreenStep, button: string): void {
    run.trace?.push({
      flow: program.name, element: screen.name, label: screen.label ?? screen.name, kind: 'Screen',
      lines: [button, ...(screen.fields ?? []).filter((f) => f.name in frame.values).map((f) => `${f.name} = ${JSON.stringify(frame.values[f.name])}`)],
    });
  }

  private async resume(
    ctx: RunContext, runId: string, request: SubmitRequest,
    work: (screen: ScreenStep, interview: Interview, program: Program, answered: (values: Begun['answered']) => void) => Promise<FieldError[]>, sameStep = false,
  ): Promise<FlowRunView> {
    const stored = await this.core.options.store.session(ctx, runId);
    if (!stored) throw new SessionNotFound();
    const state = stored.state as unknown as SessionState;
    const late = request.step !== undefined && request.step !== stored.step;
    return this.step(ctx, state, stored, request.confirmed ?? null, async (run, programs) => {
      const { interview } = state;
      for (const frame of interview.frames) await this.loadFrame(run, programs, state, frame);
      if (late) return { interview, errors: [], arrives: false };
      const frame = interview.frames.at(-1)!;
      const program = programs.get(frame.flow, frame.version);
      let answered: Begun['answered'];
      const errors = await work(screenOf(run, program, interview), interview, program, (values) => { answered = values; });
      return { interview, errors, arrives: interview.status === 'running', answered };
    }, sameStep || late);
  }

  private async loadFrame(run: Run, programs: Programs, state: SessionState, frame: Frame): Promise<void> {
    const draft = state.debug?.draft;
    if (draft && draft.name === frame.flow && draft.version === frame.version) programs.add(this.core.prepare(draft, await this.core.refresh(run.ctx)));
    else if (!await programs.loadStored(run.ctx, frame)) throw new SessionNotFound();
  }

  private async step(
    given: RunContext, state: SessionState, stored: StoredSession | null, confirmed: number | null,
    begin: (run: Run, programs: Programs) => Promise<Begun>, sameStep = false,
  ): Promise<FlowRunView> {
    const { debug, recordId, about = null } = state;
    const ctx = debug?.runAs ? { ...given, user: debug.runAs } : given;
    const id = stored?.id ?? randomUUID();
    const nextStep = (stored?.step ?? 0) + (sameStep ? 0 : 1);
    const trace = debug ? debug.trace : null;
    const { store, afterAnswers, onScreen } = this.core.options;
    const click: { answered: Begun['answered'] | undefined } = { answered: undefined };

    const work = async (db: RunContext['db']): Promise<FlowRunView & { readonly interview: Interview }> => {
      const run = new Run(this.core.deps, { ...ctx, db, ...(debug?.rollback && { dryRun: true }) }, { trace, rehearsal: debug?.rollback === true, effects: debug?.rollback ? null : new Effects() });
      await db.query('SAVEPOINT flow_run');
      run.rollBack = async () => { await db.query('ROLLBACK TO SAVEPOINT flow_run'); };
      const programs = new Programs(run);
      const { interview, errors, arrives, answered } = await begin(run, programs);
      click.answered = answered;
      await finish(this.core, run, programs, [interview]);
      if (interview.failure) throw new FlowError(interview.failure);
      if (answered) await afterAnswers?.({ ...ctx, db }, recordId, answered.values, answered.flow);
      let rendered: RenderedScreen | null = null;
      if (interview.status === 'screen') {
        const frame = interview.frames.at(-1)!;
        const screen = screenOf(run, programs.get(frame.flow, frame.version), interview);
        if (arrives) await screen.enter();
        rendered = await screen.render();
        if (onScreen) rendered = await onScreen({ ...ctx, db }, interview.frames.map((f) => f.flow), recordId, rendered);
      }
      await settle(this.core, run, interview, about, confirmed);
      return { ...view(id, nextStep, interview, rendered, errors, run, programs), interview };
    };

    try {
      const result = await inTransaction(given.db, async (tx) => {
        if (stored && (await store.session({ ...given, db: tx }, id))?.step !== stored.step) throw new Overtaken();
        const { interview, ...shown } = debug?.rollback ? await rolledBack(tx, work) : await work(tx);
        const inTx = { ...given, db: tx };
        const session: StoredSession = {
          id, userId: given.user.id, flow: interview.frames[0]!.flow, version: interview.frames[0]!.version, step: nextStep,
          state: { interview, recordId, about, debug } as unknown as JsonObject, at: given.now.toISOString(),
        };
        if (interview.status === 'screen') {
          if (!stored) await store.createSession(inTx, session);
          else if (!await store.saveSession(inTx, session, stored.step)) throw new Overtaken();
        } else if (stored) await store.endSession(inTx, id);
        return shown;
      });
      return result;
    } catch (error) {
      if (error instanceof MustAsk) return { ...NOTHING, runId: stored?.id ?? '', step: stored?.step ?? 0, question: await this.core.options.permission!.question(given, error.click) };
      if (error instanceof Overtaken) return this.refresh(given, id, {});
      if (!(error instanceof FlowError)) throw error;
      // Of a trial run that is rolled back nothing stays, so it is no failed run either.
      if (!debug?.rollback) this.core.log(given, error.failure, null, 'screen');
      const { answered } = click;
      if (answered && !debug?.rollback) await inTransaction(given.db, async (db) => afterAnswers?.({ ...ctx, db }, recordId, answered.values, answered.flow));
      return {
        ...NOTHING, runId: id, step: stored?.step ?? 0,
        errors: error.failure.custom ? [...error.failure.custom.errors] : [{ field: null, code: 'FLOW_FAILED', message: `${UNHANDLED}: ${error.failure.message}` }],
        failure: error.failure.message, ...(trace ? { trace: trace as unknown as JsonObject[] } : {}),
      };
    }
  }
}

const NOTHING = { finished: false, screen: null, values: {}, choices: {}, errors: [], canGoBack: false, isLast: false, result: null, outputs: {}, failure: null } as const;

/** Two clicks at the same moment: the first one counts. */
class Overtaken extends SaveError {
  constructor() {
    super([{ field: null, code: 'CONFLICT', message: 'This screen was already answered.' }]);
  }
}

function screenOf(run: Run, program: Program, interview: Interview): ScreenStep {
  const frame = interview.frames.at(-1)!;
  const element = program.elements.get(frame.at!);
  if (element?.kind !== 'screens') throw new SessionNotFound();
  return new ScreenStep(run, program, interview, frame, element.node);
}

export function outputsOf(program: Program, interview: Interview): { [name: string]: FlowValue } {
  const { values } = interview.frames[0]!;
  return Object.fromEntries((program.source.body.variables ?? []).filter((v) => v.isOutput).map((v) => [v.name, values[v.name] ?? null]));
}

function view(id: string, step: number, interview: Interview, rendered: RenderedScreen | null, errors: readonly FieldError[], run: Run, programs: Programs): FlowRunView {
  const frame = interview.frames[0]!;
  const finished = interview.status !== 'screen';
  return {
    runId: id, step, finished, screen: rendered?.screen ?? null, values: rendered?.values ?? {}, choices: rendered?.choices ?? {}, errors,
    canGoBack: rendered?.canGoBack ?? false, isLast: rendered?.isLast ?? false,
    // The page refreshes what a screen already saved, also before the last one.
    result: finished || run.changed.size > 0 ? { toast: null, changed: [...run.changed].map(([record, object]) => ({ object, id: record })), open: null } : null,
    outputs: finished ? outputsOf(programs.get(frame.flow, frame.version), interview) : {},
    failure: null, ...(run.trace ? { trace: run.trace as unknown as JsonObject[] } : {}),
  };
}
