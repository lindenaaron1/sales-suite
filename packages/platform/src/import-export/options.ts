import type { UserContext } from '../contracts.js';
import type { Platform } from '../platform.js';
import type { ExportSources } from './exports/sources.js';
import type { StoredTable } from './exports/stored.js';
import type { FileStore } from './files/store.js';
import type { CleanRow, CleanUpdate, PlannerOptions } from './imports/rows.js';

export interface ImportExportOptions {
  readonly platform: Pick<Platform, 'records' | 'context'>;
  readonly files: FileStore;
  /**
   * The person as a request of theirs would give them: work goes on in their name after a restart, and each part of it
   * is done as they are then. Null when their User record is gone or they may not work here any more: the work then
   * ends as failed.
   */
  readonly userFor: (id: string) => Promise<UserContext | null>;
  /** Who may start and download the full export, which holds every field of every record. Without it, the owner. */
  readonly mayTakeAll?: (user: UserContext) => boolean;
  /** Who may use the imports of other people and download their exports. Without it, the owner. */
  readonly maySeeOthers?: (user: UserContext) => boolean;
  /**
   * Whether the person may still do this, asked when work is taken up after a restart and before each part of it while
   * it runs. `full` is the export of all data. `objects`: what the work is about, where that is known. If not, the
   * work stops. Without it, yes.
   */
  readonly stillMay?: (user: UserContext, work: 'import' | 'export' | 'full', objects?: readonly string[]) => boolean;
  /** Whether records can be closed to this person: see the planner's option. */
  readonly held?: PlannerOptions['held'];
  /** Why no import or undo may start at this moment, in words for the person; null when it may. A preview may always be made. */
  readonly whyNotNow?: () => Promise<string | null>;
  /** What only the server knows how to turn into rows: list views and reports. */
  readonly sources?: ExportSources;
  /** Tables of the server's own that belong to the data, each a file of its own in the full export. */
  readonly fullTables?: readonly StoredTable[];
  /** Applied to every imported row after the engine's own tidying, such as one spelling per city. */
  readonly cleanRow?: CleanRow;
  /** Applied to a row that matches a record, when a cell depends on what the record holds. Only fields the row fills are used. */
  readonly cleanUpdate?: CleanUpdate;
  /** Told when a step ends, for a notice to the person who asked for it. */
  readonly onFinished?: (event: FinishedEvent) => void | Promise<void>;
  /** Lines without any personal data. */
  readonly log?: (line: string) => void;
  /** Rows saved together, 200 unless given. */
  readonly batchSize?: number;
  /** After this long without a sign of life another server may go on with the work. */
  readonly leaseSeconds?: number;
  /** After this long without progress the work hangs, and the lease is given up. Without it, 10 minutes. */
  readonly stuckSeconds?: number;
}

export interface FinishedEvent {
  readonly what: 'preview' | 'import' | 'undo' | 'export';
  readonly id: string;
  readonly userId: string;
  readonly ok: boolean;
}

/** Ends work whose person is gone. It saves no record. */
export const NOBODY: UserContext = { id: 'system', role: 'system', values: {}, timeZone: 'UTC' };

export const isOwner = (user: UserContext): boolean => user.role === 'owner';

export const KEEP_EXPORTS_HOURS = 48;
export const KEEP_IMPORTS_DAYS = 30;
/** How long a preview may be used to start its import. */
export const KEEP_PREVIEW_HOURS = 24;
