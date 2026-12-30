import type { FieldType, FieldValue, JsonObject, RecordChange, RecordValues, RunContext, SaveError } from '../contracts.js';
import type { FlowBody } from './metadata.js';

/** A version of an automation, as the engine gets it. */
export interface FlowSource {
  /** Stays the same when the automation gets another name. */
  readonly id?: string;
  readonly name: string;
  readonly label: string;
  readonly version: number;
  readonly body: FlowBody;
  /** Decides the order of automations without a trigger order; the API name does when it is absent. */
  readonly createdAt?: string;
}

/** Where the engine finds automations. The design store fits through `designFlows`. */
export interface FlowProvider {
  /** Every active automation. */
  active(ctx: RunContext): Promise<readonly FlowSource[]>;
  /** One automation: the active version, or the version asked for (Debug). */
  get(ctx: RunContext, name: string, version?: number): Promise<FlowSource | null>;
  /** The name that an automation has now; null when it was deleted. */
  nameOf(ctx: RunContext, id: string): Promise<string | null>;
  /** Changes whenever an automation, an object or a field changes; the engine drops what it remembers then. */
  stamp(ctx: RunContext): Promise<string | number>;
}

export interface FlowRecord {
  readonly object: string;
  values: RecordValues;
}

/** What a collection holds that nothing in the automation reads, except how many there are. */
export interface CountedRecords {
  readonly count: number;
}

export interface FlowOutputs {
  readonly outputs: { [name: string]: FlowValue };
}

/** Plain data, so that a waiting automation can be stored as JSON. */
export type FlowValue = FieldValue | FlowRecord | CountedRecords | FlowOutputs | FlowValue[];

export function isRecord(value: FlowValue | undefined): value is FlowRecord {
  return typeof value === 'object' && value !== null && 'values' in value && 'object' in value;
}

export function isCounted(value: FlowValue | undefined): value is CountedRecords {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'count' in value;
}

export function isOutputs(value: FlowValue | undefined): value is FlowOutputs {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'outputs' in value;
}

export type ScalarType = Exclude<FieldType, 'formula' | 'rollup'>;

export interface ValueType {
  readonly type: ScalarType | 'record' | 'any';
  readonly collection: boolean;
  /** Of a record or a collection of records. */
  readonly object?: string;
  readonly scale?: number;
}

// ---------------------------------------------------------------- one run

export interface Frame {
  flow: string;
  /** Its id: a run that waited goes on in the same automation, whatever has its earlier name by then. */
  design?: string;
  readonly version: number;
  /** Variables, element results, screen answers. */
  readonly values: { [name: string]: FlowValue };
  at: string | null;
  readonly loops: { [name: string]: { index: number; readonly items: FlowValue[] } };
  /** Elements passed and outcomes taken, for `WasVisited` and outcome references. */
  readonly visited: { [name: string]: true };
  readonly selected: { [choice: string]: boolean };
  faultMessage: string | null;
  /** The subflow element of the frame below that started this one. */
  readonly startedBy: string | null;
  /** Screens passed, for Previous. */
  readonly screens: string[];
  stage: string | null;
  stages: string[];
}

export interface Trigger {
  readonly phase: 'before' | 'after' | 'delete' | 'path' | 'schedule';
  readonly object: string;
  readonly change: RecordChange;
  /** What the record held when the automation started: an update of `$Record` sends only what differs. */
  readonly original: RecordValues;
}

export type RunStatus = 'running' | 'screen' | 'waiting' | 'finished' | 'failed';

/** `going`: it stopped before a deletion and waits for the person's yes. These are some of the records that it would delete, of `total`. */
export interface Resume {
  readonly at: string;
  readonly element: string;
  readonly connector: string | null;
  readonly going?: readonly { readonly object: string; readonly id: string }[];
  readonly total?: number;
}

export interface Interview {
  readonly id: string;
  readonly frames: Frame[];
  readonly trigger: Trigger | null;
  status: RunStatus;
  failure: FlowFailure | null;
  resume: Resume | null;
  steps: number;
  readonly startedAt: string;
}

export interface FlowFailure {
  readonly flow: string;
  readonly flowLabel: string;
  readonly version: number;
  readonly element: string | null;
  readonly elementLabel: string | null;
  /** What `$Flow.FaultMessage` holds. */
  readonly message: string;
  /** What a save shows for a Custom Error element, in place of the general message. */
  readonly custom?: SaveError;
}

/** An automation stopped by an error that no fault path takes. */
export class FlowError extends Error {
  constructor(readonly failure: FlowFailure) {
    super(failure.message);
    this.name = 'FlowError';
  }
}

export interface TraceStep {
  readonly flow: string;
  readonly element: string;
  readonly label: string;
  /** `Get Records`, `Decision`, `Start`. */
  readonly kind: string;
  readonly lines: readonly string[];
  readonly failed?: boolean;
}

// ---------------------------------------------------------------- actions the apps supply

export interface ActionParameter {
  readonly name: string;
  readonly label: string;
  readonly type: ScalarType | 'record' | 'any';
  readonly required?: boolean;
  readonly collection?: boolean;
  readonly description?: string;
}

/** Something an Action element can call: write an e-mail, post to a feed. */
export interface InvocableAction {
  /** As in the metadata: `actionType` (`apex`, `emailSimple`, `component`) and `actionName`. */
  readonly type: string;
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  /** The only objects it suits. The Flow Builder leaves it out of its list for an automation about others. */
  readonly objects?: readonly string[];
  readonly inputs: readonly ActionParameter[];
  readonly outputs: readonly ActionParameter[];
  /** Reaches something a rollback cannot undo, so a debug run that rolls back and an import preview leave it out. */
  readonly leavesDatabase?: boolean;
  /** For an action that does nothing because of an import: its outputs then, so that the preview, which leaves it out, goes the same way. */
  readonly importOutputs?: { readonly [name: string]: FlowValue };
  /** One entry per call, in order. An `error` takes the fault path of that call alone. */
  run(ctx: RunContext, calls: readonly { readonly [input: string]: FlowValue }[]): Promise<readonly ActionResult[]>;
}

export type ActionResult = { readonly outputs?: { readonly [name: string]: FlowValue }; readonly error?: undefined } | { readonly error: string };

// ---------------------------------------------------------------- what is stored

export interface StoredSession {
  readonly id: string;
  readonly userId: string;
  readonly flow: string;
  readonly version: number;
  /** Goes up with every screen; a second click on Next finds it changed. */
  readonly step: number;
  readonly state: JsonObject;
  readonly at: string;
}

export interface FlowJob {
  readonly id: string;
  /** `schedule`: some of the records of a schedule-triggered automation; their ids are in `state`. */
  readonly kind: 'path' | 'wait' | 'schedule';
  readonly flow: string;
  /** The scheduled path's name; the wait element for a waiting run. */
  readonly path: string;
  readonly object: string | null;
  readonly recordId: string | null;
  readonly userId: string;
  readonly runAt: string;
  readonly state: JsonObject | null;
  /** The import or undo whose save set it off. It runs within that as well, however much later. */
  readonly within: NonNullable<RunContext['within']> | null;
}

export interface FailedRun extends Omit<FlowFailure, 'custom'> {
  readonly at: string;
  readonly userId: string;
  readonly recordId: string | null;
  readonly source: RunContext['source'];
  readonly kind: 'record' | 'screen' | 'autolaunched' | 'scheduled' | 'path';
}

export interface AutomationStore {
  createSession(ctx: RunContext, session: StoredSession): Promise<void>;
  /** The person's own session, locked until the transaction ends. */
  session(ctx: RunContext, id: string): Promise<StoredSession | null>;
  /** False when `step` is no longer the session's step. */
  saveSession(ctx: RunContext, session: StoredSession, step: number): Promise<boolean>;
  endSession(ctx: RunContext, id: string): Promise<void>;
  /** Takes the place of the job of the same path and record. */
  addJobs(ctx: RunContext, jobs: readonly FlowJob[]): Promise<void>;
  /** Drops the waiting paths of these records and gives what they were. */
  cancelJobs(ctx: RunContext, flow: string, recordIds: readonly string[]): Promise<readonly Pick<FlowJob, 'path' | 'recordId' | 'userId' | 'within'>[]>;
  /** Keeps for which date a path ran for a record; `overAt` is when it need not be known any more. */
  pathRan(ctx: RunContext, run: Pick<FlowJob, 'flow' | 'path'> & { readonly recordId: string; readonly date: string; readonly overAt: string }): Promise<void>;
  /** The paths that ran for these records, each with the date it ran for. */
  pathsRun(ctx: RunContext, flow: string, recordIds: readonly string[]): Promise<readonly { readonly path: string; readonly recordId: string; readonly date: string }[]>;
  /** The record starts anew: its paths may run again for the same date. */
  forgetPathsRun(ctx: RunContext, flow: string, recordIds: readonly string[]): Promise<void>;
  /** Removes the next due job (of one kind) and returns it, inside the caller's transaction; null when none is due. */
  takeJob(ctx: RunContext, kind?: FlowJob['kind']): Promise<FlowJob | null>;
  /** Counts a job that could not be run and tries it again at `retryAt`. True when that was its last try: it is then set aside. */
  jobFailed(ctx: RunContext, id: string, retryAt: string, tries: number): Promise<boolean>;
  /** The runs that stopped before a deletion, the oldest first. */
  heldRuns(ctx: RunContext): Promise<readonly Interview[]>;
  /** Lets those of this automation (its id) go on at once, or takes them away. */
  release(ctx: RunContext, flow: string, goOn: boolean): Promise<void>;
  lastScheduledRun(ctx: RunContext, flow: string): Promise<string | null>;
  /** How often this schedule could not be run since `setLastScheduledRun`, this time included. */
  scheduleFailed(ctx: RunContext, flow: string): Promise<number>;
  setLastScheduledRun(ctx: RunContext, flow: string, at: string): Promise<void>;
  /** When the automation was last switched on; another version that took its place since then changes nothing. */
  activeSince(ctx: RunContext, flow: string): Promise<string | null>;
  logFailure(ctx: RunContext, run: FailedRun): Promise<void>;
  failures(ctx: RunContext, filter?: { readonly flow?: string; readonly limit?: number }): Promise<readonly FailedRun[]>;
  /** Deletes screens that nobody went on with, and failed runs and jobs set aside a long time ago: they hold values of records. */
  purge(ctx: RunContext): Promise<void>;
}
