import type { Design, FieldDef, FilterItem, FilterOperator, JsonObject, QuerySpec, SortItem } from '@sales-suite/platform';
import type { ListQuery, ListResult } from '@sales-suite/platform/api';
import { listButtonsAtFirst } from '@sales-suite/platform/page-engine';
import { relationshipOf } from '@sales-suite/platform/records';
import type { SalesCall } from '../http/route.js';
import { actionViews } from '../pages/actions.js';
import { withoutConverted } from '../records/converted.js';
import { recentRecords } from '../records/recent.js';
import { typeOf } from '../records/display.js';

/** The saved design of a list view. */
export interface ListViewBody {
  readonly filterScope?: 'Everything' | 'Mine' | 'RecentlyViewed';
  readonly columns?: readonly string[];
  readonly filters?: readonly { readonly field: string; readonly operation: FilterOperator; readonly value?: FilterItem['value'] }[];
  readonly booleanFilter?: string | null;
  readonly sortField?: string | null;
  readonly sortOrder?: 'Asc' | 'Desc' | null;
  /** Column widths by field, as the person dragged them. */
  readonly widths?: Readonly<Record<string, number>>;
}

/** An export goes on after its request, so there is no address or body to read. */
type Reader = Pick<SalesCall, 'core' | 'ctx' | 'views' | 'user'>;

const NOT_SORTABLE = new Set(['longtextarea', 'richtext', 'multipicklist', 'encryptedstring', 'address', 'location']);

/** The saved list with what the person set for this visit on top of it. */
export function listSpec(object: string, body: ListViewBody, fields: readonly string[], visit: ListQuery): QuerySpec {
  const saved = (body.filters ?? []).map((f): FilterItem => ({ field: f.field, operator: f.operation, value: f.value ?? null }));
  const extra = [...visit.filters ?? [], ...withoutConverted(object)];
  const logic = body.booleanFilter ? [`(${body.booleanFilter})`, ...extra.map((_, i) => String(saved.length + i + 1))].join(' AND ') : null;
  const sort: readonly SortItem[] = visit.sort?.length ? visit.sort : body.sortField ? [{ field: body.sortField, direction: body.sortOrder === 'Desc' ? 'desc' : 'asc' }] : [];
  return {
    object, fields, filters: [...saved, ...extra], logic, sort, search: visit.search ?? '', searchColumns: body.columns ?? [], scope: body.filterScope === 'Mine' ? 'mine' : 'everything',
    offset: visit.offset ?? 0, limit: visit.limit ?? 50, withTotal: true,
  };
}

/** A list saved without an order goes by the name; the recently viewed ones go by when each record was opened. */
const inOrder = (body: ListViewBody, nameField: string): ListViewBody =>
  (body.sortField || body.filterScope === 'RecentlyViewed' ? body : { ...body, sortField: nameField, sortOrder: 'Asc' });

/** Lists are designs named `Lead.My_open_leads`; the object may be left out. Null for one that is somebody else's own. */
export async function findList({ core, ctx }: Pick<SalesCall, 'core' | 'ctx'>, object: string, name: string): Promise<Design<ListViewBody> | null> {
  const list = await core.platform.designs.getActive<ListViewBody>(ctx, { kind: 'listView', name: name.startsWith(`${object}.`) ? name : `${object}.${name}` });
  return list && (list.ownerId === null || list.ownerId === ctx.user.id) ? list : null;
}

interface WholeList {
  readonly name: string;
  readonly spec: QuerySpec;
  readonly columns: ListResult['columns'];
  /** The ids in the order of the screen, when no field gives that order. */
  readonly order?: readonly string[];
}

/** The whole list as the person sees it now, for an export. */
export async function wholeList(call: Reader, object: string, name: string, visit: ListQuery): Promise<WholeList | null> {
  const list = await findList(call, object, name);
  if (!list) return null;
  const { limit: _limit, offset: _offset, withTotal: _total, ...spec } = listSpec(object, inOrder(list.body, (await call.views.schemas.describe(object)).nameField), ['Id'], visit);
  const whole = { name: list.label, columns: await columnsOf(call, object, list.body) };
  if (list.body.filterScope !== 'RecentlyViewed') return { ...whole, spec };
  const recent = (await recentRecords(call.ctx, object, 200)).map((r) => r.id);
  return visit.sort?.length ? { ...whole, spec: onlyThese(spec, recent) } : { ...whole, spec: { ...onlyThese(spec, recent), sort: [] }, order: recent };
}

const onlyThese = (spec: QuerySpec, ids: readonly string[]): QuerySpec =>
  ({ ...spec, filters: [...spec.filters!, { field: 'Id', operator: 'in', value: ids }], logic: spec.logic && `${spec.logic} AND ${spec.filters!.length + 1}` });

export async function runList(call: SalesCall, object: string, list: Design<ListViewBody>, visit: ListQuery): Promise<ListResult> {
  const { nameField, fields } = await call.views.schemas.describe(object);
  const body = inOrder(list.body, nameField);
  const columns = await columnsOf(call, object, body);
  // The id behind a column such as Owner.Alias: its cell is a link to that record.
  const steps = new Set(columns.flatMap((c) => (c.field.includes('.') ? c.field.split('.')[0]!.toLowerCase() : [])));
  const lookups = fields.filter((f) => steps.has(relationshipOf(f)?.toLowerCase() ?? '')).map((f) => f.name);
  const spec = listSpec(object, body, [...new Set([nameField, ...columns.map((c) => c.field), ...lookups, 'LastModifiedDate'])], visit);
  const { records, total } = body.filterScope === 'RecentlyViewed' ? await recentlyViewed(call, spec, !visit.sort?.length) : await call.views.query(spec);
  const filtersLocked = list.locked || (await call.core.platform.designs.lockedParts(call.ctx, { kind: 'listView', name: list.name })).some((part) => part.path.startsWith('filters'));
  return { list: { ...list, body } as Design<unknown> as Design<JsonObject>, filtersLocked, columns, buttons: await listButtons(call, object), records, total };
}

/** The records the person opened, the newest first unless a column is sorted. */
async function recentlyViewed({ ctx, views }: SalesCall, spec: QuerySpec, byTime: boolean) {
  const ids = (await recentRecords(ctx, spec.object, 200)).map((r) => r.id);
  if (ids.length === 0) return { records: [], total: 0 };
  const own = onlyThese(spec, ids);
  if (!byTime) return views.query(own);
  const { records } = await views.query({ ...own, sort: [], offset: 0, limit: 200, withTotal: false });
  const place = new Map(ids.map((id, i) => [id, i]));
  const ordered = [...records].sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  return { records: ordered.slice(spec.offset!, spec.offset! + spec.limit!), total: ordered.length };
}

export async function columnsOf(call: Reader, object: string, { columns = [], widths = {} }: ListViewBody): Promise<ListResult['columns']> {
  const searched = await call.core.platform.records.searchedColumns(call.ctx, object, columns);
  const found = await Promise.all(columns.map(async (path) => {
    const field = await call.views.schemas.field(object, path);
    if (!field) return [];
    const type = typeOf(field);
    const width = widths[path];
    return [{
      field: path, label: await columnLabel(call, object, path, field), type, sortable: !NOT_SORTABLE.has(type), searchable: searched.has(path), editable: field.updateable && !path.includes('.') && field.type !== 'formula' && field.type !== 'rollup',
      ...(width !== undefined && { width }),
    }];
  }));
  return found.flat();
}

/** The headings of these columns of events are other words than the fields; a label changed in the Builder is used as it is. */
const EVENT_HEADS: Readonly<Record<string, readonly [label: string, head: string]>> = {
  StartDateTime: ['Start', 'Start Date & Time'], EndDateTime: ['End', 'End Date & Time'], IsAllDayEvent: ['All-Day Event', 'All-day'],
};

/**
 * The owner's columns are headed "Owner First Name", and `Owner.Alias` "Opportunity Owner Alias" but "Owner Alias"
 * for leads and "Assigned Alias" for tasks and events. A name through another lookup has the lookup's own label.
 */
async function columnLabel({ views }: Reader, object: string, path: string, field: FieldDef): Promise<string> {
  const [step, ...rest] = path.split('.');
  const [label, head] = (object === 'Event' && EVENT_HEADS[path]) || [];
  if (head && field.label === label) return head;
  if (rest.length === 0) return field.type === 'reference' ? field.label.replace(/ ID$/, '') : field.label;
  if (step === 'Owner' && (object === 'Lead' || rest.join('.') !== 'Alias')) return `Owner ${field.label}`;
  const lookup = (await views.schemas.describe(object)).fields.find((f) => relationshipOf(f)?.toLowerCase() === step!.toLowerCase());
  const through = lookup?.label.replace(/ ID$/, '') ?? step;
  return rest.join('.') === 'Name' ? through! : `${through === 'Assigned To' ? 'Assigned' : through} ${field.label}`;
}

async function listButtons(call: SalesCall, object: string) {
  const design = await call.core.platform.designs.getActive<{ standardButtons?: readonly string[]; customButtons?: readonly string[] }>(call.ctx, { kind: 'listViewButtons', name: `${object}.List View` });
  const names = design ? [...design.body.customButtons ?? [], ...design.body.standardButtons ?? []] : listButtonsAtFirst(await call.views.schemas.describe(object));
  return actionViews(call, names, null, 'list');
}
