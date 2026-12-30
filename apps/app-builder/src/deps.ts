import type { DesignRef, JsonObject, Platform, RunContext } from '@sales-suite/platform';
import type { DesignProblem } from '@sales-suite/platform/api';
import type { AutomationEngine, ProgramStep } from '@sales-suite/platform/automation';

/** What the Builder's routes work on. The app that runs the server gives it. */
export interface BuilderDeps {
  readonly platform: Platform;
  readonly automation: AutomationEngine;
  /** For names in histories. */
  readonly names: (ctx: RunContext, ids: readonly string[]) => Promise<ReadonlyMap<string, string>>;
  readonly health: (ctx: RunContext) => Promise<Health>;
  /** Tries out a list view or a report without keeping anything. Nothing for other kinds. */
  readonly tryOut: (ctx: RunContext, design: DesignRef & { readonly body: JsonObject }) => Promise<readonly DesignProblem[]>;
  /** By API name, the objects with a label and the people who can open them, where a team gives its people some apps only. Null when nobody's apps are limited. */
  readonly openTo?: (ctx: RunContext) => Promise<ReadonlyMap<string, { readonly label: string; readonly people: ReadonlySet<string> }> | null>;
  /** The setting of this name that the program reads, with the object it is about; null for any other name. */
  readonly readsSetting: (name: string) => { readonly object: string | null } | null;
  /** Why this design has to stay under its name; null for all others. */
  readonly mustStay: (ref: DesignRef) => string | null;
  /** Moves what is kept under an app's API name outside the designs, in the same transaction. */
  readonly appRenamed: (ctx: RunContext, from: string, to: string) => Promise<void>;
  /** What the app itself does around a save, in the order it runs. */
  readonly programSteps: readonly ProgramStep[];
}

export interface JobHealth {
  readonly job: string;
  readonly schedule: string;
  /** Nothing to worry about: the last run ended well and is not overdue. */
  readonly ok: boolean;
  readonly runs: readonly { readonly startedAt: string; readonly finishedAt: string | null; readonly ok: boolean | null; readonly counts: Readonly<Record<string, number>>; readonly error: string | null }[];
}

/** GET /builder/health */
export interface Health {
  readonly jobs: readonly JobHealth[];
  /** How many records of each object there are. */
  readonly records: readonly { readonly object: string; readonly label: string; readonly count: number }[];
  /** Runs of automations that failed. */
  readonly failedRuns: number;
  /** E-mails that were only written down: this program sends none. */
  readonly notSent: number;
}
