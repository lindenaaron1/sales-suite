import type { RunContext } from '../contracts.js';
import { LimitError } from '../records/save/limit.js';
import { advance, fail, fillVariables, newFrame, takeFault } from './advance.js';
import type { EngineCore, Running } from './engine-core.js';
import { randomUUID } from 'node:crypto';
import type { OpResult, Waiting } from './ops.js';
import { perform, wouldDelete } from './perform.js';
import { NEVER } from './permission.js';
import type { Program } from './program.js';
import { NeedsLookup, type Run } from './run.js';
import { Scope } from './scope.js';
import type { FlowValue, Frame, Interview, Trigger } from './types.js';

/** The automations a batch uses, by name and version. */
export class Programs {
  private readonly known = new Map<string, Program>();

  constructor(private readonly run: Run) {}

  readonly get = (flow: string, version: number): Program => {
    const program = this.known.get(`${flow}@${version}`);
    if (!program) throw new Error(`The automation ${flow} (version ${version}) is not loaded.`);
    return program;
  };

  add(program: Program): Program {
    this.known.set(`${program.name}@${program.source.version}`, program);
    return program;
  }

  async load(ctx: RunContext, flow: string, version?: number): Promise<Program | null> {
    const program = await this.run.deps.program(ctx, flow, version);
    return program && this.add(program);
  }

  /** For a run that was stored: its automation can have another name since then, and its earlier name can be that of another one. */
  async loadStored(ctx: RunContext, frame: Frame): Promise<Program | null> {
    if (frame.design) {
      const name = await this.run.deps.nameOf(ctx, frame.design);
      if (name === null) return null;
      frame.flow = name;
    }
    const program = await this.load(ctx, frame.flow, frame.version);
    if (program?.source.id) frame.design = program.source.id;
    return program;
  }
}

export function newInterview(run: Run, program: Program, inputs: { readonly [name: string]: FlowValue }, trigger: Trigger | null = null, at?: string | null): Interview {
  const frame = newFrame(program, null);
  if (at !== undefined) frame.at = at;
  const interview: Interview = {
    id: randomUUID(), frames: [frame], trigger, status: 'running', failure: null, resume: null, steps: 0, startedAt: run.ctx.now.toISOString(),
  };
  fillVariables(new Scope(run, program, interview, frame), inputs);
  return interview;
}

/**
 * Drives runs, also those that a save of another run set off: these share its budget. `active` are their `flow|record id`.
 * Over a limit everything they set off is given up, up to the outermost runs, which then fail.
 */
export async function driveInside(core: EngineCore, run: Run, interviews: readonly Interview[], programs: Programs, active: readonly string[]): Promise<void> {
  const outer = core.running.getStore();
  if (outer) {
    run.budget = outer.budget;
    run.effects = outer.effects;
    run.isInside = true;
  }
  const running: Running = { active: new Set([...outer?.active ?? [], ...active]), trace: run.trace, rehearsal: run.rehearsal, budget: run.budget, effects: run.effects };
  try {
    await core.running.run(running, () => drive(run, interviews, programs));
  } catch (error) {
    if (outer || !(error instanceof LimitError)) throw error;
    for (const interview of interviews.filter((i) => i.status === 'running')) {
      const frame = interview.frames.at(-1)!;
      fail(interview, programs.get(frame.flow, frame.version), frame.at, error.message);
    }
  }
}

/**
 * Runs automations side by side: each goes on until it needs the database, then all that wait at the same element are
 * served by one query or one save.
 */
async function drive(run: Run, interviews: readonly Interview[], programs: Programs): Promise<void> {
  for (;;) {
    const waiting: Waiting[] = [];
    let needs: { need: NeedsLookup; interview: Interview }[] = [];
    let ready = interviews.filter((i) => i.status === 'running');
    if (ready.length === 0) return;
    while (ready.length > 0) {
      needs = [];
      for (const interview of ready) {
        const next = run.budget.working(() => advance(run, interview, programs.get));
        if (next instanceof NeedsLookup) needs.push({ need: next, interview });
        else if (next) waiting.push(next);
      }
      if (needs.length > 0) {
        const frame = needs[0]!.interview.frames.at(-1)!;
        await run.load(needs.map((n) => n.need), programs.get(frame.flow, frame.version));
      }
      ready = needs.map((n) => n.interview);
    }
    const groups = new Map<string, Waiting[]>();
    for (const w of waiting) {
      const key = `${w.at}/${w.op.kind}`;
      const group = groups.get(key);
      if (group) group.push(w);
      else groups.set(key, [w]);
    }
    for (const group of groups.values()) await serve(run, group, programs);
  }
}

async function serve(run: Run, group: readonly Waiting[], programs: Programs): Promise<void> {
  if (group[0]!.op.kind === 'subflow') {
    for (const waiting of group) await startSubflow(run, waiting, programs);
    return;
  }
  const allowed = await withoutHeld(run, group);
  if (allowed.length === 0) return;
  const results = await perform(run, allowed);
  allowed.forEach((waiting, i) => {
    const result = results[i]!;
    if (typeof result !== 'string') {
      waiting.done(result as OpResult);
      return;
    }
    const { interview } = waiting;
    const frame = interview.frames.at(-1)!;
    const program = programs.get(frame.flow, frame.version);
    const element = program.elements.get(frame.at!)!;
    run.trace?.push({ flow: program.name, element: element.node.name, label: element.node.label ?? element.node.name, kind: 'Fault', lines: [result], failed: true });
    takeFault({ program, interview, frame, element }, result);
  });
}

/** Nobody watches this run, and the automation has no yes for what it would delete: it stops here until it gets one. */
async function withoutHeld(run: Run, group: readonly Waiting[]): Promise<readonly Waiting[]> {
  const { kind } = group[0]!.op;
  if ((kind !== 'deleteRecords' && kind !== 'deleteWhere') || run.effects || run.rehearsal) return group;
  const allowed: Waiting[] = [];
  for (const waiting of group) {
    const { interview } = waiting;
    const going = await run.deps.mayDelete(run.ctx, interview.frames[0]!.design ?? '') ? null : await wouldDelete(run, waiting);
    if (going === null) {
      allowed.push(waiting);
      continue;
    }
    // Not looked for again: by then there could be some.
    if (going.length === 0) {
      waiting.done({ nothing: true });
      continue;
    }
    const frame = interview.frames.at(-1)!;
    interview.status = 'waiting';
    interview.resume = { at: NEVER, element: frame.at!, connector: frame.at, going: going.slice(0, MOST_NAMED), total: going.length };
  }
  return allowed;
}
const MOST_NAMED = 25;

async function startSubflow(run: Run, { interview, op }: Waiting, programs: Programs): Promise<void> {
  if (op.kind !== 'subflow') return;
  const frame = interview.frames.at(-1)!;
  const outer = programs.get(frame.flow, frame.version);
  const program = await programs.load(run.ctx, op.flow);
  if (!program) {
    fail(interview, outer, op.startedBy, `The automation ${op.flow} isn't active or doesn't exist.`);
    return;
  }
  if (interview.frames.length >= 50) {
    fail(interview, outer, op.startedBy, 'Automations call each other too deeply.');
    return;
  }
  const inner = newFrame(program, op.startedBy);
  interview.frames.push(inner);
  fillVariables(new Scope(run, program, interview, inner), op.inputs);
}
