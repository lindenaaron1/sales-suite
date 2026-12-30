import type { QuerySpec } from '@sales-suite/platform';
import type { ExportRequest, ImportMap, ImportPlan, ImportView } from '@sales-suite/platform/api';
import { DataError } from '@sales-suite/platform/import-export';
import { relationshipOf } from '@sales-suite/platform/records';
import { BadInput, Input, notFound, Refusal } from '@sales-suite/app-builder';
import { saveSchedule, showSchedule } from '../data/export-schedule.js';
import { isWaiting, uploadedFile } from '../files/parts.js';
import { FileAnswer, routesFor, type SalesCall } from '../http/route.js';
import { OWN_ROUTES } from '../records/own-routes.js';
import { wholeList } from '../lists/list-query.js';
import { listQuery } from './lists.js';
import { logged } from './team-rights.js';

const ENCODINGS = ['utf-8', 'windows-1252', 'utf-16le', 'utf-16be'] as const;
const SEPARATORS = [',', '\t', ';', '|'] as const;
const WHICH = ['all', 'succeeded', 'failed'] as const;

function idOf(params: Input): string {
  const id = params.text('id', { max: 36 });
  if (!/^[0-9a-f-]{24,36}$/.test(id)) throw new BadInput('This is not the id of an import or an export.');
  return id;
}

const mappingOf = (body: Input): ImportPlan['mapping'] => body.list('mapping', (item) => {
  const from = new Input(item, '"mapping"');
  return { column: from.text('column', { max: 1000 }), field: from.has('field') && from.raw('field') !== null ? from.name('field') : null };
}, { max: 1000 });

function planOf({ body }: SalesCall): ImportPlan {
  return {
    object: body.name('object'), mode: body.oneOf('mode', ['insert', 'update', 'upsert'] as const), matchField: body.textOrNull('matchField', 80), alsoMatch: body.textOrNull('alsoMatch', 80),
    mapping: mappingOf(body), savedMap: body.textOrNull('savedMap', 80), runAutomations: body.bool('runAutomations', true), ownerId: body.idOrNull('ownerId'), ownerForAll: body.bool('ownerForAll', false),
    blankClears: body.bool('blankClears', false), fillOnly: body.bool('fillOnly', false), leadSource: body.textOrNull('leadSource'), campaignId: body.idOrNull('campaignId'),
    campaignStatus: body.textOrNull('campaignStatus'),
  };
}

/**
 * The right on one object, asked where the object is only known from the request or from what was kept. An object that
 * is closed to the person is not there. Records that the program writes itself are not brought in from a file.
 */
async function mustMay(call: SalesCall, object: string | null | undefined, right: 'import' | 'export'): Promise<void> {
  const reaching = await call.core.gate.held(call.ctx);
  if (!reaching || !object) return;
  if (!reaching.may(object, 'see')) throw notFound('This object');
  if (!reaching.may(object, right) || (right === 'import' && OWN_ROUTES.has(object))) throw new Refusal(403, right === 'import' ? "Your role doesn't include importing records of this kind." : "Your role doesn't include exporting records of this kind.");
}

const KEPT = { import: { table: 'crm_imports', gone: 'There is no such import.' }, export: { table: 'crm_exports', gone: 'There is no such export.' } } as const;

/**
 * Where several people work, everybody has their own imports and exports. Those of others are not there for them, in
 * the words of one that never was. An admin has all of them, and so has the one person of a program without a team.
 */
async function mustBeOwn({ ctx, user, params }: SalesCall, what: keyof typeof KEPT): Promise<void> {
  if (user.rights.all) return;
  const { rows: [kept] } = await ctx.db.query<{ created_by: string }>(`SELECT created_by FROM ${KEPT[what].table} WHERE id = $1`, [idOf(params)]);
  if (kept?.created_by !== user.id) throw new DataError('NOT_FOUND', KEPT[what].gone);
}

/** The ids of the person's own imports or exports, newest first; null for somebody who has all of them. */
async function ownOnly({ ctx, user }: SalesCall, what: keyof typeof KEPT, limit: number): Promise<string[] | null> {
  if (user.rights.all) return null;
  const { rows } = await ctx.db.query<{ id: string }>(`SELECT id FROM ${KEPT[what].table} WHERE created_by = $1 ORDER BY created_at DESC, id LIMIT $2::int`, [user.id, limit]);
  return rows.map((r) => r.id);
}

async function listImports(call: SalesCall): Promise<ImportView[]> {
  const { core, ctx } = call;
  const own = await ownOnly(call, 'import', 50);
  if (!own) return core.data.imports.list(ctx);
  const views: ImportView[] = [];
  for (const id of own) views.push(await core.data.imports.get(ctx, id));
  return views;
}

async function listExports(call: SalesCall) {
  const { core, ctx } = call;
  const own = await ownOnly(call, 'export', 100);
  if (!own) return core.data.exports.list(ctx);
  const views = [];
  for (const id of own) views.push(await core.data.exports.get(ctx, id));
  return views;
}

/** The object of an import that is there already. Somebody else's import is not there for the person. */
const importOf = async (call: SalesCall): Promise<ImportView> => {
  await mustBeOwn(call, 'import');
  const view = await call.core.data.imports.get(call.ctx, idOf(call.params));
  await mustMay(call, view.plan?.object, 'import');
  return view;
};

/** The saved mappings of the objects that the person may import. */
async function importMaps(call: SalesCall): Promise<ImportMap[]> {
  const { core, ctx, query } = call;
  if (query.has('object')) await mustMay(call, query.name('object'), 'import');
  const maps = await core.data.imports.maps(ctx, query.has('object') ? query.name('object') : undefined);
  const reaching = await core.gate.held(ctx);
  return reaching ? maps.filter((map) => reaching.may(map.object, 'import')) : maps;
}

async function removeImportMap(call: SalesCall): Promise<{ readonly ok: true }> {
  const { core, ctx, params } = call;
  const reaching = await core.gate.held(ctx);
  if (reaching) {
    const { rows: [kept] } = await ctx.db.query<{ object: string }>('SELECT object FROM crm_import_maps WHERE id = $1', [idOf(params)]);
    if (!kept || !reaching.may(kept.object, 'import')) return { ok: true };
  }
  await core.data.imports.removeMap(ctx, idOf(params));
  return { ok: true };
}

/**
 * Every object that an export holds values of. `rows`: where its rows come from: the object asked for, or those of a
 * report's type, block by block. `reached`: what a column goes to through a lookup. The name of a linked record is
 * not counted: it goes with the row, as every list shows it. A filter shows no value.
 */
async function exportedObjects(call: SalesCall, { source, columns }: ExportRequest): Promise<{ readonly rows: readonly string[]; readonly reached: readonly string[] }> {
  // A report as it is on the screen may count something else than the saved one: what would be written decides.
  if ('report' in source) return call.core.reports.exportedObjects(call.ctx, source.body ? { body: source.body } : { name: source.report });
  const object = 'list' in source ? source.list.object : source.object;
  const ofList = 'list' in source && columns === 'visible' ? (await wholeList(call, object, source.list.name, source.list.query))?.columns.map((column) => column.field) ?? [] : [];
  const paths = [...('spec' in source ? source.spec.fields ?? [] : []), ...(Array.isArray(columns) ? columns : []), ...ofList];
  const reached = new Set<string>();
  for (const path of paths) {
    const steps = path.split('.');
    let at = [object];
    for (const [i, step] of steps.slice(0, -1).entries()) {
      const next: string[] = [];
      for (const from of at) {
        if (!(await call.views.schemas.has(from))) continue;
        const lookup = (await call.views.schemas.describe(from)).fields.find((f) => relationshipOf(f)?.toLowerCase() === step.toLowerCase());
        next.push(...(lookup?.referenceTo ?? []));
      }
      at = next;
      const isLast = i === steps.length - 2;
      for (const target of at) {
        const isName = isLast && (await call.views.schemas.has(target)) && (await call.views.schemas.describe(target)).nameField.toLowerCase() === steps.at(-1)!.toLowerCase();
        if (!isName) reached.add(target);
      }
    }
  }
  reached.delete(object);
  return { rows: [object], reached: [...reached] };
}

/** The right to export for everything the file would hold. For what only a column reaches, the refusal says which records. */
async function mustMayExport(call: SalesCall, { rows, reached }: Awaited<ReturnType<typeof exportedObjects>>): Promise<void> {
  for (const object of rows) await mustMay(call, object, 'export');
  const reaching = await call.core.gate.held(call.ctx);
  if (!reaching) return;
  // A column of an object that is closed to the person is left out of the file anyway.
  const refused = reached.find((object) => reaching.may(object, 'see') && !reaching.may(object, 'export'));
  if (refused) throw new Refusal(403, `This export has columns of ${reaching.facts.objects.get(refused.toLowerCase())?.label ?? refused} records, and your role doesn't include exporting those.`);
}

async function startExport(call: SalesCall) {
  const request = exportRequest(call);
  const objects = await exportedObjects(call, request);
  await mustMayExport(call, objects);
  const started = await call.core.data.exports.start(call.ctx, { ...request, holds: objects });
  const { source } = request;
  await logged(call, 'export', `${'report' in source ? `report ${source.report}` : 'list' in source ? `list ${source.list.name}` : 'records'} of ${[...objects.rows, ...objects.reached].join(', ')}, as ${request.format}`);
  return started;
}

async function upload(call: SalesCall) {
  const { core, ctx, body } = call;
  if (body.has('object')) await mustMay(call, body.name('object'), 'import');
  const file = await uploadedFile(call);
  if (isWaiting(file)) return file;
  return core.data.imports.upload(ctx, {
    fileName: file.name, content: file.bytes, ...(body.has('object') && { object: body.name('object') }),
    ...(body.has('encoding') && { encoding: body.oneOf('encoding', ENCODINGS) }), ...(body.has('separator') && { separator: body.oneOf('separator', SEPARATORS) }),
  });
}

async function results(call: SalesCall) {
  const { core, ctx, params, query } = call;
  await mustBeOwn(call, 'import');
  const { fileName, content } = await core.data.imports.results(ctx, idOf(params), query.oneOf('which', WHICH, 'all'));
  return new FileAnswer(content, 'text/csv; charset=utf-8', fileName);
}

function sourceOf(source: Input): ExportRequest['source'] {
  if (source.has('list')) {
    const list = source.within('list');
    return { list: { object: list.name('object'), name: list.designName('name'), query: listQuery({ body: list.has('query') ? list.within('query') : new Input({}) }) } };
  }
  if (source.has('report')) {
    const report = source.designName('report');
    return { report, ...(source.has('body') && { body: source.object('body') }) };
  }
  const object = source.name('object');
  const from = source.within('spec');
  const spec: QuerySpec = {
    object, fields: from.fieldList('fields', { max: 500, fallback: [] }), filters: from.filters('filters'), logic: from.textOrNull('logic', 500), sort: from.sort('sort'),
    search: from.text('search', { max: 200, fallback: '' }), scope: from.oneOf('scope', ['everything', 'mine'] as const, 'everything'),
  };
  return { object, spec };
}

function exportRequest({ body }: SalesCall): ExportRequest {
  const columns = body.raw('columns');
  return {
    source: sourceOf(body.within('source')), format: body.oneOf('format', ['csv', 'xlsx'] as const),
    columns: Array.isArray(columns) ? body.texts('columns', { max: 500 }) : body.oneOf('columns', ['visible', 'all'] as const, 'visible'),
    ...(body.has('ids') && { ids: body.ids('ids', 10_000) }), ...(body.has('reportLayout') && { reportLayout: body.oneOf('reportLayout', ['formatted', 'details'] as const) }),
  };
}

async function exportFile(call: SalesCall): Promise<FileAnswer> {
  const { core, ctx, params } = call;
  await mustBeOwn(call, 'export');
  // The right may have been taken away since the file was made.
  if (await core.gate.held(ctx)) {
    const { rows: [kept] } = await ctx.db.query<{ request: ExportRequest | null }>('SELECT request FROM crm_exports WHERE id = $1', [idOf(params)]);
    if (kept?.request) await mustMayExport(call, kept.request.holds ?? await exportedObjects(call, kept.request));
  }
  const { content, contentType, fileName } = await core.data.exports.file(ctx, idOf(params));
  return new FileAnswer(content, contentType, fileName);
}

const imports = routesFor('data', [
  { method: 'GET', path: '/data/imports', need: 'import', run: listImports },
  { method: 'POST', path: '/data/imports', need: 'import', upload: true, run: upload },
  {
    method: 'GET', path: '/data/imports/:id', need: 'import',
    run: async (call) => {
      await mustBeOwn(call, 'import');
      if (call.query.has('object')) await mustMay(call, call.query.name('object'), 'import');
      return call.core.data.imports.get(call.ctx, idOf(call.params), call.query.has('object') ? { object: call.query.name('object') } : {});
    },
  },
  {
    method: 'PUT', path: '/data/imports/:id/plan', need: 'import',
    run: async (call) => {
      await mustBeOwn(call, 'import');
      const plan = planOf(call);
      await mustMay(call, plan.object, 'import');
      return call.core.data.imports.plan(call.ctx, idOf(call.params), plan);
    },
  },
  {
    method: 'POST', path: '/data/imports/:id/preview', need: 'import',
    run: async (call) => {
      await importOf(call);
      return call.core.data.imports.preview(call.ctx, idOf(call.params));
    },
  },
  {
    method: 'POST', path: '/data/imports/:id/run', need: 'import',
    run: async (call) => {
      const { core, ctx, params, body } = call;
      const { plan, fileName, rowCount } = await importOf(call);
      const started = await core.data.imports.run(ctx, idOf(params), { confirmed: body.texts('confirmed', { max: 200, fallback: [] }) });
      await logged(call, 'import', `${plan?.object ?? ''}: ${rowCount} rows from ${fileName}`);
      return started;
    },
  },
  {
    method: 'POST', path: '/data/imports/:id/undo', need: 'import',
    run: async (call) => {
      await importOf(call);
      return call.core.data.imports.undo(call.ctx, idOf(call.params));
    },
  },
  {
    method: 'POST', path: '/data/imports/:id/cancel', need: 'import',
    run: async (call) => {
      await mustBeOwn(call, 'import');
      return call.core.data.imports.cancel(call.ctx, idOf(call.params));
    },
  },
  { method: 'GET', path: '/data/imports/:id/results', need: 'import', run: results },
  { method: 'GET', path: '/data/import-fields/:object', need: 'object:import', run: async (call) => call.core.data.imports.fields(call.ctx, call.params.name('object')) },
  { method: 'GET', path: '/data/import-maps', need: 'import', run: importMaps },
  {
    method: 'PUT', path: '/data/import-maps', need: 'import',
    run: async (call): Promise<ImportMap> => {
      await mustMay(call, call.body.name('object'), 'import');
      return call.core.data.imports.saveMap(call.ctx, { object: call.body.name('object'), name: call.body.text('name', { max: 80 }), mapping: mappingOf(call.body) });
    },
  },
  { method: 'DELETE', path: '/data/import-maps/:id', need: 'import', run: removeImportMap },
]);

const exports_ = routesFor('data', [
  { method: 'GET', path: '/data/exports', need: 'export', run: listExports },
  { method: 'POST', path: '/data/exports', need: 'export', run: startExport },
  {
    method: 'GET', path: '/data/exports/:id', need: 'export',
    run: async (call) => {
      await mustBeOwn(call, 'export');
      return call.core.data.exports.get(call.ctx, idOf(call.params));
    },
  },
  { method: 'GET', path: '/data/exports/:id/file', need: 'export', run: exportFile },
  { method: 'POST', path: '/data/exports/full', need: 'admin', run: async ({ core, ctx }) => core.data.exports.startFull(ctx) },
]);

const schedule = routesFor('data', [
  { method: 'GET', path: '/data/export-schedule', need: 'admin', run: showSchedule },
  { method: 'PUT', path: '/data/export-schedule', need: 'admin', run: saveSchedule },
]);

/** Import and export. */
export const dataRoutes = [...imports, ...exports_, ...schedule];
