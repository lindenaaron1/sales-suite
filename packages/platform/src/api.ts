/**
 * What the screens and the server say to each other. Every path is under `/api/crm`. Bodies and answers are JSON unless
 * a line says otherwise. An error answer is an `ApiError` with status 400 (refused save), 403, 404, 409 (someone else
 * saved first) or 500.
 */

import type {
  CrmRecord, Design, DesignKind, DesignRef, DesignVersion, FieldError, FieldValue, FilterItem, Json, JsonObject,
  ObjectDef, ObjectDescribe, PageBody, QuerySpec, RecordValues, SortItem,
} from './contracts.js';
import type { AppRemoval, ObjectRemoval } from './design-store/types.js';
import type { FolderLevel } from './folders-api.js';
import type { ListSettings } from './page-engine/list-settings.js';
import type { ConvertedObject, LeadConversion } from './page-engine/record-rules.js';
import type { ReportChart, ReportColumnInfo, ReportShow } from './reports/result.js';

export const API_BASE = '/api/crm';
/** Sentences of the program that the connection for AI programs looks for, to add what the AI does next. */
export const SAID = {
  /** Ends every refusal of something that only the person does. */
  personDoes: 'in the App Builder.',
  aiCant: "An AI program can't do this. The person does it in the App Builder.",
  /** Ends every refusal of something that an AI program does only after its person's yes. */
  aiWaits: 'Nothing was changed yet: your person has to say yes first. Sales Suite asks them at the bell on every Sales page. When they have said yes, send exactly the same change again.',
  aiNo: 'Nothing was changed: your person said no to this. Leave it as it is, and ask them before you try it again.',
  stale: 'Open it again and repeat your change.',
  recordNotSaved: "This record can't be saved, so the automation runs without it:",
} as const;

export interface ApiError {
  readonly message: string;
  readonly errors?: readonly FieldError[];
  /** 409: the version or time stamp the server holds now. */
  readonly current?: Json;
}

/**
 * A record as a screen shows it: `values` are the stored values, `display` the texts a person reads for them
 * (a lookup's name, a picklist label, a number or date in the person's format). Fields hidden from the person are absent.
 */
export interface RecordView extends CrmRecord {
  readonly display: { readonly [apiName: string]: string };
  readonly access: { readonly edit: boolean; readonly delete: boolean };
  /** The shown fields whose text is HTML: rich text and link formulas, also those read through a lookup (`Project__r.Links__c`). */
  readonly html?: readonly string[];
}

// ---------------------------------------------------------------- session and navigation

/** GET /session?app=<app name> */
export interface SessionView {
  readonly user: { readonly id: string; readonly name: string; readonly firstName: string; readonly email: string; readonly role: string; readonly timeZone: string; readonly values: RecordValues; readonly permissions?: readonly string[] };
  readonly can: {
    readonly sales: boolean;
    readonly builder: boolean;
    readonly importExport: boolean;
  };
  readonly app: Design;
  /**
   * Every activated app. `own`: made in the App Builder, with an address of its own (`/apps/<name>`). `icon` is the name of a
   * drawing and `color` is `#RRGGBB`; both may be null, and then the page shows the first letters of the label.
   */
  readonly apps: readonly { readonly name: string; readonly label: string; readonly icon: string | null; readonly color: string | null; readonly own?: boolean }[];
  /** The app's tabs in its order, and every other tab a person may add. */
  readonly tabs?: readonly Design[];
  readonly objects: readonly ObjectDef[];
  readonly labels: { readonly [key: string]: string };
  /** The names of the actions that can be started from anywhere (`GLOBAL_ACTIONS`), as their designs give them. */
  readonly actionNames?: { readonly [action: string]: string };
  /** Grows with every design change. Every answer carries it in the `x-design-generation` header. */
  readonly generation: number;
  /** How this person set up the screens, by names of the screens' own. PUT /settings { key, value } keeps one; null forgets it. */
  readonly settings?: { readonly [key: string]: Json };
}

/**
 * An app made in the App Builder, with a place in the strip and an address of its own.
 * GET /apps/own -> OwnAppView[]: every activated one. The session has them too.
 */
export interface OwnAppView {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** The name of a drawing. Null: the first letters of the label. */
  readonly icon: string | null;
  /** `#RRGGBB`. Null: the page picks one. */
  readonly color: string | null;
  readonly description: string;
}
/** GET /notices: what the bell shows, the newest first. POST /notices/read { upTo } marks that one and the older ones as read -> the list */
export interface Notice {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** An address of Sales Suite. */
  readonly href: string | null;
  readonly at: string;
  readonly read: boolean;
}

/** GET /objects/:object/describe -> ObjectDescribe */
export type DescribeView = ObjectDescribe;
/** GET /objects/:object/layout: the page layout a New window draws when no record page is open, and the object's active path for a board. */
export interface LayoutView {
  readonly layout: Design | null;
  readonly path: Design | null;
}
/** GET /address-lists: what the State and Country of an address can be, by the names records hold. */
export interface AddressListsView {
  readonly countries: readonly string[];
  readonly states: readonly { readonly name: string; readonly country: string }[];
}

// ---------------------------------------------------------------- pages

/** What the page engine needs to draw one page. */
export interface ResolvedPage {
  readonly page: Design<PageBody>;
  /** The page layout, compact layout and Path that apply, for the components that show them. */
  readonly layout: Design | null;
  readonly compactLayout: Design | null;
  readonly path: Design | null;
  readonly actions: readonly ActionView[];
  readonly relatedLists: readonly RelatedListDef[];
  readonly record: RecordView | null;
}

/**
 * GET /pages/record/:object/:id, GET /pages/home, GET /pages/app/:pageName. `?preview=<page name>&version=<n>` shows a
 * saved version that is not active (Builder only).
 */
export type PageRequest =
  | { readonly type: 'record'; readonly object: string; readonly id: string }
  | { readonly type: 'home' }
  | { readonly type: 'app'; readonly pageName: string };

export interface ActionView {
  readonly name: string;
  readonly label: string;
  readonly icon: string | null;
  readonly type: 'standard' | 'quickAction' | 'flow' | 'url' | 'component';
  /** `Edit`, `Delete`, `Clone`, a quick action's or a flow's API name, a web address. */
  readonly target: string;
  readonly body: JsonObject | null;
}

export interface RelatedListDef {
  readonly name: string;
  readonly label: string;
  readonly object: string;
  readonly parentField: string;
  readonly columns: readonly string[];
  readonly sort: readonly SortItem[];
  /** The columns of the window that manages its records, for a list that has one. */
  readonly manageColumns?: readonly string[];
  /** Standard buttons the layout switches off: `New`, `AddToCampaign`. */
  readonly excludeButtons?: readonly string[];
  /** Buttons somebody made, after the standard ones. */
  readonly customButtons?: readonly ActionView[];
}

// ---------------------------------------------------------------- records

/** POST /query (QuerySpec) */
export interface QueryView {
  readonly records: readonly RecordView[];
  readonly total: number | null;
  /** With POST /query: today's date on the person's own clock (`2026-12-21`), so that no screen asks the clock of its computer. */
  readonly today?: string;
}

/** How many records, and what a number field adds up to; `numbers` counts the records in which that field is filled. */
export interface Totals { readonly count: number; readonly sum: number; readonly numbers: number }
export interface GroupTotal extends Totals { readonly value: string; readonly label: string }
/** POST /query/groups (QuerySpec without `fields`, with `groupBy` and `sumOf`): the largest groups first, the others together in `rest`. */
export interface GroupsView { readonly groups: readonly GroupTotal[]; readonly rest: Totals }

/**
 * PUT /labels: every change of the Labels window at once. `newLabels` are names; a label the person has already is used
 * again. With `replace` the person's own labels that are not named come off the records. -> `{ ok: true }`
 */
export interface LabelsRequest {
  readonly recordIds: readonly string[];
  readonly labelIds: readonly string[];
  readonly newLabels: readonly string[];
  readonly replace: boolean;
}

/** GET /records/:object/:id?fields=a,b -> RecordView */
/** POST /records/:object */
export interface CreateRequest {
  readonly values: RecordValues;
  /** The person has seen the duplicate warning and saves anyway. */
  readonly allowDuplicate?: boolean;
}

/** PATCH /records/:object/:id. `lastModified` is the time stamp the form was opened with; a newer one answers 409. */
export interface UpdateRequest extends CreateRequest {
  readonly lastModified?: string;
}

/** PATCH /records/:object (inline list edits and mass actions): one result per record; one refusal does not stop the rest. */
export interface BulkUpdateRequest {
  /** With `lastModified`, a record that somebody else saved since is left alone: its error has the code `STALE_RECORD`. */
  readonly updates: readonly { readonly id: string; readonly values: RecordValues; readonly lastModified?: string }[];
}
export interface BulkResult {
  readonly results: readonly { readonly id: string | null; readonly ok: boolean; readonly errors: readonly FieldError[] }[];
}

/** GET /recycle-bin?search=&show=2000: what was deleted in the last 15 days, the newest first. */
export interface RecycleBinView {
  readonly items: readonly { readonly object: string; readonly id: string; readonly name: string; readonly deletedAt: string; readonly deletedBy: string; /** Of a lead. */ readonly company: string | null }[];
  /** There are more than `show`. */
  readonly hasMore: boolean;
}

/** GET /records/:object/:id/goes-along: for the question before a delete. */
export interface GoesAlongView {
  /** Records of other people that go to the recycle bin with this one, which the person sees and could not delete by themselves. */
  readonly ofOthers: number;
  /**
   * The sentence for the window, such as "4 tasks and notes of other people go with it, and so does anything else that other
   * people keep on it." What the person can't see is not counted: the sentence says the same of it whether there is any or
   * not. Null for an admin, for one person alone, and where nothing can hang on such a record.
   */
  readonly said: string | null;
}

/** DELETE /records/:object/:id; POST /records/:object/:id/undelete; POST /records/:object/:id/clone-defaults */
/** GET /records/:object/new-defaults?parent=<id>&action=<quick action> -> RecordValues */
/** POST /records/:object/duplicates (RecordValues) */
export interface DuplicatesView {
  readonly matches: readonly RecordView[];
  /** The columns to show them in. */
  readonly columns: readonly string[];
}

/** GET /records/:object/:id/history?limit= */
export interface FieldHistoryView {
  /** `byId`: the person's User record; null when nobody did it by hand. */
  readonly entries: readonly { readonly at: string; readonly by: string; readonly byId: string | null; /** Made by the person's AI program. */ readonly throughAi?: boolean; readonly field: string; readonly label: string; readonly from: string | null; readonly to: string | null }[];
}

/** GET /leads/convert-settings: what the design "Lead conversion" says, and what a team's sharing means for this conversion. */
export interface ConvertSettings extends LeadConversion {
  /**
   * In a team: the new records that take the lead's notes, files, tasks and e-mails, because no more people read them than
   * read the lead. What can go to none of them stays on the converted lead, unless the request says `showToAll`.
   * Absent where one person works alone.
   */
  readonly takes?: readonly ConvertedObject[];
}

/** POST /leads/:id/convert */
export interface ConvertRequest {
  readonly account: { readonly id: string } | { readonly create: RecordValues };
  readonly contact: { readonly id: string } | { readonly create: RecordValues };
  readonly opportunity: { readonly id: string } | { readonly create: RecordValues } | null;
  readonly ownerId: string;
  readonly convertedStatus: string;
  /** The follow-up task of the Convert window. */
  readonly task?: RecordValues | null;
  /** The lead's notes, files, tasks and e-mails go to the contact and the account or opportunity, whoever reads those. */
  readonly showToAll?: boolean;
}
export interface ConvertResult {
  readonly accountId: string;
  readonly contactId: string;
  readonly opportunityId: string | null;
}

/** GET /lookup/:object/:field?q=&recordId= (type-ahead; recent records when `q` is empty); POST with a LookupRequest */
export interface LookupView {
  readonly results: readonly { readonly id: string; readonly object: string; readonly title: string; readonly subtitle: string | null; readonly icon: string }[];
  /** The objects this lookup points at of which a person may make a new record from the box. Only in the answer to a POST. */
  readonly creatable?: readonly string[];
}
/** POST /lookup/:object/:field -> LookupView; POST /lookup/:object/:field/all -> SearchView, with the columns of the lookup's window */
export interface LookupRequest {
  readonly q?: string;
  /** The record that has the lookup: it is never offered itself, and it gives the values that `values` leaves out. */
  readonly recordId?: string | null;
  /** What stands in the form now, for a lookup filter that compares with this record. Without them, and without a record, such a filter is left out here; the save still holds to it. */
  readonly values?: RecordValues;
  /** Also the records that an optional lookup filter leaves out. A required filter always counts. */
  readonly unfiltered?: boolean;
  /** Only this one of the objects the lookup points at, and from where. */
  readonly target?: string;
  readonly offset?: number;
}

/** GET /search?q=&object=&offset= ; GET /search/suggest?q= -> LookupView */
export interface SearchView {
  readonly groups: readonly { readonly object: string; readonly columns: readonly string[]; readonly records: readonly RecordView[]; readonly total: number }[];
}

/** GET /recent?object= -> RecordView[], the one opened last first; `object`: one or several, with commas. Opening a record page adds it to the list */

// ---------------------------------------------------------------- list views

/** GET /lists/:object */
export interface ListViewsView {
  readonly lists: readonly { readonly name: string; readonly label: string; readonly mine: boolean; readonly pinned: boolean; readonly recent: boolean }[];
  readonly pinned: string | null;
  /** The names of the lists opened last, the newest first. */
  readonly recent: readonly string[];
  readonly settings: ListSettings;
}

/** POST /lists/:object/:name/query. The filters and sort a person sets for the visit come on top of the saved list. */
export interface ListQuery {
  readonly sort?: readonly SortItem[];
  readonly search?: string;
  readonly filters?: readonly FilterItem[];
  readonly offset?: number;
  readonly limit?: number;
}
export interface ListResult extends QueryView {
  readonly list: Design;
  /** The design's filters are locked, so nobody can save others in this list. */
  readonly filtersLocked: boolean;
  readonly columns: readonly { readonly field: string; readonly label: string; readonly type: string; readonly sortable: boolean; readonly searchable: boolean; readonly editable: boolean; readonly width?: number }[];
  readonly buttons: readonly ActionView[];
}

/**
 * POST /lists/:object (new or clone), PUT /lists/:object/:name (filters, columns, name, sharing, chart, kanban
 * settings), DELETE.
 * POST /lists/:object/:name/pin { pinned: boolean } -> { pinned }: the name of the list that is pinned now, or null.
 */
export interface ListViewSave {
  readonly label: string;
  /** The version the change began with; when there is a newer one the answer is 409. */
  readonly version?: number;
  /** The API name of a new list, when the person typed one. */
  readonly name?: string;
  readonly body: JsonObject;
  readonly shared: boolean;
}

// ---------------------------------------------------------------- actions

/** An answer of an action: the toast to show, and the records that changed (the page loads them again). */
export interface ActionResult {
  readonly toast: {
    readonly variant: 'success' | 'info' | 'warning' | 'error';
    readonly title: string;
    readonly message?: string;
    /** The record the title names between quotation marks: its name becomes a link. */
    readonly record?: { readonly object: string; readonly id: string; readonly name: string };
  } | null;
  readonly changed: readonly { readonly object: string; readonly id: string }[];
  readonly open?:{ readonly object: string; readonly id: string } | { readonly url: string } | null;
}

/**
 * POST /actions/:name { recordId, values, lastModified? } -> ActionResult (quick actions; an update answers
 * 409 like PATCH). GET /actions/:name -> ActionView: an active action by its design (`Task.NewTask`) or a standard button.
 */

// ---------------------------------------------------------------- flows on the screen

/**
 * What a page starts an automation from: a button, a quick action, or a page that shows it (`part`: the identifier of the
 * component). The server looks it up among the designs in use; one that doesn't start this automation is no place. `record`: the
 * record that is open there, or the ticked one of a list, whatever record the automation is given.
 */
export interface StartPlace {
  readonly kind: 'button' | 'quickAction' | 'page';
  readonly name: string;
  readonly part?: string | null;
  readonly record?: string | null;
  /** For a button or a quick action that a part of a page shows under words of its own: this page. */
  readonly page?: string | null;
}

/** GET /flows/waiting: automations that stopped before a deletion while nobody watched. POST /flows/waiting { id, confirmed, goOn } answers and gives those that still wait. */
export interface WaitingRun {
  readonly id: string;
  /** Several lines. */
  readonly text: string;
  readonly confirmed: number;
}

/** POST /flows/:name/start { recordId, inputs, place, debug, confirmed }; POST /flows/runs/:runId/:next|previous|finish { values, confirmed } */
export interface FlowScreenView {
  readonly runId: string;
  readonly finished: boolean;
  /** The exported screen element with merge fields filled in and hidden components taken out; null when finished. */
  readonly screen: JsonObject | null;
  readonly values: { readonly [component: string]: Json };
  readonly choices: { readonly [component: string]: readonly { readonly value: string; readonly label: string }[] };
  readonly errors: readonly FieldError[];
  readonly canGoBack: boolean;
  readonly isLast: boolean;
  readonly result: ActionResult | null;
  readonly trace?: readonly JsonObject[];
  /** Nothing has happened: the person is asked first, in several lines. The same request again with `confirmed` says yes. After a screen `runId` is that of the run, which still stands there. */
  readonly question?: { readonly text: string; readonly confirmed: number };
}

// ---------------------------------------------------------------- activity, files, notes, feed

/**
 * GET /activities/:recordId?filter=&before= : `filter` is words with commas: all, last7, next7, last30, months2 (the usual),
 * months6; mine; email, event, call, task; newest (latest upcoming first). `before` is the `more` of the last answer, and
 * a month is `2026-12`.
 */
export interface TimelineView {
  readonly upcoming: readonly TimelineItem[];
  readonly past: readonly { readonly month: string; readonly items: readonly TimelineItem[] }[];
  readonly more: string | null;
}
export interface TimelineItem {
  readonly id: string;
  readonly object: 'Task' | 'Event' | 'EmailMessage';
  readonly kind: 'task' | 'call' | 'event' | 'email';
  readonly subject: string;
  readonly at: string | null;
  readonly overdue: boolean;
  readonly done: boolean;
  readonly summary: string;
  readonly record: RecordView;
}

/** POST /emails: the e-mail is only written down, on the record and under GET /not-sent. This program sends none. */
export interface EmailRequest {
  readonly relatedTo: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly html: string;
  readonly attachments: readonly { readonly fileId: string }[];
  /** Made once per window: a second click never writes a second e-mail down. */
  readonly key?: string;
}

/**
 * GET /email-templates -> { templates: EmailTemplate[] }; POST /email-templates (EmailTemplateValues) and PUT
 * /email-templates/:id (the same plus `version`, 409 when somebody saved since) -> EmailTemplate; DELETE /email-templates/:id
 */
export interface EmailTemplateValues {
  readonly name: string;
  readonly folder: string | null;
  readonly subject: string;
  /** Rich text. Merge fields such as `{{{Recipient.FirstName}}}` stay as they are. */
  readonly html: string;
  /** False: only its maker sees it. */
  readonly shared: boolean;
}
export interface EmailTemplate extends EmailTemplateValues {
  readonly id: string;
  readonly version: number;
  readonly lastModified: string;
}

/** GET /files?recordId= -> CrmFile[]; POST /files (multipart: file, recordId) -> CrmFile; GET /files/:id/content; DELETE /files/:id */
export interface CrmFile {
  readonly id: string;
  readonly documentId: string;
  readonly name: string;
  readonly bytes: number;
  readonly createdAt: string;
  readonly createdBy: string;
}

/**
 * GET /feed/:recordId?before=&sort=latest|activity|top&show=all|posts|polls&q=; POST /feed/:recordId { html, type: text | poll, pollChoices }; POST /feed/posts/:id/comments { html };
 * POST and DELETE /feed/posts/:id/like; POST /feed/posts/:id/vote { choiceId }: each POST and the DELETE of a like answer
 * with the post. DELETE /feed/posts/:id (the person's own).
 */
export interface FeedView {
  readonly posts: readonly FeedPost[];
  /** What to send as `before` for older posts; null at the end. */
  readonly more: string | null;
}
export interface FeedComment {
  readonly id: string;
  readonly by: string;
  readonly at: string;
  readonly html: string;
  readonly mine: boolean;
}
export interface FeedPost extends FeedComment {
  readonly likes: number;
  readonly liked: boolean;
  readonly comments: readonly FeedComment[];
  readonly poll?: { readonly choices: readonly { readonly id: string; readonly text: string; readonly votes: number }[]; readonly myChoice: string | null } | null;
  readonly record?: { readonly object: string; readonly id: string; readonly name: string } | null;
}

/** GET /favorites -> Favorite[]; PUT /favorites { favorites } -> the same list */
export interface Favorite {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly href: string;
  readonly icon: string;
}

// ---------------------------------------------------------------- reports

/**
 * GET /reports, /reports/:name; POST /reports/run { name | body, filters, showDetails }
 * GET /reports/:name/design -> Design; GET /report-types/:name -> as /builder/report-types/:name.
 * POST /builder/dashboards/preview { body, filters? } -> DashboardResult, not kept.
 */
export interface ReportResult {
  readonly name: string;
  readonly format: 'TABULAR' | 'SUMMARY' | 'MATRIX' | 'JOINED';
  /** `html`: the value is HTML made by the server (a link formula, rich text); the label is its plain text. */
  readonly columns: readonly { readonly name: string; readonly label: string; readonly type: string; readonly html?: boolean }[];
  readonly groupsDown: readonly ReportGroup[];
  readonly groupsAcross: readonly ReportGroup[];
  /** Totals by `<down key>!<across key>`; `T` is the grand total. */
  readonly totals: { readonly [key: string]: readonly { readonly label: string; readonly value: number | null }[] };
  readonly rows: readonly { readonly group: string; readonly recordId: string | null; readonly cells: readonly { readonly value: FieldValue; readonly label: string }[] }[];
  readonly rowCount: number;
  readonly moreRows: boolean;
  readonly ranAt: string;
  readonly label?: string;
  /** What each entry of a total is, in the order of the entries. */
  readonly summaries?: readonly ReportColumnInfo[];
  readonly groupings?: { readonly down: readonly ReportColumnInfo[]; readonly across: readonly ReportColumnInfo[] };
  readonly show?: ReportShow;
  readonly chart?: ReportChart | null;
  /** A joined report: one result per block, all with the groups and keys of the whole. */
  readonly blocks?: readonly { readonly id: string; readonly result: ReportResult }[];
  readonly problems?: readonly DesignProblem[];
}
/** GET /reports and GET /dashboards -> DesignListItem[] : what the person may open. */
export interface DesignListItem {
  readonly name: string;
  readonly label: string;
  readonly description: string | null;
  readonly folder: string | null;
  readonly folderLabel: string | null;
  /** Private to the person who asks. */
  readonly mine: boolean;
  readonly updatedAt: string;
  /** The User id, as in `createdBy`. */
  readonly updatedBy: string;
  readonly createdAt?: string;
  readonly createdBy?: string;
  /** When the person who asks last opened it. */
  readonly viewedAt?: string | null;
  /** Reports only: the label of its type, and `Tabular`, `Summary`, `Matrix` or `MultiBlock`. */
  readonly reportType?: string;
  readonly format?: string;
  /** What the person who asks may do with it, by its folder. */
  readonly level?: FolderLevel;
}
/** The body of POST /reports/run: a saved report by name, or one being edited. */
export interface ReportRunRequest {
  readonly name?: string;
  readonly body?: JsonObject;
  /** Changes for this look only, over what is saved. */
  readonly filters?: readonly FilterItem[];
  readonly showDetails?: boolean;
  readonly sort?: SortItem;
}
export interface ReportGroup {
  readonly key: string;
  readonly label: string;
  readonly value: FieldValue;
  readonly groups: readonly ReportGroup[];
}

/** GET /dashboards, /dashboards/:name; POST /dashboards/:name/refresh */
export interface DashboardResult {
  readonly dashboard: Design;
  readonly components: { readonly [componentId: string]: ReportResult | { readonly error: string } };
  readonly asOf: string;
  /** Whose records the numbers are over ("Viewing as"). */
  readonly runningUser?: { readonly id: string; readonly name: string };
  /** For each filter of the dashboard, the number of the option chosen, or null for all. */
  readonly filters?: readonly (number | null)[];
}
/** The body of POST /dashboards/:name/refresh, and the query of GET (`filters=0,,2`). */
export interface DashboardRunRequest {
  readonly filters?: readonly (number | null)[];
  /** For the engine: whose records the numbers are over. The routes have one person and leave it out. */
  readonly viewAs?: string;
}

// ---------------------------------------------------------------- the App Builder (every path /builder/...)

/**
 * GET /builder/designs?kind=&object= ; GET /builder/designs/:kind/:name[?version=] ;
 * POST /builder/designs (new), PUT /builder/designs/:kind/:name (save), POST .../activate { version | null, assignment },
 * .../clone, .../rename, .../restore { version }, DELETE (to the bin; 409 with the uses when something still needs it).
 */
export interface DesignSave {
  readonly kind: DesignKind;
  readonly name: string;
  readonly label: string;
  readonly body: JsonObject;
  /** The version this edit started from; null for a new design. */
  readonly baseVersion: number | null;
  readonly summary: string;
}
export interface DesignProblem {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  /** Where in the body, as a path or an element's name, so the Builder can jump to it. */
  readonly at: string | null;
}
export interface DesignSaved {
  readonly design: Design;
  readonly problems: readonly DesignProblem[];
}

/** GET /builder/designs/:kind/:name/versions -> DesignVersion[] ; GET /builder/uses?kind=&name= -> DesignRef[] */
export type VersionsView = readonly DesignVersion[];
export type UsesView = readonly DesignRef[];

/** GET /builder/history?kind=&by=&from=&to=&before= ; POST /builder/history/:id/restore */
export interface HistoryView {
  readonly entries: readonly {
    readonly id: string;
    readonly at: string;
    readonly by: string;
    readonly ref: DesignRef;
    readonly label: string;
    readonly summary: string;
    readonly changes: readonly { readonly what: string; readonly before: string | null; readonly after: string | null }[];
    readonly canRestore: boolean;
    /** Restoring this line takes the design out of the bin; any other one goes back to an earlier version. */
    readonly wasDeleted: boolean;
    /** Made by the person's AI program: the history says "through AI" behind the name. */
    readonly throughAi?: boolean;
  }[];
  readonly more: string | null;
}

/** POST /builder/formula/check { object, source, resultType, blankAsZero } ; GET /builder/formula/functions */
export interface FormulaCheck {
  readonly ok: boolean;
  readonly message: string;
  readonly position: number | null;
}

/** POST /builder/objects/:object/delete-check ; the deletion itself is DELETE /builder/designs/object/:name */
export interface ObjectDeleteCheck extends ObjectRemoval {
  readonly records: number;
}

/** POST /builder/apps/:app/delete-check ; the deletion is POST /builder/apps/:app/delete { parts: ids, switchOff } */
export interface AppDeleteCheck extends AppRemoval {
  /** How many records each object has, by the object's id. */
  readonly records: Readonly<Record<string, number>>;
}

/** POST /builder/fields/:object/:name/delete-check ; GET /builder/bin ; POST /builder/bin/:id/restore | erase */
/** POST /builder/pages/analyze (PageBody) ; POST /builder/flows/validate ; POST /builder/flows/debug */
/** GET /builder/flows/runs?failed= ; GET /builder/health (jobs, counts, versions running on code) */

// ---------------------------------------------------------------- data: import, export, refresh (every path /data/...)

/**
 * POST /data/imports (multipart: file, and `encoding` and `separator` when the person chose them) -> ImportView;
 * PUT /data/imports/:id/plan; POST .../preview, .../run (ImportRunRequest), .../undo, .../cancel; GET .../results?which=all|succeeded|failed (CSV);
 * GET /data/imports -> ImportView[], newest first; GET /data/imports/:id?object=Lead (suggests columns for that object);
 * GET /data/import-fields/:object -> ImportFieldsView; GET|PUT|DELETE /data/import-maps[/:id] (ImportMap)
 */
export interface ImportPlan {
  readonly object: string;
  readonly mode: 'insert' | 'update' | 'upsert';
  /** The field rows are matched on, such as `Email`. */
  readonly matchField: string | null;
  readonly mapping: readonly { readonly column: string; readonly field: string | null }[];
  readonly savedMap?: string | null;
  /** Off, the automations people made don't run for these rows. Validation rules and the program's locked rules always do. */
  readonly runAutomations: boolean;
  /** The owner of the new records; a column mapped to Owner wins. */
  readonly ownerId: string | null;
  /** Gives the records that are updated to `ownerId` too. */
  readonly ownerForAll?: boolean;
  /** A second field that must match too, such as `Company`. */
  readonly alsoMatch?: string | null;
  /** A blank cell clears the field. Off, a blank cell changes nothing. */
  readonly blankClears?: boolean;
  /** Never replaces a value that is there. */
  readonly fillOnly?: boolean;
  /** Leads: the Lead Source of the new ones whose row gives none. */
  readonly leadSource?: string | null;
  /** Leads and Contacts: every record of the file becomes a member of this campaign. */
  readonly campaignId?: string | null;
  readonly campaignStatus?: string | null;
}
/** `confirmed`: the fields of `ImportView.needsConfirmation` the person agreed to. */
export interface ImportRunRequest {
  readonly confirmed?: readonly string[];
}
export interface ImportMap {
  readonly id: string;
  readonly object: string;
  readonly name: string;
  readonly mapping: ImportPlan['mapping'];
  /** Another person saved it: it can be used, not changed. */
  readonly locked?: boolean;
}
export interface ImportFieldsView {
  readonly fields: readonly { readonly name: string; readonly label: string; readonly type: string; readonly required: boolean; readonly guarded: boolean }[];
  /** What rows can be matched on, the usual choice first. */
  readonly matchFields: readonly { readonly name: string; readonly label: string }[];
  readonly hasCampaigns: boolean;
  readonly hasLeadSource: boolean;
}
export interface ImportView {
  readonly id: string;
  readonly status: 'uploaded' | 'planned' | 'previewing' | 'previewed' | 'backing-up' | 'running' | 'done' | 'failed' | 'undoing' | 'undone';
  readonly fileName: string;
  readonly rowCount: number;
  readonly columns: readonly { readonly name: string; readonly samples: readonly string[]; readonly suggested: string | null }[];
  readonly plan: ImportPlan | null;
  /** `kept`: with "Fill only empty fields", the cells that say something else than the record, which keeps its own value. */
  readonly counts: { readonly create: number; readonly update: number; readonly unchanged: number; readonly skipped: number; readonly failed: number; readonly kept?: number } | null;
  /** 0 to 100, of the step that runs now. */
  readonly progress: number;
  /** The first rows that failed; after an undo, the first ones it left alone. The results file has them all. */
  readonly problems: readonly { readonly row: number; readonly message: string }[];
  readonly canUndo: boolean;
  /** What to know before starting, such as a required field without a column. */
  readonly warnings?: readonly string[];
  /** Mapped fields that hold statuses, stages or notes: the import starts only when the person agrees to each. */
  readonly needsConfirmation?: readonly { readonly name: string; readonly label: string }[];
  /** The first rows as they will be saved. */
  readonly preview?: readonly ImportPreviewRow[];
  readonly undo?: { readonly restored: number; readonly removed: number; readonly leftAlone: number } | null;
  /** Stopped by a person: the rows before that stay as they were imported. */
  readonly cancelled?: boolean;
  /** Why the last step stopped. */
  readonly message?: string | null;
  readonly createdBy?: string;
  readonly createdAt?: string;
  /** The person who started the import, by id; null while nobody has. */
  readonly runBy?: string | null;
  readonly startedAt?: string | null;
  readonly finishedAt?: string | null;
}
export interface ImportPreviewRow {
  readonly row: number;
  readonly action: 'create' | 'update' | 'unchanged' | 'failed';
  readonly recordId: string | null;
  /** `fromName` and `toName`: the names of the records that a lookup field points to. */
  readonly fields: readonly { readonly name: string; readonly label: string; readonly from: FieldValue; readonly to: FieldValue; readonly fromName?: string; readonly toName?: string }[];
}

/** GET|PUT /data/export-schedule: the weekly export of all data. */
export interface ExportSchedule {
  readonly on: boolean;
  /** 0 = Sunday to 6 = Saturday, on the person's own clock. */
  readonly weekday: number;
}

/** POST /data/exports -> { id }; GET /data/exports (ExportView[]) ; GET /data/exports/:id/file ; POST /data/exports/full */
export interface ExportView {
  readonly id: string;
  /** `full`: every object, a CSV each, in one zip. */
  readonly kind: 'data' | 'full';
  /** Expired: 48 hours have passed and the file is gone. */
  readonly status: 'running' | 'done' | 'failed' | 'expired';
  readonly name: string;
  readonly fileName: string;
  readonly rowCount: number | null;
  readonly bytes: number | null;
  /** Why it failed; of a finished one, what to know about the file, such as texts that Excel can't hold whole. */
  readonly message: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}
export interface ExportRequest {
  /** Only these records of the source: the rows ticked in a list. */
  readonly ids?: readonly string[];
  /** Reports: with their groups and totals (Excel only), or the rows alone. */
  readonly reportLayout?: 'formatted' | 'details';
  /** `body`: the report as the person changed it on the screen, as in ReportRunRequest; it is not saved. */
  readonly source: { readonly list: { readonly object: string; readonly name: string; readonly query: ListQuery } } | { readonly report: string; readonly body?: JsonObject } | { readonly object: string; readonly spec: QuerySpec };
  readonly columns: 'visible' | 'all' | readonly string[];
  readonly format: 'csv' | 'xlsx';
  /**
   * Written by the server when the export starts, never taken from a request: the objects the file holds values of, so
   * that the right to export is asked again when the file is fetched.
   */
  readonly holds?: { readonly rows: readonly string[]; readonly reached: readonly string[] };
}


// ---------------------------------------------------------------- this program

/** GET /not-sent?before=&record= : e-mails that were only written down, the newest first; DELETE /not-sent forgets them all -> { ok: true } */
export interface NotSentView {
  readonly items: readonly NotSentMail[];
  /** What to send as `before` for older ones; null at the end. */
  readonly more: string | null;
}
export interface NotSentMail {
  readonly id: string;
  readonly at: string;
  /** The Email window, an automation, or a subscription to a report or a dashboard. */
  readonly origin: 'window' | 'automation' | 'subscription';
  /** The label of the automation, the report or the dashboard. */
  readonly source: string | null;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly html: string | null;
  /** The names of the files that would have gone with it. */
  readonly attachments: readonly string[];
  readonly record: { readonly object: string; readonly id: string; readonly name: string } | null;
}

/** GET /sample-data; DELETE /sample-data takes the made-up lead away for good -> the same answer. */
export interface SampleDataView {
  readonly there: boolean;
}

/** GET /changes?since=<version>: waits up to 25 seconds for a changed design. Without `since` it answers at once with the version now. */
export interface ChangesView {
  readonly version: number;
  readonly designs: readonly { readonly kind: DesignKind; readonly name: string }[];
}

export type AiMode = 'off' | 'build' | 'records';
/** GET /ai; PUT /ai { mode } -> the same answer. */
export interface AiView {
  readonly mode: AiMode;
  readonly lastUsed: { readonly client: string; readonly at: string } | null;
  /** What an AI program starts to connect. Null when this program does not know it. */
  readonly command: { readonly node: string; readonly script: string } | null;
}
/** GET /ai/asks: what the person's AI program wants to do and does only after their yes. POST /ai/asks { id, yes } answers one and gives those that still wait. */
export interface AiAsk {
  readonly id: number;
  /** Several lines. */
  readonly text: string;
}
interface Named {
  readonly name: string;
  readonly label: string;
}
/** GET /ai/names: what is there for the person whose AI program asks, by name. What is closed to them is not in it, and nothing says that it is there. */
export interface AiNamesView {
  /** Whether the person may use the App Builder. */
  readonly builds: boolean;
  readonly apps: readonly (Named & { readonly tabs: readonly Named[] })[];
  readonly objects: readonly (Named & { readonly several: string })[];
  readonly reports: readonly Named[];
  readonly dashboards: readonly Named[];
}
/** GET /ai/names/:object: the lists and the reports about one object. */
export interface AiObjectNamesView {
  readonly lists: readonly (Named & { readonly columns: readonly string[] })[];
  readonly reports: readonly Named[];
}
/** GET and PUT /ai/plan { text } */
export interface AiPlanView {
  readonly text: string;
}

/** PUT /time-zone -> { timeZone }. `chosen: false` is the browser's own zone: it is kept only while the person has not chosen one. */
export interface TimeZoneRequest {
  readonly timeZone: string;
  readonly chosen: boolean;
}
