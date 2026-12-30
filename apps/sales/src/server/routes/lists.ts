import type { Design, JsonObject } from '@sales-suite/platform';
import type { ListQuery, ListViewsView } from '@sales-suite/platform/api';
import { BadInput, notFound, refuseLostNames } from '@sales-suite/app-builder';
import { saveNew } from '../data/new-design.js';
import { readsSetting } from './builder.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { forEverybody } from '../team/need.js';
import { listSettings } from '../lists/settings.js';
import { findList, listSpec, runList, type ListViewBody } from '../lists/list-query.js';
import { listPrefs, pinList, rememberList } from '../lists/prefs.js';

async function objectOf({ views, params }: SalesCall): Promise<string> {
  const object = params.name('object');
  if (!(await views.schemas.has(object))) throw notFound('This object');
  return object;
}

/** The address and the answers leave the object out of a list's name. */
const bare = (design: string): string => design.slice(design.indexOf('.') + 1);

async function listOf(call: SalesCall, object: string): Promise<Design<ListViewBody>> {
  const list = await findList(call, object, call.params.designName('name'));
  if (!list) throw notFound('This list view');
  return list;
}

async function lists(call: SalesCall): Promise<ListViewsView> {
  const object = await objectOf(call);
  const [designs, prefs, settings] = await Promise.all([call.core.platform.designs.listActive(call.ctx, { kind: 'listView', object }), listPrefs(call.ctx, object), listSettings(call, object)]);
  const pinned = designs.some((d) => bare(d.name) === prefs.pinned) ? prefs.pinned : null;
  // "Recently Viewed" is the pinned list of a person who never pinned one.
  const isPinned = (name: string): boolean => (pinned === null ? /^RecentlyViewed/.test(name) : name === pinned);
  return {
    lists: designs.map((d) => ({ name: bare(d.name), label: d.label, mine: d.ownerId === call.user.id, pinned: isPinned(bare(d.name)), recent: prefs.recent.includes(bare(d.name)) })),
    pinned,
    recent: prefs.recent.filter((name) => designs.some((d) => bare(d.name) === name)),
    settings,
  };
}

export function listQuery({ body }: Pick<SalesCall, 'body'>): ListQuery {
  return {
    sort: body.sort('sort'), search: body.text('search', { max: 200, fallback: '' }), filters: body.filters('filters'),
    offset: body.int('offset', { max: 100_000, fallback: 0 }), limit: body.int('limit', { min: 1, max: 2000, fallback: 50 }),
  };
}

interface Wanted {
  readonly label: string;
  readonly body: JsonObject;
  readonly shared: boolean;
}

/** Reads and tries out what is to be saved: a list that can't be opened is never kept. */
async function wanted(call: SalesCall, object: string, before: JsonObject | null): Promise<Wanted> {
  const label = call.body.text('label', { max: 80 }).trim();
  if (!label) throw new BadInput('Enter a list name.');
  const shared = call.body.bool('shared', false);
  const body: JsonObject = { ...call.body.object('body'), label };
  await call.core.platform.records.query(call.ctx, { ...listSpec(object, body as ListViewBody, ['Id'], {}), limit: 1, withTotal: false });
  await refuseLostNames({ platform: call.core.platform, readsSetting }, call.ctx, { kind: 'listView', name: `${object}.`, body }, before);
  return { label, body, shared };
}

async function save(call: SalesCall): Promise<Design> {
  const object = await objectOf(call);
  const { label, body, shared } = await wanted(call, object, null);
  if (shared) forEverybody(call.user, 'a list');
  return saveNew(call.core, call.ctx, { kind: 'listView', prefix: `${object}.`, label, name: call.body.textOrNull('name'), fallback: 'List', body, ownerId: shared ? null : call.user.id, summary: 'Made this list view' });
}

async function change(call: SalesCall): Promise<Design> {
  const object = await objectOf(call);
  const { core, ctx, user } = call;
  const list = await listOf(call, object);
  if (list.ownerId === null) forEverybody(user, 'a list');
  const { label, body, shared } = await wanted(call, object, list.body as JsonObject);
  if (shared) forEverybody(user, 'a list');
  const ref = { kind: 'listView', name: list.name } as const;
  return core.platform.records.transaction(ctx, async (tx) => {
    let saved = await core.platform.designs.save(tx, { ...ref, label, body: { ...(list.body as JsonObject), ...body }, baseVersion: call.body.int('version', { fallback: list.version }), summary: 'Changed this list view' });
    if (shared !== (list.ownerId === null)) saved = await core.platform.designs.share(tx, ref, shared ? null : user.id);
    return saved;
  });
}

export const listRoutes = routesFor('page', [
  { method: 'GET', path: '/lists/:object', need: 'object:see', run: lists },
  { method: 'POST', path: '/lists/:object', need: 'object:see', run: save },
  { method: 'PUT', path: '/lists/:object/:name', need: 'object:see', run: change },
  {
    method: 'DELETE', path: '/lists/:object/:name', need: 'object:see',
    run: async (call) => {
      const list = await listOf(call, await objectOf(call));
      if (list.ownerId === null) forEverybody(call.user, 'a list');
      await call.core.platform.designs.remove(call.ctx, { kind: 'listView', name: list.name });
      return { ok: true };
    },
  },
  {
    method: 'POST', path: '/lists/:object/:name/pin', need: 'object:see',
    run: async (call) => {
      const object = await objectOf(call);
      const name = bare((await listOf(call, object)).name);
      const wanted = call.body.bool('pinned');
      const { pinned: before } = await listPrefs(call.ctx, object);
      const pinned = wanted ? name : before === name ? null : before;
      if (pinned !== before) await pinList(call.ctx, object, pinned);
      return { pinned };
    },
  },
  {
    method: 'POST', path: '/lists/:object/:name/query', need: 'object:see',
    run: async (call) => {
      const object = await objectOf(call);
      const list = await listOf(call, object);
      const visit = listQuery(call);
      if (!visit.offset) await rememberList(call.ctx, object, bare(list.name));
      return runList(call, object, list, visit);
    },
  },
]);
