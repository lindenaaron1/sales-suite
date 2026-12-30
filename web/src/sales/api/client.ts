import type {
  ActionResult, ActionView, AiAsk, AddressListsView, BulkResult, BulkUpdateRequest, ConvertRequest, ConvertResult, ConvertSettings, CreateRequest, CrmFile, DashboardResult, DescribeView,
  DuplicatesView, EmailRequest, EmailTemplate, EmailTemplateValues, Favorite, FeedComment, FeedPost, FeedView, FieldHistoryView, FlowScreenView, GoesAlongView, GroupsView, LayoutView, ListQuery, ListResult, ListViewSave, ListViewsView,
  LookupRequest, LookupView, Notice, PageRequest, QueryView, RecordView, RecycleBinView, ReportResult, ResolvedPage, SearchView, SessionView, StartPlace, TimelineView, UpdateRequest, WaitingRun,
} from '../../../../packages/platform/src/api.js';
import type { Design, FieldError, Json, JsonObject, QuerySpec, RecordValues } from '../../../../packages/platform/src/contracts.js';

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface CrmRequest {
  readonly method: Method;
  /** After `/api/crm`. */
  readonly path: string;
  readonly body?: unknown;
  readonly form?: FormData;
  /** The answer is a file. */
  readonly file?: boolean;
  /** A POST that only reads: the same one again gets a fresh answer (lib/write-guard.ts). */
  readonly repeatable?: true;
  /** The form it comes from: the same save again is one record from one form, and two from two (lib/write-guard.ts). */
  readonly formId?: string;
}
export interface CrmAnswer { readonly data: unknown; readonly generation: number | null }
/** Sends one request; throws a `CrmError` for every answer that is not a success. */
export type Transport = (request: CrmRequest) => Promise<CrmAnswer>;

export class CrmError extends Error {
  constructor(readonly status: number, message: string, readonly errors: readonly FieldError[] = [], readonly current: Json = null) {
    super(message);
    this.name = 'CrmError';
  }
}


/** Somebody else saved the record since it was read. */
export const isConflict = (error: unknown): error is CrmError => error instanceof CrmError && error.status === 409;

export const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Something went wrong. Try again.');

type Query = Readonly<Record<string, string | number | boolean | null | undefined>>;
export function withQuery(path: string, query: Query): string {
  const parts = Object.entries(query).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `${path}?${parts.join('&')}` : path;
}
const seg = encodeURIComponent;

export type { CrmFile, Favorite, FeedComment, FeedPost, FeedView };


/** A larger file is sent in parts, so that none is lost whole when the connection breaks. */
const PART_BYTES = 9 * 1024 * 1024;
export const MOST_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Sends a file, in parts when it is too large for one request, and gives the server's answer to the whole of it. */
export async function uploadInParts<T>(send: Transport, path: string, file: File, fields: Readonly<Record<string, string>> = {}): Promise<T> {
  if (file.size > MOST_UPLOAD_BYTES) throw new CrmError(0, `${file.name} is too large. The limit is 50 MB.`);
  const parts = Math.max(1, Math.ceil(file.size / PART_BYTES));
  const uploadId = crypto.randomUUID();
  let answer: unknown = null;
  for (let part = 1; part <= parts; part += 1) {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...fields, ...(parts > 1 && { uploadId, part: String(part), parts: String(parts) }) })) form.set(name, value);
    form.set('file', parts === 1 ? file : file.slice((part - 1) * PART_BYTES, part * PART_BYTES, file.type), file.name);
    answer = (await send({ method: 'POST', path, form })).data;
  }
  return answer as T;
}

/** A file, or the address that gives it: open that as a plain link. */
export type FileContent = Blob | { readonly url: string };
export const fileFrom = async (send: Transport, path: string): Promise<FileContent> => (await send({ method: 'GET', path, file: true })).data as FileContent;

export const fromForm = (send: Transport, id: string): Transport => (request) => send({ ...request, formId: id });

function callsOf(send: Transport, onGeneration: (generation: number) => void = () => undefined, app: () => string | null = () => null) {
  const call = async <T>(method: Method, path: string, body?: unknown, repeatable?: true): Promise<T> => {
    const { data, generation } = await send({ method, path, ...(body !== undefined && { body }), ...(repeatable && { repeatable }) });
    if (generation !== null) onGeneration(generation);
    return data as T;
  };
  const get = <T>(path: string, query: Query = {}): Promise<T> => call<T>('GET', withQuery(path, query));
  const post = <T>(path: string, body: unknown = {}): Promise<T> => call<T>('POST', path, body);
  /** A question whose words are too long for an address. */
  const ask = <T>(path: string, body: unknown = {}): Promise<T> => call<T>('POST', path, body, true);

  return {
    /** For routes other parts own, such as `/data/imports`. */
    send,
    session: (name = app() ?? 'Sales') => get<SessionView>('/session', { app: name }),
    describe: (object: string) => get<DescribeView>(`/objects/${seg(object)}/describe`),
    addressLists: () => get<AddressListsView>('/address-lists'),
    /** The page layout a New or Edit window draws. */
    layout: (object: string) => get<LayoutView>(`/objects/${seg(object)}/layout`),
    page: (request: PageRequest, preview?: { readonly page: string; readonly version?: number } | null) => {
      const path = request.type === 'home' ? '/pages/home' : request.type === 'app' ? `/pages/app/${seg(request.pageName)}` : `/pages/record/${seg(request.object)}/${seg(request.id)}`;
      return get<ResolvedPage>(path, { app: app(), preview: preview?.page, version: preview?.version });
    },

    query: (spec: QuerySpec) => ask<QueryView>('/query', spec),
    groups: (spec: Omit<QuerySpec, 'fields'> & { readonly groupBy: string; readonly sumOf?: string }) => ask<GroupsView>('/query/groups', spec),
    record: (object: string, id: string, fields?: readonly string[]) => get<RecordView>(`/records/${seg(object)}/${seg(id)}`, { fields: fields?.join(',') }),
    create: (object: string, request: CreateRequest) => post<RecordView>(`/records/${seg(object)}`, request),
    update: (object: string, id: string, request: UpdateRequest) => call<RecordView>('PATCH', `/records/${seg(object)}/${seg(id)}`, request),
    updateMany: (object: string, request: BulkUpdateRequest) => call<BulkResult>('PATCH', `/records/${seg(object)}`, request),
    goesAlong: (object: string, id: string) => get<GoesAlongView>(`/records/${seg(object)}/${seg(id)}/goes-along`),
    remove: (object: string, id: string) => call<void>('DELETE', `/records/${seg(object)}/${seg(id)}`),
    recycleBin: (search: string, show: number) => get<RecycleBinView>('/recycle-bin', { show, ...(search && { search }) }),
    undelete: (object: string, id: string) => post<RecordView>(`/records/${seg(object)}/${seg(id)}/undelete`),
    cloneDefaults: (object: string, id: string) => ask<RecordValues>(`/records/${seg(object)}/${seg(id)}/clone-defaults`),
    newDefaults: (object: string, query: { readonly parent?: string | null; readonly action?: string | null } = {}) => get<RecordValues>(`/records/${seg(object)}/new-defaults`, query),
    duplicates: (object: string, values: RecordValues) => ask<DuplicatesView>(`/records/${seg(object)}/duplicates`, values),
    history: (object: string, id: string, limit = 50) => get<FieldHistoryView>(`/records/${seg(object)}/${seg(id)}/history`, { limit }),
    convertSettings: () => get<ConvertSettings>('/leads/convert-settings'),
    convert: (id: string, request: ConvertRequest) => post<ConvertResult>(`/leads/${seg(id)}/convert`, request),

    lookup: (object: string, field: string, request: LookupRequest) => ask<LookupView>(`/lookup/${seg(object)}/${seg(field)}`, request),
    /** The window behind "Show more results". */
    lookupAll: (object: string, field: string, request: LookupRequest) => ask<SearchView>(`/lookup/${seg(object)}/${seg(field)}/all`, request),
    search: (q: string, object?: string | null, offset = 0) => get<SearchView>('/search', { q, object, offset: offset || null }),
    suggest: (q: string) => get<LookupView>('/search/suggest', { q }),
    /** `object`: one, or several with commas; the record opened last comes first. */
    recent: (object?: string | null) => get<readonly RecordView[]>('/recent', { object }),

    lists: (object: string) => get<ListViewsView>(`/lists/${seg(object)}`),
    listQuery: (object: string, name: string, query: ListQuery) => ask<ListResult>(`/lists/${seg(object)}/${seg(name)}/query`, query),
    listCreate: (object: string, save: ListViewSave) => post<Design>(`/lists/${seg(object)}`, save),
    listSave: (object: string, name: string, save: ListViewSave) => call<Design>('PUT', `/lists/${seg(object)}/${seg(name)}`, save),
    listDelete: (object: string, name: string) => call<void>('DELETE', `/lists/${seg(object)}/${seg(name)}`),
    listPin: (object: string, name: string, pinned: boolean) => post<{ readonly pinned: string | null }>(`/lists/${seg(object)}/${seg(name)}/pin`, { pinned }),

    emailTemplates: () => get<{ readonly templates: readonly EmailTemplate[] }>('/email-templates'),
    createEmailTemplate: (values: EmailTemplateValues) => post<EmailTemplate>('/email-templates', values),
    updateEmailTemplate: (id: string, values: EmailTemplateValues & { readonly version: number }) => call<EmailTemplate>('PUT', `/email-templates/${seg(id)}`, values),
    deleteEmailTemplate: (id: string) => call<void>('DELETE', `/email-templates/${seg(id)}`),

    /** An action by its design (`Task.NewTask`), or a standard button. */
    actionView: (name: string) => get<ActionView>(`/actions/${seg(name)}`),
    action: (name: string, request: { readonly recordId: string | null; readonly values: RecordValues; readonly lastModified?: string }) => call<ActionResult>('POST', `/actions/${seg(name)}`, request),
    flowStart: (name: string, request: { readonly recordId: string | null; readonly inputs?: JsonObject; readonly place?: StartPlace; readonly confirmed?: number }) => post<FlowScreenView>(`/flows/${seg(name)}/start`, request),
    flowStep: (runId: string, step: 'next' | 'previous' | 'finish' | 'refresh', values: JsonObject, confirmed?: number) => post<FlowScreenView>(`/flows/runs/${seg(runId)}/${step}`, { values, ...(confirmed !== undefined && { confirmed }) }),
    aiAsks: () => get<readonly AiAsk[]>('/ai/asks'),
    answerAi: (id: number, yes: boolean) => post<readonly AiAsk[]>('/ai/asks', { id, yes }),
    flowsWaiting: () => get<readonly WaitingRun[]>('/flows/waiting'),
    answerWaiting: ({ id, confirmed }: WaitingRun, goOn: boolean) => post<readonly WaitingRun[]>('/flows/waiting', { id, confirmed, goOn }),

    activities: (recordId: string, query: { readonly filter?: string; readonly before?: string | null } = {}) => get<TimelineView>(`/activities/${seg(recordId)}`, query),
    sendEmail: (request: EmailRequest) => post<ActionResult>('/emails', request),
    files: (recordId: string) => get<readonly CrmFile[]>('/files', { recordId }),
    upload: (recordId: string | null, file: File) => uploadInParts<CrmFile>(send, '/files', file, recordId ? { recordId } : {}),
    fileContent: (id: string) => fileFrom(send, `/files/${seg(id)}/content`),
    fileRemove: (id: string) => call<void>('DELETE', `/files/${seg(id)}`),

    feed: (recordId: string, before?: string | null) => get<FeedView>(`/feed/${seg(recordId)}`, { before }),
    post: (recordId: string, entry: { readonly html: string; readonly type: 'text' | 'poll'; readonly pollChoices?: readonly string[] }) => post<FeedPost>(`/feed/${seg(recordId)}`, entry),
    comment: (postId: string, html: string) => post<FeedPost>(`/feed/posts/${seg(postId)}/comments`, { html }),
    like: (postId: string, liked: boolean) => call<FeedPost>(liked ? 'POST' : 'DELETE', `/feed/posts/${seg(postId)}/like`, liked ? {} : undefined),
    vote: (postId: string, choiceId: string) => post<FeedPost>(`/feed/posts/${seg(postId)}/vote`, { choiceId }),
    deletePost: (postId: string) => call<void>('DELETE', `/feed/posts/${seg(postId)}`),

    keepSetting: (key: string, value: Json) => call<void>('PUT', '/settings', { key, value }),
    notices: () => get<readonly Notice[]>('/notices'),
    readNotices: (upTo: string) => post<readonly Notice[]>('/notices/read', { upTo }),
    favorites: () => get<readonly Favorite[]>('/favorites'),
    saveFavorites: (favorites: readonly Favorite[]) => call<readonly Favorite[]>('PUT', '/favorites', { favorites }),

    report: (name: string, filters: readonly JsonObject[] = []) => ask<ReportResult>('/reports/run', { name, filters, showDetails: false }),
    dashboard: (name: string) => get<DashboardResult>(`/dashboards/${seg(name)}`),
    dashboardRefresh: (name: string) => post<DashboardResult>(`/dashboards/${seg(name)}/refresh`),
  };
}
type Calls = ReturnType<typeof callsOf>;
/** Answers some calls in another way; `calls` are the ones that it stands in for. */
export type CallChange = (calls: Calls) => Partial<Calls>;
export interface Crm extends Calls {
  /** The same calls, each marked as coming from this one form. */
  readonly forForm: (id: string) => Crm;
  /** The same client with some calls answered in another way. Every client made from it for a form answers them that way too, which a copy with `{ ...crm }` would not. */
  readonly changed: (change: CallChange) => Crm;
}
/** The server's answers, one function each. */
export function createCrm(send: Transport, onGeneration?: (generation: number) => void, app?: () => string | null): Crm {
  const clientOf = (via: Transport, changes: readonly CallChange[]): Crm => ({
    ...changes.reduce<Calls>((calls, change) => ({ ...calls, ...change(calls) }), callsOf(via, onGeneration, app)),
    forForm: (id) => clientOf(fromForm(via, id), changes),
    changed: (change) => clientOf(via, [...changes, change]),
  });
  return clientOf(send, []);
}
