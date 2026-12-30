import type { ExportRequest, ExportView } from '../../api.js';
import type { RunContext, UserContext } from '../../contracts.js';
import { inTransaction } from '../../db/index.js';
import { dayIn } from '../../records/index.js';
import { DataError, safeReason } from '../errors.js';
import { utf8 } from '../files/streams.js';
import { newId } from '../imports/store.js';
import { holdLease, STUCK_SECONDS } from '../lease.js';
import { isOwner, KEEP_EXPORTS_HOURS, NOBODY, type ImportExportOptions } from '../options.js';
import type { ExportTable } from '../write/cells.js';
import { csvTexts } from '../write/csv.js';
import { MAX_CELL, xlsxBytes } from '../write/xlsx.js';
import { zipped } from '../write/zip.js';
import { fullExport } from './full.js';
import { exportTable } from './tables.js';

interface ExportRecord {
  readonly id: string;
  readonly kind: 'data' | 'full';
  readonly status: ExportView['status'];
  readonly name: string;
  readonly format: 'csv' | 'xlsx' | 'zip';
  readonly request: ExportRequest | null;
  readonly file_key: string | null;
  readonly row_count: number | null;
  readonly bytes: number | null;
  readonly message: string | null;
  readonly created_by: string;
  readonly created_at: string;
  readonly expires_at: string | null;
}

export interface Exports {
  /** Starts an export and answers at once. */
  start(ctx: RunContext, request: ExportRequest): Promise<ExportView>;
  /** Every object in one zip, for those who `mayTakeAll` and for a job. The weekly job then waits for `settled(ctx, id)`. */
  startFull(ctx: RunContext): Promise<ExportView>;
  get(ctx: RunContext, id: string): Promise<ExportView>;
  /** Newest first: who exported what and when, also after the file is gone. */
  list(ctx: RunContext, limit?: number): Promise<ExportView[]>;
  /**
   * For the person who made it and those who `maySeeOthers`; a full export for those who `mayTakeAll`. `key`: where the
   * file is in the file store, for a server that sends a link to it.
   */
  file(ctx: RunContext, id: string): Promise<{ readonly key: string; readonly fileName: string; readonly contentType: string; readonly bytes: number; readonly content: AsyncIterable<Uint8Array> }>;
  resume(ctx: RunContext): Promise<number>;
  finished(id?: string): Promise<void>;
  /** Waits until the export is over, whichever server ends it. Not inside a transaction. */
  settled(ctx: RunContext, id: string): Promise<ExportView>;
  /** The job, once an hour: takes files away after 48 hours. */
  purge(ctx: RunContext): Promise<number>;
}

const CONTENT_TYPES = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip' } as const;

/** How often `settled` looks at an export that another server works on. */
const SETTLED_MS = 1000;

/** The file of a table, made while it is read. `onCut` is told of each text that is too long for a cell of Excel. */
export function tableFile(table: ExportTable, format: 'csv' | 'xlsx', timeZone: string, onCut?: () => void): AsyncIterable<Uint8Array> {
  return format === 'csv' ? utf8(csvTexts(table, { timeZone })) : xlsxBytes(table, { timeZone, onCut });
}

function cutNote(count: number): string | null {
  if (count === 0) return null;
  const texts = count === 1 ? '1 text was' : `${count.toLocaleString('en-US')} texts were`;
  return `${texts} longer than an Excel cell can hold (${MAX_CELL.toLocaleString('en-US')} characters) and had the end cut off. Export as CSV to get them whole.`;
}

async function* counted<T>(rows: AsyncIterable<T>, onRow: () => void): AsyncGenerator<T> {
  for await (const row of rows) {
    onRow();
    yield row;
  }
}

/** Rows between two looks at whether the person of an export may still export. */
const ASK_EVERY = 1000;

/** Asks before the first of them and then again and again: `ask` throws when the work must stop. */
async function* asked<T>(parts: AsyncIterable<T>, every: number, ask: () => Promise<void>): AsyncGenerator<T> {
  let since = every;
  for await (const part of parts) {
    if (since >= every) {
      await ask();
      since = 0;
    }
    since += 1;
    yield part;
  }
}

/**
 * All data as it was at one moment, however long the file takes: else a record would be in it without the one it belongs to,
 * because that was added after its own table was written. A database with a single connection has none to spare for this.
 */
function atOneMoment<T>(ctx: RunContext, work: (ctx: RunContext) => Promise<T>): Promise<T> {
  if (!('pool' in ctx.db)) return work(ctx);
  return inTransaction(ctx.db, async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    // Between two pages the file is written, and a disk may be slow.
    await db.query("SET LOCAL idle_in_transaction_session_timeout = '10min'");
    return work({ ...ctx, db });
  });
}

export function createExports(options: ImportExportOptions): Exports {
  const { platform, files, sources = {}, mayTakeAll = isOwner, maySeeOthers = isOwner } = options;
  const { records } = platform;
  const seconds = options.leaseSeconds ?? 60;
  const running = new Map<string, Promise<void>>();

  const fileName = (r: ExportRecord, timeZone: string): string => `${r.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim()} ${dayIn(new Date(r.created_at), timeZone)}.${r.format}`;
  const view = (ctx: RunContext, r: ExportRecord): ExportView => ({
    id: r.id, kind: r.kind, status: r.status, name: r.name, fileName: fileName(r, ctx.user.timeZone), rowCount: r.row_count, bytes: r.bytes, message: r.message,
    createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at,
  });
  const read = async (ctx: RunContext, id: string): Promise<ExportRecord> => {
    const { rows } = await ctx.db.query<ExportRecord>('SELECT * FROM crm_exports WHERE id = $1', [id]);
    if (!rows[0]) throw new DataError('NOT_FOUND', 'There is no such export.');
    return rows[0];
  };

  /**
   * Says whether the file was made; null when another server has taken the export over. `made`: the table when it is
   * already known, or why there will be none.
   */
  const work = async (record: ExportRecord, lease: string, user: UserContext, onStuck: () => void, made?: ExportTable | DataError): Promise<boolean | null> => {
    const ctx = platform.context(user, record.kind === 'full' ? 'job' : 'page');
    const { db } = ctx;
    // Each attempt writes a file of its own: a server that was overtaken must not touch the one of its successor.
    const key = `exports/${record.id}-${lease}.${record.format}`;
    // A report's changed body is only kept while the export may have to start again.
    const finish = async (changes: string, values: readonly unknown[]): Promise<boolean> =>
      (await db.query(`UPDATE crm_exports SET ${changes}, request = request #- '{source,body}', lease = NULL WHERE id = $1 AND lease = $2 RETURNING id`, [record.id, lease, ...values])).rows.length > 0;
    const removeFile = async (): Promise<void> => {
      // The export may be saved although the answer of the database was lost.
      if ((await db.query('SELECT 1 FROM crm_exports WHERE file_key = $1', [key])).rows.length > 0) return;
      if (await files.remove(key).then(() => false, () => true)) options.log?.(`Export ${record.id}: its file could not be removed.`);
    };
    let rowCount = 0;
    const onRow = (): void => { rowCount += 1; };
    let cut = 0;
    const what = record.kind === 'full' ? 'full' : 'export';
    const objects = record.request?.holds?.rows;
    // The server's own work, which nobody is asked for at the start, is not asked later either.
    const isPersons = user !== NOBODY && options.stillMay?.(user, what, objects) !== false;
    /** The person may have been switched off or have lost the right since the export began. */
    const stillTheirs = async (): Promise<void> => {
      if (!isPersons) return;
      const now = await options.userFor(user.id);
      if (!now) throw new DataError('NOT_ALLOWED', 'The export stopped because the person who started it has no User record any more.');
      if (options.stillMay?.(now, what, objects) === false) throw new DataError('NOT_ALLOWED', 'The export stopped because the person who started it may no longer export.');
    };
    const release = holdLease({
      seconds, stuckSeconds: options.stuckSeconds ?? STUCK_SECONDS, onStuck,
      renew: async () => {
        await db.query('UPDATE crm_exports SET lease_until = clock_timestamp() + make_interval(secs => $3) WHERE id = $1 AND lease = $2', [record.id, lease, seconds]);
        return rowCount;
      },
    });
    try {
      if (made instanceof DataError) throw made;
      let bytes: number;
      if (record.kind === 'full') ({ bytes } = await atOneMoment(ctx, (at) => files.write(key, zipped(asked(fullExport(records, at, options.fullTables ?? [], onRow), 1, stillTheirs)))));
      else {
        const table = made ?? await exportTable(records, ctx, sources, record.request!);
        ({ bytes } = await files.write(key, tableFile({ ...table, rows: asked(counted(table.rows, onRow), ASK_EVERY, stillTheirs) }, record.request!.format, user.timeZone, () => { cut += 1; })));
      }
      const at = platform.context(user, 'job').now;
      const isOurs = await finish("status = 'done', file_key = $3, row_count = $4, bytes = $5, finished_at = $6, expires_at = $7, message = $8",
        [key, rowCount, bytes, at.toISOString(), new Date(at.getTime() + KEEP_EXPORTS_HOURS * 3_600_000).toISOString(), cutNote(cut)]);
      if (isOurs) return true;
      await removeFile();
      return null;
    } catch (error) {
      await removeFile();
      const message = error instanceof DataError ? error.message : 'The export stopped because of a problem on the server. Try again.';
      if (!(await finish("status = 'failed', message = $3, finished_at = $4", [message, ctx.now.toISOString()]))) return null;
      options.log?.(`Export ${record.id} failed: ${safeReason(error)}`);
      return false;
    } finally {
      release();
    }
  };

  const launch = (record: ExportRecord, lease: string, user: UserContext, made?: ExportTable | DataError): void => {
    const forget = (): void => { if (running.get(record.id) === promise) running.delete(record.id); };
    const onStuck = (): void => {
      options.log?.(`Export ${record.id} has not moved, so it is given up to the next try.`);
      forget();
    };
    const promise: Promise<void> = (async () => {
      const ok = await work(record, lease, user, onStuck, made);
      if (ok !== null && user !== NOBODY) await options.onFinished?.({ what: 'export', id: record.id, userId: user.id, ok });
    })().catch((error: unknown) => options.log?.(`After export ${record.id}: ${safeReason(error)}`)).finally(forget);
    running.set(record.id, promise);
  };

  const begin = async (ctx: RunContext, kind: ExportRecord['kind'], name: string, format: ExportRecord['format'], request: ExportRequest | null, made?: ExportTable): Promise<ExportView> => {
    const lease = newId();
    const { rows } = await ctx.db.query<ExportRecord>(
      `INSERT INTO crm_exports (id, kind, status, name, format, request, created_by, created_at, lease, lease_until)
       VALUES ($1, $2, 'running', $3, $4, $5, $6, $7, $8, clock_timestamp() + make_interval(secs => $9)) RETURNING *`,
      [newId(), kind, name, format, request && JSON.stringify(request), ctx.user.id, ctx.now.toISOString(), lease, seconds]);
    launch(rows[0]!, lease, ctx.user, made);
    return view(ctx, rows[0]!);
  };

  return {
    async start(ctx, request) {
      // The columns are looked up before the answer, so that a wrong choice is refused at once; the rows are read later.
      const table = await exportTable(records, ctx, sources, request);
      return begin(ctx, 'data', table.name, request.format, request, table);
    },
    async startFull(ctx) {
      if (ctx.source !== 'job' && !mayTakeAll(ctx.user)) throw new DataError('NOT_ALLOWED', 'You are not allowed to export all data.');
      return begin(ctx, 'full', 'All data', 'zip', null);
    },
    get: async (ctx, id) => view(ctx, await read(ctx, id)),
    list: async (ctx, limit = 100) => (await ctx.db.query<ExportRecord>('SELECT * FROM crm_exports ORDER BY created_at DESC, id LIMIT $1::int', [limit])).rows.map((r) => view(ctx, r)),

    async file(ctx, id) {
      const record = await read(ctx, id);
      if (record.kind === 'full' && !mayTakeAll(ctx.user)) throw new DataError('NOT_ALLOWED', 'You are not allowed to download the export of all data.');
      if (record.kind !== 'full' && record.created_by !== ctx.user.id && !maySeeOthers(ctx.user)) throw new DataError('NOT_ALLOWED', 'Only the person who made this export and the owner can download it.');
      const isOver = record.expires_at !== null && Date.parse(record.expires_at) <= ctx.now.getTime();
      if (record.status === 'expired' || isOver) throw new DataError('NOT_FOUND', 'This file was deleted after 48 hours. Export it again.');
      if (record.status !== 'done') throw new DataError('WRONG_STEP', 'This export is not ready.');
      return { key: record.file_key!, fileName: fileName(record, ctx.user.timeZone), contentType: CONTENT_TYPES[record.format], bytes: record.bytes!, content: files.read(record.file_key!) };
    },

    async resume(ctx) {
      const lease = newId();
      const { rows } = await ctx.db.query<ExportRecord>(
        `UPDATE crm_exports SET lease = $1, lease_until = clock_timestamp() + make_interval(secs => $2) WHERE status = 'running' AND lease_until < clock_timestamp() AND NOT (id = ANY($3::text[])) RETURNING *`,
        [lease, seconds, [...running.keys()]]);
      for (const record of rows) {
        try {
          const user = await options.userFor(record.created_by);
          const refusal = !user ? 'has no User record any more' : options.stillMay?.(user, record.kind === 'full' ? 'full' : 'export') === false ? 'may no longer export' : null;
          launch(record, lease, user ?? NOBODY, refusal === null ? undefined : new DataError('NOT_ALLOWED', `The export stopped because the person who started it ${refusal}.`));
        } catch (error) {
          options.log?.(`Export ${record.id} could not be taken up again: ${safeReason(error)}`);
        }
      }
      return rows.length;
    },
    finished: async (id) => { await (id === undefined ? Promise.all(running.values()) : running.get(id)); },
    async settled(ctx, id) {
      for (;;) {
        await running.get(id);
        const record = await read(ctx, id);
        if (record.status !== 'running') return view(ctx, record);
        await new Promise((resolve) => setTimeout(resolve, SETTLED_MS));
      }
    },

    async purge(ctx) {
      const { rows } = await ctx.db.query<{ id: string; file_key: string }>("SELECT id, file_key FROM crm_exports WHERE status = 'done' AND expires_at <= $1", [ctx.now.toISOString()]);
      for (const { id, file_key } of rows) {
        await files.remove(file_key);
        await ctx.db.query("UPDATE crm_exports SET status = 'expired', file_key = NULL WHERE id = $1", [id]);
      }
      return rows.length;
    },
  };
}
