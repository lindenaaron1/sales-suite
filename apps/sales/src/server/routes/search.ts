import type { FilterItem, QuerySpec, RecordValues } from '@sales-suite/platform';
import type { LookupView, SearchView } from '@sales-suite/platform/api';
import { sourcePath } from '@sales-suite/platform/field-rules';
import { layoutInUse, layoutSections } from '@sales-suite/platform/page-engine';
import { BadInput, notFound, type Input } from '@sales-suite/app-builder';
import { routesFor, type SalesCall } from '../http/route.js';
import { foundColumns } from '../pages/related.js';
import { withoutConverted } from '../records/converted.js';
import { OWN_ROUTES } from '../records/own-routes.js';
import { recentRecords } from '../records/recent.js';

type Result = LookupView['results'][number];

const FEW = 8;
/** Records that a person never looks for by themselves: they belong to a file or a post. */
const NOT_FOUND_ALONE = new Set(['ContentVersion', 'ContentDocumentLink', 'FeedItem', 'FeedComment']);

async function shown(call: SalesCall, object: string, ids: readonly string[]): Promise<readonly Result[]> {
  if (ids.length === 0) return [];
  const { nameField, icon } = await call.views.schemas.describe(object);
  const second = (await foundColumns(call, object, 'lookupDialog')).find((f) => f !== nameField && f !== 'Name');
  const records = await call.views.byIds(object, ids, [nameField, ...(second ? [second] : []), ...(object === 'Lead' ? ['IsConverted'] : [])]);
  return records.filter((r) => r.values['IsConverted'] !== true).map((r) => ({ id: r.id, object, title: String(r.values[nameField] ?? ''), subtitle: (second && r.display[second]) || null, icon }));
}

/** Active people only: a lead can't be given to someone who left. */
const onlyActive = (object: string): readonly FilterItem[] => (object === 'User' ? [{ field: 'IsActive', operator: 'equals', value: true }] : []);

interface Asked {
  readonly targets: readonly string[];
  readonly q: string;
  readonly self: string | null;
  readonly lookupFilter: NonNullable<QuerySpec['lookupFilter']> | null;
}

/** What a lookup box asks, with the lookup filter filled in from the form and, for what the form doesn't show, from the record. */
async function asked(call: SalesCall, from: Input): Promise<Asked> {
  const { core, ctx, params, views } = call;
  const object = params.name('object');
  if (!(await views.schemas.has(object))) throw notFound('This object');
  const field = await views.schemas.mustField(object, params.path('field'));
  const only = from.has('target') ? from.name('target') : null;
  const targets = [];
  for (const target of field.referenceTo ?? []) if ((!only || only === target) && await views.schemas.has(target)) targets.push(target);
  if (targets.length === 0) throw new BadInput(`${field.label} is not a lookup.`);

  const self = from.idOrNull('recordId');
  const given = from.has('values') ? from.values('values') : null;
  const filter = field.lookupFilter;
  let lookupFilter: Asked['lookupFilter'] = null;
  const comparesWithRecord = filter?.items.some((i) => sourcePath(i.valueField) !== null) === true;
  if (filter && !(filter.optional && from.bool('unfiltered', false)) && (given || self || !comparesWithRecord)) {
    const { records } = core.platform;
    const mayOpen = self !== null && comparesWithRecord && await records.get(ctx, object, self, ['Id']) !== null;
    // The save compares with every field, so the box does too, also with one this person may not see. Its value stays here.
    const stored = mayOpen ? await records.get({ ...ctx, source: 'automation' }, object, self) : null;
    lookupFilter = await records.lookupFilter(ctx, object, field.name, { ...stored?.values, ...given, ...(stored && { Id: stored.id }) });
  }
  return { targets, q: from.text('q', { max: 200, fallback: '' }).trim(), self, lookupFilter };
}

const fitting = (target: string, { q, lookupFilter }: Asked): Pick<QuerySpec, 'object' | 'filters' | 'search' | 'searchLayoutOnly' | 'lookupFilter'> =>
  ({ object: target, filters: [...onlyActive(target), ...withoutConverted(target)], search: q, searchLayoutOnly: true, ...(lookupFilter && { lookupFilter }) });

async function recentFitting({ ctx, views }: SalesCall, target: string, { lookupFilter }: Asked): Promise<readonly string[]> {
  if (!lookupFilter) return (await recentRecords(ctx, target, FEW)).map((r) => r.id);
  const ids = (await recentRecords(ctx, target, 200)).map((r) => r.id);
  if (ids.length === 0) return [];
  const { records } = await views.query({ object: target, fields: ['Id'], filters: [{ field: 'Id', operator: 'in', value: ids }], lookupFilter, limit: ids.length });
  const fits = new Set(records.map((r) => r.id));
  return ids.filter((id) => fits.has(id));
}

async function lookup(call: SalesCall, from: Input): Promise<LookupView> {
  const { views } = call;
  const what = await asked(call, from);
  const { q, self } = what;
  const results: Result[] = [];
  for (const target of what.targets) {
    let ids: readonly string[];
    if (q === '' && target !== 'User') ids = await recentFitting(call, target, what);
    else {
      const { nameField } = await views.schemas.describe(target);
      const { records } = await views.query({ ...fitting(target, what), fields: [nameField], sort: [{ field: nameField, direction: 'asc' }], limit: 50 });
      const starts = (r: { values: RecordValues }): boolean => String(r.values[nameField] ?? '').toLowerCase().startsWith(q.toLowerCase());
      ids = [...records.filter(starts), ...records.filter((r) => !starts(r))].map((r) => r.id);
    }
    results.push(...await shown(call, target, ids.filter((id) => id !== self).slice(0, FEW)));
  }
  return { results };
}

/** The program has one person; the others are made by a route or a window of their own. */
const NOT_FROM_A_LOOKUP = new Set(['User', 'ActionableList', ...OWN_ROUTES]);

/** "+ New <Object>" is there for an object that has a page layout with something on it that this person may fill in. */
async function mayMake({ core, ctx, views }: SalesCall, object: string): Promise<boolean> {
  if (NOT_FROM_A_LOOKUP.has(object)) return false;
  const reaching = await core.gate.held(ctx);
  if (reaching && !reaching.may(object, 'create')) return false;
  const [layout, { fields }] = await Promise.all([layoutInUse(core.platform.designs, ctx, object), views.schemas.forPerson(object)]);
  const may = new Set(fields.filter((f) => f.createable || f.type === 'name').map((f) => f.name));
  return layoutSections(layout?.body).some((s) => s.columns.flat().some(({ field, behavior }) => field !== null && behavior !== 'readonly' && may.has(field)));
}

async function lookupBox(call: SalesCall): Promise<LookupView> {
  const { results } = await lookup(call, call.body);
  const field = await call.views.schemas.mustField(call.params.name('object'), call.params.path('field'));
  const creatable = [];
  for (const target of field.referenceTo ?? []) if (await call.views.schemas.has(target) && await mayMake(call, target)) creatable.push(target);
  return { results, creatable };
}

const ROWS = 50;
/** "Show more results": the lookup's window, with the columns chosen under Search Layouts. */
async function lookupAll(call: SalesCall): Promise<SearchView> {
  const what = await asked(call, call.body);
  const offset = call.body.int('offset', { max: 100_000, fallback: 0 });
  const groups = [];
  for (const target of what.targets) {
    const { nameField } = await call.views.schemas.describe(target);
    const columns = [...new Set([nameField, ...await foundColumns(call, target, 'lookupDialog')])];
    const spec = fitting(target, what);
    const { records, total } = await call.views.query({
      ...spec, filters: [...spec.filters ?? [], ...(what.self ? [{ field: 'Id', operator: 'notEqual', value: what.self } as const] : [])],
      fields: columns, sort: [{ field: nameField, direction: 'asc' }], limit: ROWS, offset, withTotal: true,
    });
    if (records.length > 0 || what.targets.length === 1) groups.push({ object: target, columns, records, total: total ?? records.length });
  }
  return { groups };
}

const searchText = ({ query }: SalesCall): string => {
  const q = query.text('q', { max: 200 }).trim();
  if (q.replace(/[^\p{L}\p{N}]/gu, '').length < 2) throw new BadInput('Type at least two letters or digits.');
  return q;
};

async function search(call: SalesCall): Promise<SearchView> {
  const { query, views } = call;
  const q = searchText(call);
  const one = query.has('object') ? query.name('object') : null;
  if (one && !(await views.schemas.has(one))) throw notFound('This object');
  const offset = one ? query.int('offset', { max: 100_000, fallback: 0 }) : 0;
  const objects = one ? [one] : (await views.schemas.objects()).filter((o) => o.searchable && !NOT_FOUND_ALONE.has(o.name)).map((o) => o.name);
  const groups = [];
  for (const object of objects) {
    const { nameField } = await views.schemas.describe(object);
    const columns = [...new Set([nameField, ...await foundColumns(call, object, 'searchResults')])];
    const { records, total } = await views.query({ object, fields: columns, filters: withoutConverted(object), search: q, searchLayoutOnly: true, sort: [{ field: nameField, direction: 'asc' }], limit: one ? 50 : 5, offset, withTotal: true });
    if (records.length > 0 || one) groups.push({ object, columns, records, total: total ?? records.length });
  }
  return { groups };
}

async function suggest(call: SalesCall): Promise<LookupView> {
  const q = call.query.text('q', { max: 200, fallback: '' }).trim();
  if (q.length < 2) return { results: [] };
  const objects = (await call.views.schemas.objects()).filter((o) => o.searchable && !NOT_FOUND_ALONE.has(o.name)).map((o) => o.name);
  const found = await call.core.platform.records.search(call.ctx, q, { objects, limit: 4 });
  const results = await Promise.all(found.map(({ object, records }) => shown(call, object, records.map((r) => r.id))));
  return { results: results.flat().slice(0, 12) };
}

export const searchRoutes = routesFor('page', [
  { method: 'GET', path: '/lookup/:object/:field', need: 'object:see', run: (call) => lookup(call, call.query) },
  { method: 'POST', path: '/lookup/:object/:field', need: 'object:see', run: lookupBox },
  { method: 'POST', path: '/lookup/:object/:field/all', need: 'object:see', run: lookupAll },
  { method: 'GET', path: '/search', need: 'in', run: search },
  { method: 'GET', path: '/search/suggest', need: 'in', run: suggest },
]);
