import { CLOSED_RECORD, type QuerySpec, type RecordValues, type RunContext } from '@sales-suite/platform';
import type { BulkResult, DuplicatesView, FieldHistoryView, GoesAlongView, GroupsView, QueryView, RecordView, RecycleBinView } from '@sales-suite/platform/api';
import { Input, notFound, Refusal } from '@sales-suite/app-builder';
import { today } from '../core/clock.js';
import { mustOpen } from '../files/files.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { groupTotals } from '../lists/groups.js';
import { actionViews } from '../pages/actions.js';
import { cloneDefaults, newDefaults } from '../records/defaults.js';
import { displayText } from '../records/display.js';
import { saveLabels } from '../records/labels.js';
import { duplicateRules, duplicatesOf, warnOfDuplicates } from '../records/duplicates.js';
import { OWN_ROUTES } from '../records/own-routes.js';
import { runQuickAction } from '../records/quick-actions.js';
import { recentRecords } from '../records/recent.js';
import { changedSince, sameAsOpened, STALE } from '../records/stale.js';

async function objectOf({ views, params }: SalesCall): Promise<string> {
  const object = params.name('object');
  if (!(await views.schemas.has(object))) throw notFound('This object');
  return object;
}

async function writable(call: SalesCall): Promise<string> {
  const object = await objectOf(call);
  if (OWN_ROUTES.has(object)) throw new Refusal(403, 'These records are not changed this way.');
  return object;
}

async function matching({ views, body }: SalesCall): Promise<Omit<QuerySpec, 'fields'>> {
  const spec = {
    object: body.name('object'), filters: body.filters('filters'), logic: body.textOrNull('logic', 500), search: body.text('search', { max: 200, fallback: '' }),
    searchColumns: body.fieldList('searchColumns', { max: 200, fallback: [] }), scope: body.oneOf('scope', ['everything', 'mine'] as const, 'everything'),
  };
  if (!(await views.schemas.has(spec.object))) throw notFound('This object');
  return spec;
}

async function query(call: SalesCall): Promise<QueryView> {
  const { views, body, ctx } = call;
  const spec: QuerySpec = {
    ...await matching(call), fields: body.fieldList('fields', { max: 200 }), sort: body.sort('sort'),
    limit: body.int('limit', { min: 1, max: 2000, fallback: 50 }), offset: body.int('offset', { max: 100_000, fallback: 0 }), withTotal: body.bool('withTotal', false),
  };
  return { ...await views.query(spec), today: today(ctx) };
}

const groups = async (call: SalesCall): Promise<GroupsView> =>
  groupTotals(call, await matching(call), call.body.name('groupBy'), call.body.has('sumOf') ? call.body.name('sumOf') : null);

/** Saved, and gone again by the time it is read: an automation may delete a record as soon as it is made. */
const outOfSight = (object: string, id: string): RecordView => ({ object, id, values: {}, display: {}, access: { edit: false, delete: false } });

async function create(call: SalesCall): Promise<RecordView> {
  const object = await writable(call);
  const values = call.body.values('values');
  if (!call.body.bool('allowDuplicate', false)) await warnOfDuplicates(call, object, values);
  const { id } = await call.core.platform.records.create(call.ctx, object, values);
  if (call.user.through === 'AI') call.core.brake.made(call.user.id, id, call.ctx.now);
  return await call.views.find(object, id) ?? outOfSight(object, id);
}

async function update(call: SalesCall): Promise<RecordView> {
  const { core, ctx, body, params, views, user } = call;
  const object = await writable(call);
  // The owner's name, address and time zone.
  if (object === 'User' && ctx.user.through === 'AI') throw new Refusal(403, 'An AI program can\'t change the owner of this program. The person does it under Settings.');
  const id = params.id('id');
  const values = body.values('values');
  const opened = body.has('lastModified') ? body.instant('lastModified') : null;
  if (!body.bool('allowDuplicate', true)) await warnOfDuplicates(call, object, values, id);
  const save = () => core.platform.records.transaction(ctx, async (tx) => {
    await core.platform.records.lock(tx, object, [id]);
    if (opened) await sameAsOpened(tx, core.platform.records, object, id, opened);
    await core.platform.records.update(tx, object, id, values);
  }, { repeatable: true });
  await (user.through === 'AI' ? core.brake.change(user.id, id, ctx.now, save) : save());
  return await views.find(object, id) ?? outOfSight(object, id);
}

async function bulk(call: SalesCall): Promise<BulkResult> {
  const { records } = call.core.platform;
  const object = await writable(call);
  const opened = new Map<string, string>();
  const rows = call.body.list('updates', (item) => {
    const from = new Input(item, '"updates"');
    const id = from.id('id');
    if (from.has('lastModified')) opened.set(id, from.instant('lastModified'));
    return { id, values: from.values('values') };
  }, { max: 1000 });
  const save = async (ctx: RunContext, changes: typeof rows): Promise<BulkResult['results']> =>
    (await records.saveMany(ctx, object, changes)).map((r) => ({ id: r.id, ok: r.ok, errors: r.ok ? [] : r.errors }));
  if (opened.size === 0) return { results: await save(call.ctx, rows) };
  return records.transaction(call.ctx, async (tx) => {
    await records.lock(tx, object, rows.map((r) => r.id));
    const newer = await changedSince(tx, records, object, opened);
    const saved = (await save(tx, rows.filter((r) => !newer.has(r.id)))).values();
    const results = rows.map((r) => (newer.has(r.id) ? { id: r.id, ok: false, errors: [{ field: null, code: 'STALE_RECORD', message: STALE }] } : saved.next().value!));
    return { results };
  }, { repeatable: true });
}

async function history(call: SalesCall): Promise<FieldHistoryView> {
  const { core, ctx, params, query, views, user } = call;
  const object = await objectOf(call);
  const id = params.id('id');
  await views.get(object, id, ['Id']);
  const entries = await core.platform.records.history(ctx, object, id, query.int('limit', { min: 1, max: 1000, fallback: 100 }));
  const names = await namesOf(call, entries.map((e) => e.by));
  // Where something is closed to the person, an id without a name is a record out of their reach.
  const closed = await core.gate.held(ctx) !== null;
  const pointed = new Map<string, string>();
  for (const name of new Set(entries.map((e) => e.field))) {
    const field = await views.schemas.field(object, name);
    if (field?.type !== 'reference') continue;
    const ids = [...new Set(entries.filter((e) => e.field === name).flatMap((e) => [e.oldValue, e.newValue]).filter((v) => v !== null))];
    for (const target of field.referenceTo ?? []) {
      if (!(await views.schemas.has(target))) continue;
      const { nameField } = await views.schemas.describe(target);
      for (const record of await views.byIds(target, ids, [nameField])) pointed.set(record.id, record.display[nameField] ?? record.id);
    }
  }
  const shown = async (name: string, value: string | null): Promise<string | null> => {
    const field = value === null ? null : await views.schemas.field(object, name);
    if (!field || value === null) return value;
    if (field.type === 'reference') return pointed.get(value) ?? (closed ? CLOSED_RECORD : value);
    const typed = ['currency', 'double', 'int', 'percent'].includes(field.type) ? Number(value) : field.type === 'boolean' ? value === 'true' : value;
    return displayText(field, typed, user.timeZone);
  };
  return {
    entries: await Promise.all(entries.map(async (e) => ({
      at: new Date(e.at).toISOString(), by: names.get(e.by) ?? 'Automatic', byId: names.has(e.by) ? e.by : null, ...(e.through === 'AI' && { throughAi: true }), field: e.field, label: e.label, from: await shown(e.field, e.oldValue), to: await shown(e.field, e.newValue),
    }))),
  };
}

/** People's names by their User id. */
export async function namesOf({ core, ctx }: Pick<SalesCall, 'core' | 'ctx'>, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const { records } = await core.platform.records.query(ctx, { object: 'User', fields: ['Name'], filters: [{ field: 'Id', operator: 'in', value: wanted }] });
  return new Map(records.map((r) => [r.id, String(r.values['Name'] ?? '')]));
}

async function recent({ ctx, views, query }: SalesCall): Promise<readonly RecordView[]> {
  const objects = query.textOrNull('object', 2_000)?.split(',') ?? null;
  const items = await recentRecords(ctx, objects, query.int('limit', { min: 1, max: 200, fallback: 50 }));
  const found = new Map<string, RecordView>();
  for (const name of new Set(items.map((i) => i.object))) {
    const those = items.filter((i) => i.object === name);
    if (!(await views.schemas.has(name))) continue;
    const { nameField } = await views.schemas.describe(name);
    for (const record of await views.byIds(name, those.map((i) => i.id), [nameField])) found.set(record.id, record);
  }
  return items.flatMap((i) => found.get(i.id) ?? []);
}

/** Deleting these takes something off a record; nobody looks for them in a bin. */
const NOT_IN_BIN = new Set(['ContentDocumentLink', 'ContentVersion', 'EntitySubscription', 'EventRelation', 'FeedItem', 'FeedComment', 'TopicAssignment', 'UserDefinedLabelAssignment']);

/** What the page shows at first, and adds each time that a person asks for more. */
const BIN_PAGE = 2000;
const MOST_BIN_ITEMS = 20 * BIN_PAGE;

async function recycleBin(call: SalesCall): Promise<RecycleBinView> {
  const { core, ctx, query, views } = call;
  const show = query.int('show', { min: 1, max: MOST_BIN_ITEMS, fallback: BIN_PAGE });
  const { items, hasMore } = await core.platform.records.recycleBin(ctx, { mine: false, limit: show, fields: { Lead: ['Company'] }, search: query.textOrNull('search') ?? undefined });
  const found = items.filter((i) => !NOT_IN_BIN.has(i.object));
  const seen = new Map(await Promise.all([...new Set(found.map((i) => i.object))].map(async (o) => [o, await views.schemas.has(o)] as const)));
  const names = await namesOf(call, found.map((i) => i.deletedBy));
  return {
    items: found.filter((i) => seen.get(i.object)).map((i) => ({ object: i.object, id: i.id, name: i.name ?? '', deletedAt: new Date(i.deletedAt).toISOString(), deletedBy: names.get(i.deletedBy) ?? 'Automatic', company: i.fields['Company'] ?? null })),
    hasMore: hasMore && show < MOST_BIN_ITEMS,
  };
}

export const sentenceList = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** What a person calls a kind of record, where its own label is a word of the program. */
const SAID_AS: Readonly<Record<string, { readonly label: string; readonly labelPlural: string }>> = { ContentDocumentLink: { label: 'File', labelPlural: 'Files' } };

/**
 * For the window that asks before a delete: how many records of other people go to the recycle bin with this one, which
 * the person sees and could not delete by themselves. Nothing of them is named but their kind. What the person can't see
 * is not counted, and the sentence says the same of it whether there is any or not: it is said of every record on which
 * something can hang.
 */
async function goesAlong(call: SalesCall): Promise<GoesAlongView> {
  const { core, ctx, params, views } = call;
  const object = await objectOf(call);
  const id = params.id('id');
  await views.get(object, id, ['Id']);
  if (!(await core.gate.within(ctx, object, [id], 'delete')).has(id)) throw new Refusal(403, "You can't delete this record.");
  if (!(await core.gate.held(ctx)) || !(await core.platform.records.takesAlong(ctx, object))) return { ofOthers: 0, said: null };
  const going = new Map<string, string[]>();
  for (const one of await core.platform.records.goesAlong(ctx, object, id)) going.set(one.object, [...(going.get(one.object) ?? []), one.id]);
  const kinds: { readonly label: string; readonly labelPlural: string; readonly count: number }[] = [];
  for (const [kind, ids] of going) {
    const seen = [...await core.gate.within(ctx, kind, ids, 'see')];
    const count = seen.length - (await core.gate.within(ctx, kind, seen, 'delete')).size;
    if (count === 0) continue;
    const { label, labelPlural } = SAID_AS[kind] ?? await core.platform.records.describe(kind);
    kinds.push({ label, labelPlural, count });
  }
  const ofOthers = kinds.reduce((sum, kind) => sum + kind.count, 0);
  if (ofOthers === 0) return { ofOthers, said: 'What other people keep on it goes with it.' };
  kinds.sort((one, other) => other.count - one.count || one.labelPlural.localeCompare(other.labelPlural));
  const said = ofOthers === 1 ? `1 ${kinds[0]!.label.toLowerCase()} of somebody else goes` : `${ofOthers} ${sentenceList(kinds.map((kind) => kind.labelPlural.toLowerCase()))} of other people go`;
  return { ofOthers, said: `${said} with it, and so does anything else that other people keep on it.` };
}

export const recordRoutes = routesFor('page', [
  { method: 'GET', path: '/recycle-bin', need: 'in', run: recycleBin },
  { method: 'POST', path: '/query', need: 'in', run: query },
  { method: 'POST', path: '/query/groups', need: 'in', run: groups },
  { method: 'GET', path: '/recent', need: 'in', run: recent },
  { method: 'PUT', path: '/labels', need: 'in', run: saveLabels },
  { method: 'POST', path: '/records/:object', need: 'object:create', run: create },
  { method: 'PATCH', path: '/records/:object', need: 'object:edit', run: bulk },
  {
    method: 'GET', path: '/records/:object/new-defaults', need: 'object:create',
    run: async (call): Promise<RecordValues> => newDefaults(call, await objectOf(call), { parentId: call.query.idOrNull('parent'), action: call.query.textOrNull('action') }),
  },
  {
    method: 'POST', path: '/records/:object/duplicates', need: 'object:see',
    run: async (call): Promise<DuplicatesView> => {
      const object = await objectOf(call);
      return { matches: await duplicatesOf(call, object, call.body.allValues()), columns: (await duplicateRules(call, object)).columns };
    },
  },
  { method: 'GET', path: '/records/:object/:id', need: 'object:see', run: async (call) => call.views.get(await objectOf(call), call.params.id('id'), call.query.paths('fields')) },
  { method: 'PATCH', path: '/records/:object/:id', need: 'object:edit', run: update },
  {
    method: 'DELETE', path: '/records/:object/:id', need: 'object:delete',
    run: async (call) => {
      const object = await objectOf(call);
      if (object === 'User') throw new Refusal(403, 'The owner of this program can\'t be deleted.');
      if (OWN_ROUTES.has(object) && object !== 'EmailMessage') throw new Refusal(403, 'These records are not deleted this way.');
      const id = call.params.id('id');
      await call.core.platform.records.remove(call.ctx, object, id);
      return { ok: true };
    },
  },
  { method: 'GET', path: '/records/:object/:id/goes-along', need: 'object:delete', run: goesAlong },
  {
    method: 'POST', path: '/records/:object/:id/undelete', need: 'object:delete',
    run: async (call) => {
      const object = await objectOf(call);
      const { id } = await call.core.platform.records.undelete(call.ctx, object, call.params.id('id'));
      return call.views.get(object, id);
    },
  },
  { method: 'POST', path: '/records/:object/:id/clone-defaults', need: 'object:create', run: async (call) => cloneDefaults(call, await writable(call), call.params.id('id')) },
  { method: 'GET', path: '/records/:object/:id/history', need: 'object:see', run: history },
  {
    method: 'GET', path: '/actions/:name', need: 'in',
    run: async (call) => {
      const [action] = await actionViews(call, [call.params.designName('name')]);
      if (!action) throw notFound('This action');
      return action;
    },
  },
  {
    method: 'POST', path: '/actions/:name', need: 'in',
    run: async (call) => {
      // An action is started from a record: one that is out of reach is not there, and nothing is made for it.
      const recordId = call.body.id('recordId');
      if (await call.core.gate.held(call.ctx)) await mustOpen(call, recordId);
      return runQuickAction(call, call.params.designName('name'), recordId, call.body.values('values'));
    },
  },
]);
