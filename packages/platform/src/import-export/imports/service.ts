import type { ImportFieldsView, ImportMap, ImportPlan, ImportRunRequest, ImportView } from '../../api.js';
import type { RunContext, UserContext } from '../../contracts.js';
import { DataError, safeReason } from '../errors.js';
import type { Content } from '../files/store.js';
import { isOwner, KEEP_IMPORTS_DAYS, KEEP_PREVIEW_HOURS, NOBODY, type FinishedEvent, type ImportExportOptions } from '../options.js';
import { inspectTable, type ReadHints } from '../read/table.js';
import { fieldsView, suggestFields, viewColumns } from './fields.js';
import { listMaps, removeMap, saveMap } from './maps.js';
import { checkPlan, guardedFields, planWarnings } from './plan.js';
import { resultsCsv, type WhichResults } from './results.js';
import {
  abandonedImports, BUSY, claimImport, clearRows, getImport, insertImport, isAnyImportBusy, isNewest, listImports, moveImport, newId, NO_UNDO, problemRows, type ImportRecord, type ImportStatus,
} from './store.js';
import { ImportWork } from './work.js';

export interface UploadRequest extends ReadHints {
  readonly fileName: string;
  readonly content: Content;
  /** Suggests columns for this object right away. */
  readonly object?: string;
}

/** It stopped before the first record was changed. What is stored of its rows is still what the preview said. */
const hasNotBegun = (record: ImportRecord): boolean => record.status === 'failed' && !record.backed_up;

/** Every step on an import of somebody else, and its results, are refused (`NOT_ALLOWED`) unless `maySeeOthers`. */
export interface Imports {
  /** Keeps the file and reads it once: its columns, examples and number of rows. */
  upload(ctx: RunContext, request: UploadRequest): Promise<ImportView>;
  /** Of somebody else's import without the examples, the preview and the problems: those hold what the file holds. */
  get(ctx: RunContext, id: string, options?: { readonly object?: string }): Promise<ImportView>;
  /** Newest first. */
  list(ctx: RunContext, limit?: number): Promise<ImportView[]>;
  fields(ctx: RunContext, object: string): Promise<ImportFieldsView>;
  /** Checks the choices; a `SaveError` says what is wrong with them. A new plan needs a new preview. */
  plan(ctx: RunContext, id: string, plan: ImportPlan): Promise<ImportView>;
  /** These start the work and answer at once; ask `get` for the progress. */
  preview(ctx: RunContext, id: string): Promise<ImportView>;
  run(ctx: RunContext, id: string, request?: ImportRunRequest): Promise<ImportView>;
  undo(ctx: RunContext, id: string): Promise<ImportView>;
  /** Stops after the batch that is being saved. */
  cancel(ctx: RunContext, id: string): Promise<ImportView>;
  results(ctx: RunContext, id: string, which?: WhichResults): Promise<{ readonly fileName: string; readonly content: AsyncIterable<Uint8Array> }>;
  maps(ctx: RunContext, object?: string): Promise<ImportMap[]>;
  saveMap(ctx: RunContext, map: Omit<ImportMap, 'id'>): Promise<ImportMap>;
  removeMap(ctx: RunContext, id: string): Promise<void>;
  /** Goes on with work whose server went away: at every start, and once a minute. Gives the number taken up. */
  resume(ctx: RunContext): Promise<number>;
  /** Whether any import works with records at this moment, on whichever server. */
  isAnyBusy(ctx: RunContext): Promise<boolean>;
  /** Resolves when this server has no work left on the import (tests, and a server that shuts down). */
  finished(id?: string): Promise<void>;
  /** The job: takes uploads and results away after 30 days. Backups stay. */
  purge(ctx: RunContext): Promise<number>;
}

const PROBLEMS = 100;

export function createImports(options: ImportExportOptions): Imports {
  const { platform, files } = options;
  const { records } = platform;
  const work = new ImportWork(options);
  const running = new Map<string, Promise<void>>();

  const maySeeAll = (ctx: RunContext): boolean => (options.maySeeOthers ?? isOwner)(ctx.user);
  const mayUse = (ctx: RunContext, record: ImportRecord): boolean => record.created_by === ctx.user.id || maySeeAll(ctx);

  /** An import the person may work with; of anyone else's they see only that it happened. */
  const own = async (ctx: RunContext, id: string): Promise<ImportRecord> => {
    const record = await getImport(ctx.db, id);
    if (!mayUse(ctx, record)) throw new DataError('NOT_ALLOWED', 'Only the person who uploaded this file and the owner can use this import.');
    return record;
  };

  const view = async (ctx: RunContext, record: ImportRecord, object = record.object): Promise<ImportView> => {
    const whole = await wholeView(ctx, record, object);
    return mayUse(ctx, record) ? whole : { ...whole, columns: whole.columns.map((c) => ({ ...c, samples: [] })), preview: [], problems: [], canUndo: false };
  };

  const wholeView = async (ctx: RunContext, record: ImportRecord, object: string | null): Promise<ImportView> => {
    const describe = await isThere(object) ? await records.describe(object!) : null;
    const suggested = describe ? suggestFields(ctx, describe, record.columns) : new Map<string, string>();
    const afterUndo = record.undo_counts !== null;
    const started = record.backed_up;
    const counts = hasNotBegun(record) ? null : record.counts;
    let warnings: string[] = [];
    let needsConfirmation: ImportView['needsConfirmation'] = [];
    if (record.plan && !started && describe && object === record.object) {
      try {
        const checked = checkPlan(ctx, describe, record.columns, record.plan);
        warnings = planWarnings(checked);
        needsConfirmation = guardedFields(checked).map((f) => ({ name: f.name, label: f.label }));
      } catch {
        warnings = ['A field of this import was changed or deleted. Check the columns again.'];
      }
    }
    const total = record.status === 'undoing' ? (counts?.create ?? 0) + (counts?.update ?? 0) : record.row_count;
    const isBusy = BUSY.includes(record.status);
    return {
      id: record.id, status: record.status, fileName: record.file_name, rowCount: record.row_count,
      columns: viewColumns(record.columns, suggested), plan: record.plan, counts,
      progress: isBusy ? Math.min(99, Math.floor((record.done / Math.max(total, 1)) * 100)) : ['previewed', 'done', 'undone'].includes(record.status) ? 100 : 0,
      problems: counts || afterUndo ? await problemRows(ctx.db, record.id, afterUndo, PROBLEMS) : [],
      canUndo: await canUndo(ctx, record), warnings, needsConfirmation, preview: record.preview ?? [], undo: record.undo_counts,
      cancelled: record.cancelled, message: record.message, createdBy: record.created_by, createdAt: record.created_at, runBy: record.started_by, startedAt: record.started_at, finishedAt: record.finished_at,
    };
  };

  const canUndo = async (ctx: RunContext, record: ImportRecord): Promise<boolean> =>
    (record.status === 'done' || record.status === 'failed') && record.backed_up && record.file_key !== null && await isThere(record.object) && isNewest(ctx.db, record);

  /** An import stays in the list after its object was deleted. */
  const isThere = async (object: string | null): Promise<boolean> => object !== null && (await records.objects()).some((o) => o.name === object);

  /** Works on an import in the background, unless another server already does. `refusal`: why it must end instead, after "because". */
  const start = async (id: string, user: UserContext, refusal: string | null = null): Promise<boolean> => {
    const { db } = platform.context(user, 'job');
    const lease = newId();
    const record = await claimImport(db, id, lease, work.seconds);
    if (!record) return false;
    const what: FinishedEvent['what'] = record.status === 'previewing' ? 'preview' : record.status === 'undoing' ? 'undo' : 'import';
    const forget = (): void => { if (running.get(id) === promise) running.delete(id); };
    const onStuck = (): void => {
      options.log?.(`Import ${id} has not moved while ${record.status}, so it is given up to the next try.`);
      forget();
    };
    const promise: Promise<void> = (async () => {
      const job = { id, lease, user };
      if (!(await (refusal === null ? work.run(job, record, onStuck) : work.refuse(job, record, refusal))) || !options.onFinished || user === NOBODY) return;
      const { status, undo_counts } = await getImport(db, id);
      if (BUSY.includes(status)) return;
      const ok = what === 'preview' ? status === 'previewed' : what === 'undo' ? status === 'undone' && undo_counts !== null : status === 'done';
      await options.onFinished({ what, id, userId: user.id, ok });
    })().catch((error: unknown) => options.log?.(`After import ${id}: ${safeReason(error)}`)).finally(forget);
    running.set(id, promise);
    return true;
  };

  const begin = async (ctx: RunContext, id: string, from: readonly ImportStatus[], changes: Parameters<typeof moveImport>[3], refusal: string, onlyUnchanged = false): Promise<ImportView> => {
    const moved = await moveImport(ctx.db, id, from, { cancel_requested: false, message: null, run_by: ctx.user.id, ...changes }, onlyUnchanged);
    if (!moved) throw new DataError('WRONG_STEP', refusal);
    // A step that ended a moment ago may still be giving its lease back.
    await running.get(id);
    await start(id, ctx.user);
    return view(ctx, moved);
  };

  const mustBeFree = async (): Promise<void> => {
    const why = await options.whyNotNow?.();
    if (why) throw new DataError('WRONG_STEP', why);
  };

  return {
    async upload(ctx, request) {
      const id = newId();
      const key = `imports/${id}/upload`;
      await files.write(key, request.content);
      let info;
      try {
        info = await inspectTable(() => files.read(key), request);
      } catch (error) {
        await files.remove(key);
        throw error;
      }
      await insertImport(ctx.db, {
        id, status: 'uploaded', file_name: request.fileName.replace(/^.*[\\/]/, '').slice(0, 255), file_key: key, source: info.source, columns: info.columns, row_count: info.rowCount,
        created_by: ctx.user.id, created_at: ctx.now.toISOString(),
      });
      return view(ctx, await getImport(ctx.db, id), request.object ?? null);
    },
    get: async (ctx, id, { object } = {}) => {
      const record = await getImport(ctx.db, id);
      return view(ctx, record, object ?? record.object);
    },
    list: async (ctx, limit = 50) => {
      const views: ImportView[] = [];
      for (const record of await listImports(ctx.db, limit)) views.push(await view(ctx, record));
      return views;
    },
    fields: async (ctx, object) => {
      const describe = await records.describe(object);
      const hasCampaigns = (object === 'Lead' || object === 'Contact') && (await records.objects()).some((o) => o.name === 'CampaignMember');
      return fieldsView(ctx, describe, hasCampaigns);
    },

    async plan(ctx, id, plan) {
      const record = await own(ctx, id);
      const checked = checkPlan(ctx, await records.describe(plan.object), record.columns, plan);
      const moved = await moveImport(ctx.db, id, ['uploaded', 'planned', 'previewed'], { status: 'planned', plan: checked.plan, object: checked.plan.object, counts: null, preview: null, done: 0, message: null });
      if (!moved) throw new DataError('WRONG_STEP', 'This import has already started, so its choices can no longer be changed.');
      return view(ctx, moved);
    },

    async preview(ctx, id) {
      const record = await own(ctx, id);
      // Also after a failed backup: by then the preview may be too old to start from.
      const again = hasNotBegun(record);
      return begin(ctx, id, again ? ['failed'] : ['planned', 'previewed'], { status: 'previewing', done: 0, counts: null, preview: null, finished_at: null },
        again ? 'This import has started meanwhile.' : 'Choose what to import first.', again);
    },

    async run(ctx, id, request = {}) {
      const record = await own(ctx, id);
      if (!['previewed', 'failed'].includes(record.status) || !record.plan) throw new DataError('WRONG_STEP', 'Look at the preview first: nothing is imported before that.');
      await mustBeFree();
      if (record.status === 'failed' && record.backed_up) return begin(ctx, id, ['failed'], { status: 'running', finished_at: null }, 'This import is already running.');
      if (ctx.now.getTime() - Date.parse(record.previewed_at ?? '') > KEEP_PREVIEW_HOURS * 3_600_000) throw new DataError('WRONG_STEP', 'This preview is more than a day old, and the records may have changed since. Look at the preview again.');
      const checked = checkPlan(ctx, await records.describe(record.plan.object), record.columns, record.plan);
      const open = guardedFields(checked).filter((f) => !request.confirmed?.includes(f.name));
      if (open.length > 0) throw new DataError('NEEDS_CONFIRMATION', `This import changes ${open.map((f) => f.label).join(', ')}. Confirm that this is meant.`);
      const { rows } = await ctx.db.query<{ n: number }>("SELECT nextval('crm_import_runs') AS n");
      return begin(ctx, id, ['previewed', 'failed'], { status: 'backing-up', done: 0, last_row: 0, started_by: ctx.user.id, started_at: ctx.now.toISOString(), finished_at: null, run_number: rows[0]!.n }, 'This import is already running.', true);
    },

    async undo(ctx, id) {
      const record = await own(ctx, id);
      await mustBeFree();
      if (!(await canUndo(ctx, record))) {
        throw new DataError('WRONG_STEP', record.status === 'undone' ? 'This import was already undone.' : 'Only the most recent import of an object can be undone, within 30 days and only when it changed something.');
      }
      return begin(ctx, id, ['done', 'failed'], { status: 'undoing', done: record.undo_counts ? record.done : 0, undo_counts: record.undo_counts ?? NO_UNDO }, 'This import is already being undone.');
    },

    async cancel(ctx, id) {
      await own(ctx, id);
      const moved = await moveImport(ctx.db, id, ['previewing', 'backing-up', 'running'], { cancel_requested: true });
      return view(ctx, moved ?? await getImport(ctx.db, id));
    },

    async results(ctx, id, which = 'all') {
      const record = await own(ctx, id);
      if (record.file_key === null) throw new DataError('NOT_FOUND', 'The results of this import are no longer kept: they are deleted after 30 days.');
      if (!record.counts || BUSY.includes(record.status) || hasNotBegun(record)) throw new DataError('WRONG_STEP', 'There are no results yet.');
      const name = record.file_name.replace(/\.[^.]*$/, '');
      return { fileName: `${name} - ${which === 'all' ? 'results' : which}.csv`, content: resultsCsv(ctx.db, record, work.open(record), which) };
    },

    maps: (ctx, object) => listMaps(ctx, maySeeAll(ctx), object), saveMap: (ctx, map) => saveMap(ctx, maySeeAll(ctx), map), removeMap: (ctx, id) => removeMap(ctx, maySeeAll(ctx), id),

    isAnyBusy: ({ db }) => isAnyImportBusy(db),
    async resume(ctx) {
      let count = 0;
      for (const id of await abandonedImports(ctx.db)) {
        if (running.has(id)) continue;
        try {
          const { run_by, created_by, status } = await getImport(ctx.db, id);
          const user = await options.userFor(run_by ?? created_by);
          const refusal = !user ? 'the person who started it has no User record any more' : options.stillMay?.(user, 'import') === false ? 'the person who started it may no longer import'
            // It has saved nothing, and a file that brought the server down would do so again at every start.
            : status === 'previewing' ? 'the program was closed or stopped answering before the preview was ready' : null;
          if (await start(id, user ?? NOBODY, refusal)) count += 1;
        } catch (error) {
          options.log?.(`Import ${id} could not be taken up again: ${safeReason(error)}`);
        }
      }
      return count;
    },
    finished: async (id) => { await (id === undefined ? Promise.all(running.values()) : running.get(id)); },

    async purge(ctx) {
      const limit = new Date(ctx.now.getTime() - KEEP_IMPORTS_DAYS * 86_400_000).toISOString();
      const { rows } = await ctx.db.query<{ id: string; file_key: string }>(
        // At once when the object was erased; one that is still in the bin counts as there.
        `SELECT id, file_key FROM crm_imports i WHERE file_key IS NOT NULL AND NOT (status = ANY($2::text[]))
         AND (COALESCE(finished_at, created_at) < $1 OR (object <> '' AND NOT EXISTS (SELECT 1 FROM crm_designs d WHERE d.kind = 'object' AND lower(d.name) = lower(i.object))))`, [limit, BUSY]);
      for (const { id, file_key } of rows) {
        await files.remove(file_key);
        await clearRows(ctx.db, id);
        await ctx.db.query('UPDATE crm_imports SET file_key = NULL, preview = NULL, columns = (SELECT COALESCE(jsonb_agg(c || \'{"samples": []}\'), \'[]\') FROM jsonb_array_elements(columns) c) WHERE id = $1', [id]);
      }
      return rows.length;
    },
  };
}
