import type { Design, DesignKind, DesignRef, DesignVersion, JsonObject, RunContext } from '../contracts.js';
import type { FolderLevel } from '../folders-api.js';

export type DesignErrorCode =
  | 'NOT_FOUND' | 'DUPLICATE' | 'STALE' | 'LOCKED' | 'IN_USE' | 'INVALID' | 'NEEDS_CONFIRMATION' | 'NOT_ALLOWED';

/** A refused design change. The message is written for the person using the Builder. */
export class DesignError extends Error {
  constructor(
    readonly code: DesignErrorCode,
    message: string,
    readonly details: {
      readonly references?: readonly DesignUse[];
      readonly currentVersion?: number;
      readonly problems?: readonly string[];
      /** What callers need and would no longer see (`NEEDS_CONFIRMATION`). */
      readonly missing?: readonly string[];
    } = {},
  ) {
    super(message);
    this.name = 'DesignError';
  }
}

/** A part of a design that only a new build may change. */
export interface LockedPart {
  /** `formula`, `start.connector`, `decisions[name=May_call].rules`: keys, and `[key=value]` to pick from a list. */
  readonly path: string;
  readonly reason: string;
}

export interface SaveOptions {
  /** The person has read the warning that values will be lost (a field's type or length changed). */
  readonly confirmDataLoss?: boolean;
}

export interface SaveDesign<B = JsonObject> extends DesignRef, SaveOptions {
  readonly label: string;
  readonly body: B;
  /** The version the person was editing; null for a new design. */
  readonly baseVersion: number | null;
  /** What was done, in a few words. Made from the differences when absent. */
  readonly summary?: string;
  /** Overrides what the kind does by itself (see `activation.ts`). */
  readonly activate?: boolean;
  /** For a new design only: the person it is private to. */
  readonly ownerId?: string | null;
}

export interface AmendDesign {
  /** The newest version the person saw. */
  readonly baseVersion: number;
  readonly summary: string;
  readonly change: (body: JsonObject) => JsonObject;
}

export interface SeedDesign<B = JsonObject> extends DesignRef {
  readonly label: string;
  readonly body: B;
  readonly locked?: boolean;
  readonly lockReason?: string | null;
  readonly lockedParts?: readonly LockedPart[];
  /** False leaves a page or an automation inactive. */
  readonly active?: boolean;
  readonly ownerId?: string | null;
  readonly summary?: string;
}

export interface SeedOptions {
  /** What to do with a design that is already there: `keep` leaves its content alone. Its locks always become the build's. */
  readonly existing: 'keep' | 'replace';
}

export interface SeedOutcome {
  readonly written: number;
  readonly kept: number;
  /** `listView Lead.All`: people deleted or renamed these, so the build does not bring them back, not even after the bin is emptied. */
  readonly deleted: readonly string[];
}

export type DesignAction =
  | 'created' | 'saved' | 'activated' | 'deactivated' | 'restored' | 'renamed' | 'shared' | 'cloned' | 'deleted' | 'undeleted'
  | 'erased';

export interface BodyChange {
  /** `Layout sections > Contact details > Label`. */
  readonly path: string;
  readonly kind: 'added' | 'removed' | 'changed' | 'reordered';
  readonly before: string | null;
  readonly after: string | null;
}

export interface DesignEvent {
  readonly id: number;
  readonly designId: string;
  readonly kind: DesignKind;
  readonly name: string;
  readonly label: string;
  readonly action: DesignAction;
  readonly version: number | null;
  readonly summary: string;
  readonly changes: readonly BodyChange[];
  readonly at: string;
  readonly by: string;
  readonly source: RunContext['source'];
  /** Only when the person's AI program made the change for them. */
  readonly through?: 'AI';
}

export interface HistoryFilter {
  readonly ref?: DesignRef;
  readonly kinds?: readonly DesignKind[];
  /** Designs of one object: `Lead` itself and everything named `Lead.…`. */
  readonly object?: string;
  readonly by?: string;
  /** For the next page: the last event id already shown. */
  readonly before?: number;
  readonly limit?: number;
}

export interface DeletedDesign extends DesignRef {
  readonly id: string;
  readonly label: string;
  readonly deletedAt: string;
  readonly deletedBy: string;
  /** When the purge job erases it. Null: never by itself, because an AI program deleted it. Only the person erases that. */
  readonly expiresAt: string | null;
  /** The person's AI program deleted it. */
  readonly throughAi?: true;
  /** For an app: how many other designs were deleted with it. They come back, or are erased, with it. */
  readonly withIt?: number;
}

/** What `whereUsed` can look for. A field is `Lead.Region__c`. */
export interface UseTarget {
  readonly kind: DesignKind;
  readonly name: string;
}

/** How a refusal names what uses a design. The label of a field alone doesn't say on which object it is. */
export const useName = ({ kind, name, label }: Pick<DesignUse, 'kind' | 'name' | 'label'>): string => `"${label}"${kind === 'field' && name.includes('.') ? ` of ${name.split('.')[0]!}` : ''}`;

export interface DesignUse extends DesignRef {
  readonly id: string;
  readonly label: string;
  /** Where in the design: `Layout sections > Who`, `Formula`. */
  readonly places: readonly string[];
  /** The field leaves this design when it is deleted, so this use stops nobody. */
  readonly letsGo?: boolean;
  /** The designs that change when it is taken out here, for the button beside the line. */
  readonly takeOut?: readonly DesignRef[];
  /** Why it can't be taken out here with a button. */
  readonly stays?: string;
  /** Whose own design it is, where the person who asks can't open it. */
  readonly ownerId?: string;
}

/** What the deletion of an object would do, for the window that asks. */
export interface ObjectRemoval {
  /** Why it can't be deleted at all; null when it can. */
  readonly refused: string | null;
  /** Everything outside the object that uses it and has to be changed first. A use without a name can't be opened. */
  readonly uses: readonly DesignUse[];
  /** What goes to the bin with it, by kind. Private designs of other people are counted, not named. */
  readonly goes: readonly { readonly kind: DesignKind; readonly count: number; readonly labels: readonly string[] }[];
  /** The apps that lose its tab. */
  readonly apps: readonly string[];
}

/** Something that was made for one app only, and can go to the bin with it. */
export interface AppPart extends DesignRef {
  readonly id: string;
  readonly label: string;
  /** Belongs to the app itself: its page assignments and its utility bar go in any case. */
  readonly always?: true;
  /** For an object: what goes with it. */
  readonly goes?: ObjectRemoval['goes'];
  /** An automation that is switched on: it goes only when the person agrees to switch it off. */
  readonly active?: true;
  /** The ids of the other parts that use it. While one of them stays, it stays too. */
  readonly usedBy: readonly string[];
}

/** Something the app uses that has to stay. */
export interface AppKept extends DesignRef {
  readonly id: string;
  readonly label: string;
  /** What else uses it. */
  readonly uses: readonly DesignUse[];
}

/** What the deletion of an app could take along, for the window that asks. */
export interface AppRemoval {
  readonly refused: string | null;
  readonly parts: readonly AppPart[];
  readonly kept: readonly AppKept[];
  /** The labels of its tabs and pages that came with the program. */
  readonly fixed: readonly string[];
}

/** An app with everything it shows and what that needs in turn. Designs that came with the program are never members. */
export interface AppMembers {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
  readonly isActive: boolean;
  readonly ofProgram: boolean;
  readonly members: readonly DesignRef[];
  /** The objects with a tab in its bar, whoever made them. */
  readonly shown: readonly string[];
}

/** For a program that opens each app to certain people only. Every name of an object is in lower case. */
export interface AppOwners {
  readonly apps: readonly AppMembers[];
  /** Each object that is there for apps made in the Builder alone, with the ids of these apps. None when its app was deleted and it stayed. */
  readonly owners: ReadonlyMap<string, readonly string[]>;
  /** The objects a report, a dashboard, an automation or a page is about, by `<kind> <name in lower case>`. */
  readonly about: ReadonlyMap<string, readonly string[]>;
}

/** What a program built on the platform keeps about an object and its records outside the designs and the record tables. */
export interface ObjectHook {
  /** What there still uses the object. Uses without a name are shown by their label alone. */
  uses(ctx: RunContext, object: string): Promise<readonly DesignUse[]>;
  /** The same for one field. */
  fieldUses?(ctx: RunContext, field: { readonly object: string; readonly name: string }): Promise<readonly DesignUse[]>;
  /** The object is erased, in the same transaction. Its records and what hung on them are gone already. */
  erased(ctx: RunContext, object: { readonly name: string; readonly keyPrefix: string }): Promise<void>;
  /** A field has another API name, in the same transaction. */
  fieldRenamed?(ctx: RunContext, field: { readonly object: string; readonly from: string; readonly to: string }): Promise<void>;
  /** An app is erased, in the same transaction. */
  appErased?(ctx: RunContext, app: string): Promise<void>;
}

export interface ListFilter {
  readonly kind: DesignKind;
  /** Only designs named `<object>.…`. */
  readonly object?: string;
}

export interface DesignStore {
  /** The newest version. Bodies are shared, frozen copies: change a `structuredClone`. */
  get<B = JsonObject>(ctx: RunContext, ref: DesignRef): Promise<Design<B> | null>;
  /** The version people get; null when none is active. */
  getActive<B = JsonObject>(ctx: RunContext, ref: DesignRef): Promise<Design<B> | null>;
  /** Shared designs and the person's own private ones, by label. */
  list<B = JsonObject>(ctx: RunContext, filter: ListFilter): Promise<Design<B>[]>;
  listActive<B = JsonObject>(ctx: RunContext, filter: ListFilter): Promise<Design<B>[]>;
  /** What the person may do with it, by the folder of a report or a dashboard; null when it is not there for them. */
  level(ctx: RunContext, ref: DesignRef): Promise<FolderLevel | null>;
  lockedParts(ctx: RunContext, ref: DesignRef): Promise<readonly LockedPart[]>;
  versions(ctx: RunContext, ref: DesignRef): Promise<Omit<DesignVersion, 'body'>[]>;
  version<B = JsonObject>(ctx: RunContext, ref: DesignRef, version: number): Promise<DesignVersion<B> | null>;

  save<B = JsonObject>(ctx: RunContext, input: SaveDesign<B>): Promise<Design<B>>;
  /** One small change to the version people get, which stays active, and to a draft that waits beside it, which stays a draft. Returns the newest version. */
  amend(ctx: RunContext, ref: DesignRef, input: AmendDesign): Promise<Design>;
  activate(ctx: RunContext, ref: DesignRef, version?: number): Promise<Design>;
  deactivate(ctx: RunContext, ref: DesignRef): Promise<Design>;
  /** Makes an old version's content the new current version. */
  restore(ctx: RunContext, ref: DesignRef, version: number, options?: SaveOptions): Promise<Design>;
  /** A new label always; a new name only while nothing uses the old one. */
  rename(ctx: RunContext, ref: DesignRef, to: { readonly name?: string; readonly label?: string; readonly pluralLabel?: string }): Promise<Design>;
  /** Private to one person, or shared (null). */
  share(ctx: RunContext, ref: DesignRef, ownerId: string | null): Promise<Design>;
  clone(ctx: RunContext, ref: DesignRef, to: { readonly name: string; readonly label: string; readonly ownerId?: string | null }): Promise<Design>;

  /**
   * To the bin for 15 days. Refused while something uses it, unless `evenIfUsed` (never for objects, fields and layouts).
   * Everything that belongs to an object goes with it.
   */
  remove(ctx: RunContext, ref: DesignRef, options?: { readonly evenIfUsed?: boolean }): Promise<DeletedDesign>;
  /** What the deletion of an object would do, without doing it. */
  objectRemoval(ctx: RunContext, object: string): Promise<ObjectRemoval>;
  /** What was made only for an app, without doing anything. */
  appRemoval(ctx: RunContext, app: string): Promise<AppRemoval>;
  /** Every app with what belongs to it, and whose each object is. */
  appOwners(ctx: RunContext): Promise<AppOwners>;
  /** Deletes an app with the chosen parts (their ids from `appRemoval`), all or nothing. They come back with the app. */
  removeApp(ctx: RunContext, app: string, options?: { readonly parts?: readonly string[]; readonly switchOff?: boolean }): Promise<DeletedDesign>;
  /** What was deleted together with an object or an app is not listed: it comes back, or is erased, with that. */
  bin(ctx: RunContext, filter?: { readonly kind?: DesignKind; readonly object?: string }): Promise<DeletedDesign[]>;
  /** The label of the deleted object that a deleted design belongs to; null for any other design. */
  deletedObjectOf(ctx: RunContext, id: string): Promise<string | null>;
  /** The label of the deleted app that a design was deleted with; null for any other design. */
  deletedAppOf(ctx: RunContext, id: string): Promise<string | null>;
  undelete(ctx: RunContext, id: string): Promise<Design>;
  erase(ctx: RunContext, id: string): Promise<void>;
  /** The job: erases what has been in the bin for 15 days. Returns what it erased. */
  purge(ctx: RunContext): Promise<DeletedDesign[]>;

  history(ctx: RunContext, filter?: HistoryFilter): Promise<DesignEvent[]>;
  whereUsed(ctx: RunContext, target: UseTarget): Promise<DesignUse[]>;
  /** The newest body of a design without what it shows of the target, or why it can't be left out. Saves nothing. */
  withoutUse(ctx: RunContext, target: UseTarget, design: DesignRef): Promise<{ readonly body: JsonObject; readonly why?: undefined } | { readonly body?: undefined; readonly why: string }>;
  /** A number that changes whenever a design of these kinds (or of any kind) changes. */
  generation(ctx: Pick<RunContext, 'db'>, kinds?: readonly DesignKind[]): Promise<number>;

  /** The build's own designs, and the only way to write locked ones. Never reachable from a page. */
  seed(ctx: RunContext, designs: readonly SeedDesign[], options: SeedOptions): Promise<SeedOutcome>;
}

/** What a design change does to stored data. The schema service plugs in here for objects and fields. */
export interface DesignApplier {
  readonly kinds: readonly DesignKind[];
  /** Runs in the change's transaction, after the design is written. Throwing undoes the change. */
  apply(ctx: RunContext, change: AppliedChange): Promise<void>;
  /** Once, after the last design of a seed is written. */
  afterSeed?(ctx: RunContext): Promise<void>;
}

export interface AppliedChange extends DesignRef {
  readonly id: string;
  readonly action: 'create' | 'update' | 'rename' | 'delete' | 'undelete' | 'erase';
  readonly before: JsonObject | null;
  readonly after: JsonObject | null;
  /** The name before a rename. */
  readonly oldName?: string;
  readonly confirmDataLoss: boolean;
  /** The build's own load: designs may arrive before the ones they mention. */
  readonly seeding: boolean;
}

/** Follows a path such as `Room__r.Is_Free__c` from an object to the field it ends at. */
export interface FieldResolver {
  (ctx: Pick<RunContext, 'db'>, object: string, path: string): Promise<{ readonly object: string; readonly field: string } | null>;
  /** The same for many paths in one question: it looks only once which state the designs are in. Not for use across a change. */
  readonly forOneQuestion?: (ctx: Pick<RunContext, 'db'>) => FieldResolver;
}
