/**
 * The types that every part of the program shares.
 *
 * The shapes of designs. Only the parts the engines read are typed; unknown keys are kept, never dropped.
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

// ---------------------------------------------------------------- designs

export const DESIGN_KINDS = [
  'object', 'field', 'validationRule', 'layout', 'compactLayout', 'searchLayout', 'listViewButtons', 'quickAction',
  'button', 'path', 'globalValueSet', 'page', 'pageAssignment', 'listView', 'flow', 'reportType',
  'reportFolder', 'report', 'dashboardFolder', 'dashboard', 'app', 'tab', 'text', 'setting', 'emailTemplate',
] as const;
export type DesignKind = (typeof DESIGN_KINDS)[number];

/**
 * `name` is the API name, unique within its kind. A part of an object is `Object.Name` (field `Lead.Region__c`, layout
 * `Lead.Lead Layout`, list view `Lead.AllOpenLeads`).
 */
export interface DesignRef {
  readonly kind: DesignKind;
  readonly name: string;
}

export interface Design<B = JsonObject> extends DesignRef {
  readonly id: string;
  readonly label: string;
  readonly body: B;
  /** The newest saved version. */
  readonly version: number;
  /** The version users get; null when none is active. Kinds without activation keep it equal to `version`. */
  readonly activeVersion: number | null;
  readonly locked: boolean;
  readonly lockReason: string | null;
  /** The person a private design (a list view, a report) belongs to; null for a shared one. */
  readonly ownerId: string | null;
  readonly createdAt?: string;
  readonly updatedAt: string;
  readonly updatedBy: string;
  /** Only in the answer to a change: what the person should know about it, such as a deleted field that a restored layout no longer shows. */
  readonly note?: string;
}

export interface DesignVersion<B = JsonObject> {
  readonly version: number;
  readonly body: B;
  readonly label: string;
  readonly savedAt: string;
  readonly savedBy: string;
  /** What the person did, in a few words ("Added Decision Maker Email to Contact details"). */
  readonly summary: string;
}

// ---------------------------------------------------------------- objects and fields

export type FieldType =
  | 'id' | 'autonumber' | 'formula' | 'rollup' | 'reference' | 'boolean' | 'currency' | 'date' | 'datetime' | 'email'
  | 'location' | 'double' | 'int' | 'percent' | 'phone' | 'picklist' | 'multipicklist' | 'string' | 'textarea'
  | 'longtextarea' | 'richtext' | 'encryptedstring' | 'time' | 'url' | 'address' | 'name';

export interface PicklistValue {
  readonly value: string;
  readonly label: string;
  readonly default?: boolean;
  readonly active?: boolean;
  /** Of an opportunity stage or a task status: the record is closed with it, and won. */
  readonly closed?: boolean;
  readonly won?: boolean;
  /** Of a lead status: a converted lead gets it. */
  readonly converted?: boolean;
  /** Of a campaign member's status: the member has responded. */
  readonly responded?: boolean;
}

/** Which records a lookup offers. A required filter also refuses a save with any other record; an optional one only shortens the search. */
export interface LookupFilter {
  readonly optional: boolean;
  /** `1 AND (2 OR 3)`; every criterion must hold when it is null. */
  readonly logic: string | null;
  /** Null for the standard words. */
  readonly errorMessage: string | null;
  /** Shown where the person looks for a record. */
  readonly infoMessage: string | null;
  readonly items: readonly {
    /** A field of the looked-up object, or a path from it. */
    readonly field: string;
    readonly operator: FilterOperator;
    readonly value: string | null;
    /** Instead of `value`: `$Source.AccountId` is a field of the record with the lookup, `$User.Id` one of the current user. */
    readonly valueField?: string;
  }[];
}

export interface FieldDef {
  readonly object: string;
  readonly name: string;
  readonly label: string;
  readonly type: FieldType;
  /** For formulas and roll-ups: the type of the result. */
  readonly resultType?: Exclude<FieldType, 'formula' | 'rollup'>;
  readonly custom: boolean;
  readonly length?: number;
  readonly precision?: number;
  readonly scale?: number;
  readonly required?: boolean;
  readonly unique?: boolean;
  readonly externalId?: boolean;
  readonly description?: string | null;
  readonly helpText?: string | null;
  readonly defaultValue?: Json;
  readonly defaultValueFormula?: string | null;
  readonly formula?: string;
  /** The "treat blank fields as zeroes" choice of a formula field. */
  readonly blankAsZero?: boolean;
  /** A locked function of the server computes this field instead of its formula. */
  readonly computedBy?: string;
  readonly picklist?: readonly PicklistValue[];
  readonly restrictedPicklist?: boolean;
  readonly controllingField?: string | null;
  /** By value of the controlling field (`checked` and `unchecked` for a checkbox): the values this picklist then offers. */
  readonly dependentValues?: Readonly<Record<string, readonly string[]>>;
  /** Only of a lookup whose filter is active. */
  readonly lookupFilter?: LookupFilter;
  readonly referenceTo?: readonly string[];
  /** `Room__r`, `Owner`: how formulas and queries step through the lookup. */
  readonly relationshipName?: string | null;
  readonly rollup?: { readonly childObject: string; readonly childField: string; readonly operation: 'count' | 'sum' | 'min' | 'max'; readonly summarizedField?: string; readonly filters?: readonly FilterItem[] };
  readonly createable: boolean;
  readonly updateable: boolean;
  readonly htmlFormatted?: boolean;
  readonly trackHistory?: boolean;
  readonly locked?: boolean;
  /** Set when the program's own code names the field: the whole sentence for the person, who may still change the label, the help text and the place. */
  readonly usedByProgram?: string;
  /** Per role: hidden, or read-only. A role that is not listed may read and edit. */
  readonly access?: Readonly<Record<string, 'hidden' | 'readonly'>>;
  readonly displayFormat?: string;
}

export interface ObjectDef {
  readonly name: string;
  readonly label: string;
  readonly labelPlural: string;
  readonly keyPrefix: string;
  readonly custom: boolean;
  readonly nameField: string;
  readonly nameAutoNumberFormat?: string | null;
  readonly description?: string | null;
  /** The icon in the design system, such as `standard:lead` or `custom:custom22`. */
  readonly icon: string;
  readonly searchable: boolean;
  readonly allowActivities?: boolean;
  readonly trackHistory?: boolean;
  readonly trackFeed?: boolean;
  /** Users belong to nobody, and some details belong to their parent's owner. */
  readonly hasOwner?: boolean;
}

export interface ObjectDescribe extends ObjectDef {
  readonly fields: readonly FieldDef[];
  readonly childRelationships: readonly { readonly object: string; readonly field: string; readonly relationshipName: string | null }[];
}

// ---------------------------------------------------------------- records and queries

/** A record's values by API name. Date/times are ISO text in UTC, dates `YYYY-MM-DD`, money and numbers are numbers. */
export type RecordValues = { [apiName: string]: FieldValue };
export type FieldValue = null | boolean | number | string;

export interface CrmRecord {
  readonly id: string;
  readonly object: string;
  readonly values: RecordValues;
}

export type FilterOperator =
  | 'equals' | 'notEqual' | 'lessThan' | 'greaterThan' | 'lessOrEqual' | 'greaterOrEqual' | 'contains' | 'notContain'
  | 'startsWith' | 'endsWith' | 'includes' | 'excludes' | 'within' | 'isNull' | 'in' | 'notIn';

export interface FilterItem {
  /** A field, or a path through lookups: `Account.Industry`. */
  readonly field: string;
  readonly operator: FilterOperator;
  /** The filter of a date also takes a relative one (`TODAY`, `LAST_N_DAYS:7`). */
  readonly value: FieldValue | readonly FieldValue[];
  /** The value is one value even when it has a comma. Without it a comma separates several. */
  readonly literal?: boolean;
}

export interface SortItem {
  readonly field: string;
  readonly direction: 'asc' | 'desc';
  readonly nulls?: 'first' | 'last';
}

export interface QuerySpec {
  readonly object: string;
  readonly fields: readonly string[];
  readonly filters?: readonly FilterItem[];
  /** `1 AND (2 OR 3)`; every filter must hold when it is absent. */
  readonly logic?: string | null;
  /** A lookup filter beside them. It may ask about fields the person can't see, so it never comes from the person's own request. */
  readonly lookupFilter?: { readonly filters: readonly FilterItem[]; readonly logic: string | null };
  readonly sort?: readonly SortItem[];
  readonly limit?: number;
  readonly offset?: number;
  readonly search?: string;
  /** For the search page: look only in the fields that the object's search layout names. A list is searched in all its texts. */
  readonly searchLayoutOnly?: boolean;
  /** For a list: its columns, whose picklist values and names of other records are searched beside the record's own texts. */
  readonly searchColumns?: readonly string[];
  /** "Filter by owner": `mine` keeps the records the running user owns. */
  readonly scope?: 'everything' | 'mine';
  /** Also counts every record that matches, into `QueryResult.total`. */
  readonly withTotal?: boolean;
  readonly includeDeleted?: boolean;
}

export interface QueryResult {
  readonly records: readonly CrmRecord[];
  readonly total?: number;
}

export interface FieldError {
  /** Null for a message at the top of the page. */
  readonly field: string | null;
  readonly message: string;
  readonly code: string;
}

/** Thrown when a save is refused; the page shows each message at its field. */
export class SaveError extends Error {
  constructor(readonly errors: readonly FieldError[]) {
    super(errors.map((e) => e.message).join('; '));
    this.name = 'SaveError';
  }
}

// ---------------------------------------------------------------- the running context

/** The signed-in person, as formulas ($User), automations and rules see them. */
export interface UserContext {
  readonly id: string;
  readonly role: string;
  /** Every field of the person's User record, Session fields included. */
  readonly values: RecordValues;
  readonly timeZone: string;
  /** Set while the person's AI program works for them: the history says so. */
  readonly through?: 'AI';
}

/** The database as the engines see it: `pg`'s client and pool, and PGlite in tests, all fit. */
export interface Db {
  query<R extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<{ rows: R[]; rowCount?: number | null }>;
}

/** A Db whose calls are all in one open transaction. */
export interface Tx extends Db {
  readonly inTransaction: true;
}

/**
 * Which records of an object are there: a condition in SQL on its table, which has the name `alias`, or null for all.
 * It holds wherever the table is read: for the records asked for, through a lookup and in a rollup.
 */
export type RowRule = (object: string, alias: string) => string | null;

/** What stands where the name of a record would be that is out of reach for whoever asks. */
export const CLOSED_RECORD = "A record you can't open";

export interface RunContext {
  readonly db: Db;
  readonly user: UserContext;
  /** The clock. Tests move it; nothing reads the machine's clock directly. */
  readonly now: Date;
  /** Where the change comes from, for history and for rules that differ by source. */
  readonly source: 'page' | 'import' | 'automation' | 'job' | 'builder' | 'migration';
  /** Everything in this run is undone at the end. A hook must not do anything then that the database can't undo. */
  readonly dryRun?: boolean;
  /**
   * Set on everything an import or its undo saves, also on what automations save because of it, whose `source` is their
   * own. An import posts notes but never writes an e-mail; an undo sends nothing at all. `merge`: the server
   * makes one record of two, or two of one again; nothing new happened to them, so that sends nothing either. `move`: records
   * come from another program, which has sent what had to be sent.
   */
  readonly within?: 'import' | 'undo' | 'merge' | 'move';
  /**
   * The automations that people make don't run for what this run saves, nor for what is saved because of it. Validation
   * rules and the hooks of the program itself (locked rules) run all the same.
   */
  readonly withoutAutomations?: boolean;
  /**
   * Set on the work of an AI program: whether its person said yes to exactly this. `what` tells one change from another, `text` is the
   * question. `waits`: nobody has answered yet, and the person finds the question in the program. Without it nothing can be asked.
   */
  readonly askPerson?: (ask: { readonly what: Json; readonly text: string }) => 'yes' | 'no' | 'waits';
  /** For reading only: a save must find its own record again, also when the person has just given it away. */
  readonly rows?: RowRule;
  /**
   * For saving, deleting and undeleting: the records that are there for whoever asks. One that is not is answered like an
   * id that never was. It is asked of the record as it is while it is held, so nobody can give it away in between, and of
   * every record that a lookup is newly pointed at. What a save does beyond that (its hooks, its automations) is not held by it.
   */
  readonly reach?: RowRule;
  /**
   * Work that is the server's by its `source`, done with this person's rights: an automation with screens, one that a
   * button starts, one that is tried out. What it reads holds no field that is hidden from their role, as on a page.
   * Whoever sets it takes it off again for what a save sets off, which is the server's own work.
   */
  readonly forPerson?: boolean;
}

// ---------------------------------------------------------------- records service (implemented in records/)

export interface SaveOptions {
  /** Import and migration may set audit fields. */
  readonly allowAuditFields?: boolean;
  /** Changes nothing in the end: runs every step and rolls back (import preview, Debug). */
  readonly dryRun?: boolean;
  /** The server's own work (lead conversion) may set fields that nobody edits, such as `IsConverted`. Never from a page. */
  readonly allowSystemFields?: boolean;
}

export interface RecordsService {
  /** `ctx`: inside a transaction, so that it takes no second connection. */
  describe(object: string, ctx?: Pick<RunContext, 'db'>): Promise<ObjectDescribe>;
  objects(ctx?: Pick<RunContext, 'db'>): Promise<readonly ObjectDef[]>;
  get(ctx: RunContext, object: string, id: string, fields?: readonly string[]): Promise<CrmRecord | null>;
  query(ctx: RunContext, spec: QuerySpec): Promise<QueryResult>;
  count(ctx: RunContext, spec: QuerySpec): Promise<number>;
  create(ctx: RunContext, object: string, values: RecordValues, options?: SaveOptions): Promise<CrmRecord>;
  update(ctx: RunContext, object: string, id: string, values: RecordValues, options?: SaveOptions): Promise<CrmRecord>;
  /** To the recycle bin; `undelete` brings it back within 15 days. Gives every record that went, also those that belonged to it. */
  remove(ctx: RunContext, object: string, id: string): Promise<readonly Pick<CrmRecord, 'object' | 'id'>[]>;
  undelete(ctx: RunContext, object: string, id: string): Promise<CrmRecord>;
  /** Runs `work` in one transaction; every nested save joins it. */
  transaction<T>(ctx: RunContext, work: (ctx: RunContext & { readonly db: Tx }) => Promise<T>): Promise<T>;
}

/** What the records service calls around a save. The automation engine and the program's own rules plug in here. */
export interface SaveHook {
  readonly name: string;
  beforeSave?(ctx: RunContext, change: RecordChange): Promise<void>;
  afterSave?(ctx: RunContext, change: RecordChange): Promise<void>;
  afterDelete?(ctx: RunContext, change: RecordChange): Promise<void>;
  /** Whether `afterDelete` does anything for records of this object now. Without it, it is taken to. When no hook does, many records are deleted together. */
  hearsDelete?(ctx: RunContext, object: string): Promise<boolean>;
  /**
   * The same for a whole batch (an import saves 200 records at a time); used instead of the single form when present.
   * To refuse some records of the batch, return their errors by record id. Throwing refuses the batch, which is then
   * tried again in halves until the records at fault stand alone, so a hook may run more than once for a record whose
   * first try was undone.
   */
  beforeSaveMany?(ctx: RunContext, changes: readonly RecordChange[]): Promise<RefusedRecords | void>;
  afterSaveMany?(ctx: RunContext, changes: readonly RecordChange[]): Promise<RefusedRecords | void>;
  /** After a record came back from the recycle bin. */
  afterUndelete?(ctx: RunContext, change: RecordChange): Promise<void>;
  /**
   * Before records leave the recycle bin for good, in the same transaction. They can still be read from their own table;
   * what was deleted with them may be gone already. Throwing keeps them all.
   */
  beforeErase?(ctx: RunContext, object: string, ids: readonly string[]): Promise<void>;
  /**
   * By object, the picklist fields whose values this hook holds to a rule. Replacing a value on all records runs no hooks,
   * so it is refused on these.
   */
  readonly guardedFields?: Readonly<Record<string, readonly string[]>>;
  /**
   * True for a change that must be saved: only a locked validation rule may refuse it. Asked before the before-save hooks,
   * when only `given` and the values it leads to are known (a dependent picklist then refuses nothing), and again after them.
   */
  mustSave?(change: RecordChange): boolean;
  /**
   * For automations that people make: neither what this hook refuses before the save nor what it sets can stop a change that
   * must be saved; such a record is then prepared again without it. After the save it finds `mustSave` on the change, and
   * has to undo its own failed work itself. It is left out of a run with `withoutAutomations`.
   */
  readonly mayFail?: boolean;
  /** Tells a hook with `mayFail` that a record was saved without what it did, and what would have stopped the save. */
  overruled?(ctx: RunContext, change: RecordChange, errors: readonly FieldError[]): void;
}

export type RefusedRecords = ReadonlyMap<string, SaveError>;

export interface RecordChange {
  readonly object: string;
  readonly isNew: boolean;
  /** The record before the change; null for a new one. */
  readonly old: CrmRecord | null;
  /** The record being saved. A before-save hook changes it here; an after-save hook reads the stored values. */
  readonly record: { readonly id: string; readonly object: string; values: RecordValues };
  /** Only the values the caller asked for, as they were before any hook changed the record. Absent for a delete or an undelete. */
  readonly given?: Readonly<RecordValues>;
  /** Set for the after-save hooks when a hook's `mustSave` says so: an automation that fails now may not undo the save. */
  readonly mustSave?: boolean;
}

// ---------------------------------------------------------------- pages

export interface VisibilityRule {
  readonly booleanFilter: string | null;
  readonly criteria: readonly {
    /** `{!Record.Status}`, `{!Record.Room__r.Is_Free__c}`, `{!$User.Role}`, `{!$Client.FormFactor}`. */
    readonly leftValue: string;
    readonly operator: 'EQUAL' | 'NE' | 'GT' | 'GE' | 'LT' | 'LE' | 'CONTAINS' | 'BLANK' | 'NOT_BLANK';
    readonly rightValue: string | null;
  }[];
}

export interface ComponentProperty {
  readonly name: string;
  readonly type?: string | null;
  readonly value: string | null;
  readonly valueList: { readonly valueListItems: readonly { readonly value: string; readonly visibilityRule: VisibilityRule | null }[] } | null;
}

export interface ComponentInstance {
  readonly componentName: string;
  readonly identifier: string;
  readonly componentInstanceProperties: readonly ComponentProperty[];
  readonly visibilityRule: VisibilityRule | null;
}

export interface FieldInstance {
  readonly fieldItem: string;
  readonly identifier: string;
  readonly fieldInstanceProperties: readonly { readonly name: string; readonly value: string }[];
  readonly visibilityRule: VisibilityRule | null;
}

export interface PageRegion {
  readonly name: string;
  readonly type: 'Region' | 'Facet';
  readonly itemInstances: readonly { readonly componentInstance: ComponentInstance | null; readonly fieldInstance: FieldInstance | null }[];
}

export interface PageBody {
  readonly type: 'RecordPage' | 'HomePage' | 'AppPage';
  readonly sobjectType: string | null;
  readonly masterLabel: string;
  readonly description: string | null;
  readonly template: { readonly name: string };
  readonly flexiPageRegions: readonly PageRegion[];
}
