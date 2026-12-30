import type { JsonObject } from '../../engine';
import { elementsOf, nameOf, START } from './body';
import { Graph } from './graph';
import type { Place, Slot, SlotRef } from './slots';

/** An element on a path, reached by the ways of `place`. `quiet`: these ways have their + above already. */
export interface PlannedStep {
  readonly name: string;
  readonly place: Place;
  readonly quiet: boolean;
  /** Its branches, or the body of a loop; null for an element with one way on. */
  readonly fork: PlannedFork | null;
  readonly loop: PlannedLoop | null;
  readonly fault: { readonly ref: SlotRef; readonly path: PlannedPath } | null;
}
export interface PlannedFork { readonly ways: readonly Slot[]; readonly lanes: readonly PlannedPath[] }
export interface PlannedLoop { readonly each: Slot; readonly after: Slot; readonly inside: PlannedPath }

/** Elements under each other, and what is at the bottom: an End, a "Go To", the element where the branches meet (`open`), or nothing since every branch above has ended (`done`). */
export interface PlannedPath {
  readonly steps: readonly PlannedStep[];
  readonly bottom: 'end' | 'goto' | 'open' | 'done';
  /** The ways that lead to the bottom. */
  readonly place: Place;
  readonly quiet: boolean;
  readonly target: string | null;
  /** Where the other branches go on, when this one stops before that. */
  readonly rejoin: string | null;
}
export interface FlowPlan {
  /** The paths of the Start, when it has several. */
  readonly start: PlannedFork | null;
  readonly path: PlannedPath | null;
  /** Elements nothing leads to, with what follows them. */
  readonly loose: readonly PlannedPath[];
  /** By element with several ways out: what comes where its branches are together again. Null: the end of the path. */
  readonly merges: ReadonlyMap<string, string | null>;
}

interface Limits {
  /** Where the path leads out of its branch: the element drawn under it. */
  readonly exit: string | null;
  /** Nothing follows the branches, and those that end by themselves are drawn together to one End. */
  readonly endsTogether: boolean;
  /** Elements drawn later, outside of this branch. */
  readonly outside: ReadonlySet<string>;
  readonly inFault: boolean;
  readonly rejoin: string | null;
}
/** An element and where its path goes on; `jump` when that is by a "Go To". */
interface Step { readonly fork: PlannedFork | null; readonly loop: PlannedLoop | null; readonly open: Place; readonly next: string | null; readonly quiet: boolean; readonly jump: boolean }

const openOf = (path: PlannedPath): Place => (path.bottom === 'open' ? path.place : []);
const joining = (lanes: readonly PlannedPath[]): number => lanes.filter((l) => openOf(l).length > 0).length;
const within = (limits: Limits, exit: string | null, endsTogether = false): Limits =>
  ({ ...limits, exit, endsTogether, rejoin: exit ?? limits.rejoin, outside: new Set([...limits.outside, ...(limits.exit !== null && limits.exit !== exit ? [limits.exit] : [])]) });

/**
 * What stands under what: every element once, under the one before it, branches side by side until they come together
 * again, each way back or across as a "Go To". `openFaults`: elements with a fault path that is still empty.
 */
export function planFlow(body: JsonObject, openFaults: ReadonlySet<string> = new Set()): FlowPlan {
  const graph = new Graph(body);
  const main = new Set(graph.reach([START]));
  const placed = new Set<string>([START]);
  const merges = new Map<string, string | null>();

  const slotsOf = (name: string): readonly Slot[] => {
    const slots = graph.slots.get(name) ?? [];
    return openFaults.has(name) && !slots.some((s) => s.role === 'fault') ? [...slots, { id: 'faultConnector', role: 'fault', label: 'Fault', target: null }] : slots;
  };

  /** Until the path ends, comes to its exit, or leads to an element that stands elsewhere. */
  function path(first: { readonly place: Place; readonly target: string | null; readonly jump?: boolean | undefined; readonly quiet?: boolean }, limits: Limits): PlannedPath {
    const steps: (Omit<PlannedStep, 'fault'> & { readonly faulty: Slot | undefined })[] = [];
    let [place, at, quiet, jump] = [first.place, first.target, first.quiet ?? false, first.jump ?? false];
    let bottom: PlannedPath['bottom'];
    for (;;) {
      if (at === null || !graph.has(at)) { bottom = limits.endsTogether ? 'open' : 'end'; break; }
      if (jump) { bottom = 'goto'; break; }
      if (at === limits.exit) { bottom = 'open'; break; }
      if (placed.has(at) || limits.outside.has(at) || (limits.inFault && main.has(at))) { bottom = 'goto'; break; }
      placed.add(at);
      const slots = slotsOf(at);
      const ways = slots.filter((s) => s.role !== 'fault');
      const step: Step = ways.length === 1 ? { fork: null, loop: null, open: [{ owner: at, slot: ways[0]!.id }], next: ways[0]!.target, quiet: false, jump: ways[0]!.goTo ?? false }
        : ways[0]?.role === 'each' ? loop(at, ways[0], ways[1]!, limits) : fork(at, ways, limits);
      steps.push({ name: at, place, quiet, fork: step.fork, loop: step.loop, faulty: slots.find((s) => s.role === 'fault') });
      [place, at, quiet, jump] = [step.open, step.next, step.quiet, step.jump];
      if (place.length === 0) { bottom = 'done'; break; }
    }
    // Only now: what the path itself holds is not drawn on a fault path.
    const withFaults = steps.map(({ faulty, ...step }): PlannedStep => {
      const ref = faulty && { owner: step.name, slot: faulty.id };
      return { ...step, fault: ref ? { ref, path: path({ place: [ref], target: faulty.target, jump: faulty.goTo }, { ...within(limits, null), inFault: true, rejoin: null }) } : null };
    });
    return { steps: withFaults, bottom, place, quiet, target: at, rejoin: limits.rejoin };
  }

  /**
   * Several ways out side by side, that come together again under them. Ways that all end come together
   * before one End, so that a step after all of them can be put there; the paths of the Start never do.
   */
  function fork(owner: string, ways: readonly Slot[], limits: Limits): Step & { readonly fork: PlannedFork } {
    const farther = new Set([...limits.outside, ...(limits.exit === null ? [] : [limits.exit])]);
    const stops = new Set([...farther, ...placed]);
    const ahead = ways.map((w) => (w.goTo ? null : w.target));
    const meet = graph.meeting(ahead, stops, (name) => farther.has(name) || !placed.has(name));
    const next = meet ?? (limits.exit !== null && graph.reach(ahead, stops).includes(limits.exit) ? limits.exit : null);
    merges.set(owner, next);

    const before = new Set(placed);
    const lanesOf = (endsTogether: boolean): PlannedPath[] => ways.map((w) => path({ place: [{ owner, slot: w.id }], target: w.target, jump: w.goTo }, within(limits, next, endsTogether)));
    let lanes = lanesOf(next === null && owner !== START);
    if (next === null && !limits.endsTogether && joining(lanes) < 2) {
      for (const name of placed) if (!before.has(name)) placed.delete(name);
      lanes = lanesOf(false);
    }
    return { fork: { ways, lanes }, loop: null, open: lanes.flatMap(openOf), next, quiet: joining(lanes) === 1, jump: false };
  }

  function loop(name: string, each: Slot, after: Slot, limits: Limits): Step {
    const inside = path({ place: [{ owner: name, slot: each.id }], target: each.target ?? name, jump: each.goTo }, within(limits, name));
    return { fork: null, loop: { each, after, inside }, open: [{ owner: name, slot: after.id }], next: after.target, quiet: false, jump: after.goTo ?? false };
  }

  const free: Limits = { exit: null, endsTogether: false, outside: new Set(), inFault: false, rejoin: null };
  const ways = slotsOf(START);
  const spread = ways.length > 1 ? fork(START, ways, free) : null;
  const under = spread ? (spread.open.length ? path({ place: spread.open, target: spread.next, quiet: spread.quiet }, free) : null) : path({ place: [{ owner: START, slot: ways[0]!.id }], target: ways[0]!.target, jump: ways[0]!.goTo }, free);

  const others: PlannedPath[] = [];
  const loose = elementsOf(body).map((e) => nameOf(e.node)).filter((n) => !placed.has(n));
  const heads = loose.filter((n) => !loose.some((o) => o !== n && graph.next(o, true).includes(n)));
  for (const name of [...heads, ...loose]) if (!placed.has(name)) others.push(path({ place: [], target: name }, free));
  return { start: spread?.fork ?? null, path: under, loose: others, merges };
}

/** What follows where the branches of an element are together again. */
export const mergeOf = (body: JsonObject, name: string): string | null => planFlow(body).merges.get(name) ?? null;
