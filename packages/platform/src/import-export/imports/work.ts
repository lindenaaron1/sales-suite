import type { ImportPlan, ImportPreviewRow } from '../../api.js';
import type { RunContext, UserContext } from '../../contracts.js';
import { inTransaction, rolledBack } from '../../db/index.js';
import { DataError, safeReason } from '../errors.js';
import { holdLease, STUCK_SECONDS } from '../lease.js';
import { NOBODY, type ImportExportOptions } from '../options.js';
import { dataRows, type OpenFile, type SheetRow } from '../read/table.js';
import { missingFile } from '../files/store.js';
import { writeBackup } from './backup.js';
import { countRows, grouped, previewRow, saveRows, withNames, type SavedBatch } from './batch.js';
import { checkPlan } from './plan.js';
import { RowPlanner, readStored } from './rows.js';
import { clearRows, finishImport, getImport, holdImport, insertRows, keepImport, LeaseLost, NO_COUNTS, renewImport, type Counts, type ImportRecord, type NewRow } from './store.js';
import { undoImport } from './undo.js';

const PREVIEW_ROWS = 10;

/** One server's hold on one import, for one step of it. */
export interface Job {
  readonly id: string;
  readonly lease: string;
  /** As they were when they were last asked for: see `ImportWork.stillTheirs`. */
  user: UserContext;
}

/** The person of the work was switched off, is gone or lost the right while it ran. `why` follows "because". */
class NoLonger extends Error {
  constructor(readonly why: string, readonly hasBegun: boolean) {
    super(why);
  }
}

/** The long steps of an import: each goes through the file a batch at a time and can go on where another server stopped. */
export class ImportWork {
  readonly batchSize: number;
  readonly seconds: number;

  constructor(readonly options: ImportExportOptions) {
    this.batchSize = options.batchSize ?? 200;
    this.seconds = options.leaseSeconds ?? 60;
  }

  /** A fresh context for each batch: a long import must not stamp its last record with the time of its first. */
  context(job: Job, within: RunContext['within'] = 'import'): RunContext {
    return { ...this.options.platform.context(job.user, 'import'), within };
  }

  /** The context the records are saved in, for the import and its undo alike: what no automation did needs none to take it back. */
  saving(job: Job, plan: Pick<ImportPlan, 'runAutomations'> | null, within: RunContext['within'] = 'import'): RunContext {
    return { ...this.context(job, within), ...(plan?.runAutomations === false && { withoutAutomations: true }) };
  }

  /**
   * Does the step the import stands at, and after a backup the import itself. False when another server has it or will
   * take it up. `onStuck`: nothing has moved for so long that the import is given up to whoever takes it next.
   */
  async run(job: Job, record: ImportRecord, onStuck: () => void): Promise<boolean> {
    const { db } = this.context(job);
    const { stuckSeconds = STUCK_SECONDS } = this.options;
    const release = holdLease({ seconds: this.seconds, stuckSeconds, renew: () => renewImport(db, job.id, job.lease, this.seconds), onStuck });
    try {
      if (record.status === 'previewing') await this.#preview(job, record);
      else if (record.status === 'undoing') await undoImport(this, job, record);
      else await this.#import(job, record);
    } catch (error) {
      if (error instanceof LeaseLost) return false;
      if (error instanceof NoLonger) return this.refuse(job, { ...record, backed_up: error.hasBegun }, error.why);
      return this.#failed(job, record, error);
    } finally {
      release();
    }
    return true;
  }

  /**
   * Asked before each part of the work, and not only when it is taken up after a restart: the person may have been
   * switched off or have lost the right since it began. The part is then done as the person is now, or not at all.
   * `hasBegun`: records were changed already.
   */
  async stillTheirs(job: Job, object: string | null | undefined, hasBegun: boolean): Promise<void> {
    if (job.user === NOBODY) return;
    const user = await this.options.userFor(job.user.id);
    if (!user) throw new NoLonger('the person who started it has no User record any more', hasBegun);
    if (this.options.stillMay?.(user, 'import', object ? [object] : undefined) === false) throw new NoLonger('the person who started it may no longer import', hasBegun);
    job.user = user;
  }

  /** For work that is taken up again when the person may no longer import, or is gone. The owner can go on with it. `why` follows "because". */
  refuse(job: Job, record: ImportRecord, why: string): Promise<boolean> {
    const rest = record.status === 'previewing' ? 'Nothing was changed.'
      : record.status === 'undoing' ? 'The owner can choose Undo import again, and it goes on where it stopped.'
      : record.backed_up ? 'The rows done so far are saved. The owner can start it again, and it goes on where it stopped.'
      : 'Nothing was changed. The owner can start it again.';
    return this.#failed(job, record, new DataError('NOT_ALLOWED', `This stopped because ${why}. ${rest}`));
  }

  /** Marks the import as stopped. False when it was no longer ours to mark, or could not be marked. */
  async #failed(job: Job, { status }: ImportRecord, error: unknown): Promise<boolean> {
    const stopped = `Import ${job.id} stopped while ${status}: ${safeReason(error)}`;
    const known = error instanceof DataError ? error.message : null;
    const { db, now } = this.context(job);
    try {
      // Asked again: the backup may have been finished in this very run.
      const hasBegun = (await getImport(db, job.id)).backed_up;
      const changes = status === 'previewing' ? { status: 'planned', message: known ?? 'The preview stopped because of a problem on the server. Nothing was changed. Try again.' }
        : status === 'undoing' ? { status: 'done', message: known ?? 'The undo stopped half way because of a problem on the server. Choose Undo import again and it goes on where it stopped.' }
        : {
          status: 'failed', finished_at: now.toISOString(),
          message: known ?? `The import stopped because of a problem on the server. ${hasBegun ? 'The rows done so far are saved. Start it again and it goes on where it stopped.' : 'Nothing was changed. Start it again.'}`,
        };
      await finishImport(db, job.id, job.lease, changes);
    } catch (second) {
      if (second instanceof LeaseLost) return false;
      // The database is away: the lease runs out and the import is taken up again later.
      this.options.log?.(`${stopped}. It could not be marked: ${safeReason(second)}`);
      return false;
    }
    this.options.log?.(stopped);
    return true;
  }

  async #planner(job: Job, record: ImportRecord): Promise<RowPlanner> {
    const ctx = this.context(job);
    const { records } = this.options.platform;
    const checked = checkPlan(ctx, await records.describe(record.plan!.object), record.columns, record.plan!);
    const planner = new RowPlanner(records, checked, this.options);
    await planner.prepare(ctx);
    return planner;
  }

  open(record: ImportRecord): OpenFile {
    const key = record.file_key;
    if (key === null) throw missingFile();
    return () => this.options.files.read(key);
  }

  #batches(record: ImportRecord): AsyncGenerator<SheetRow[]> {
    return grouped(dataRows(this.open(record), record.source), this.batchSize);
  }

  // -------------------------------------------------------------- preview

  /** Every row is saved for real, with all checks and the automations the import will run, in a transaction that is then undone. */
  async #preview(job: Job, record: ImportRecord): Promise<void> {
    const planner = await this.#planner(job, record);
    const { records } = this.options.platform;
    const repeated = new RepeatedValues(planner);
    let counts = NO_COUNTS;
    let done = 0;
    const shown: ImportPreviewRow[] = [];
    await inTransaction(this.context(job).db, async (tx) => {
      await holdImport(tx, job.id, job.lease);
      await clearRows(tx, job.id);
    });

    for await (const group of this.#batches(record)) {
      await this.stillTheirs(job, record.object, false);
      const ctx = this.saving(job, planner.checked.plan);
      const rows = await planner.read(ctx, group);
      const batch = repeated.check(await patiently(() => rolledBack(ctx.db, (tx) => saveRows(records, { ...ctx, db: tx, dryRun: true }, planner, rows))));
      counts = countRows(counts, batch);
      done += rows.length;
      for (let i = 0; i < rows.length && shown.length < PREVIEW_ROWS; i++) shown.push(previewRow(batch, i, planner));
      const stop = await inTransaction(ctx.db, async (tx) => {
        await holdImport(tx, job.id, job.lease);
        // Kept for the list of everything that would fail; ids of records that were never saved mean nothing.
        await insertRows(tx, job.id, batch.rows.map((r) => ({ ...r, before: null, stamp: null, member_id: null, record_id: r.outcome === 'created' ? null : r.record_id })));
        return keepImport(tx, job.id, job.lease, this.seconds, { done, counts });
      });
      if (stop) {
        return inTransaction(ctx.db, async (tx) => {
          await holdImport(tx, job.id, job.lease);
          await clearRows(tx, job.id);
          await finishImport(tx, job.id, job.lease, { status: 'planned', counts: null, done: 0 });
        });
      }
    }
    const ctx = this.context(job);
    const { db, now } = ctx;
    const preview = await withNames(records, ctx, planner.checked.describe, shown);
    await finishImport(db, job.id, job.lease, { status: 'previewed', preview, counts, done, previewed_at: now.toISOString() });
  }

  // -------------------------------------------------------------- import

  async #import(job: Job, record: ImportRecord): Promise<void> {
    if (!record.backed_up) {
      const stopped = await this.#backUp(job, record);
      // The records may change before the next start, so that one makes its own backup.
      if (stopped) return finishImport(this.context(job).db, job.id, job.lease, { status: 'previewed', done: 0, counts: record.counts, backed_up: false, backup: null });
    }
    const planner = await this.#planner(job, record);
    let { done } = record.backed_up ? record : { done: 0 };
    let counts: Counts = record.backed_up ? record.counts ?? NO_COUNTS : NO_COUNTS;
    const lastRow = record.backed_up ? record.last_row : 0;

    for await (const group of this.#batches(record)) {
      const fresh = group.filter((row) => row.number > lastRow);
      const over = group.filter((row) => row.number <= lastRow);
      if (over.length > 0) await planner.read(this.context(job), over);
      if (fresh.length === 0) continue;
      const batch = await this.#saveBatch(job, planner, fresh, done, counts);
      ({ counts } = batch);
      done += fresh.length;
      if (batch.stop) break;
    }
    const skipped = Math.max(record.row_count - done, 0);
    const ctx = this.context(job);
    await finishImport(ctx.db, job.id, job.lease, { status: 'done', cancelled: skipped > 0, counts: { ...counts, skipped }, finished_at: ctx.now.toISOString(), message: null });
  }

  /** The records, what became of each row and how far the import is are saved together or not at all. */
  async #saveBatch(job: Job, planner: RowPlanner, group: readonly SheetRow[], done: number, before: Counts): Promise<{ counts: Counts; stop: boolean }> {
    await this.stillTheirs(job, planner.checked.plan.object, true);
    const rows = await planner.read(this.context(job), group);
    return patiently(() => {
      const ctx = this.saving(job, planner.checked.plan);
      return inTransaction(ctx.db, async (tx) => {
        await holdImport(tx, job.id, job.lease);
        const batch = await saveRows(this.options.platform.records, { ...ctx, db: tx }, planner, rows);
        await insertRows(tx, job.id, batch.rows);
        const counts = countRows(before, batch);
        const stop = await keepImport(tx, job.id, job.lease, this.seconds, { done: done + group.length, last_row: group.at(-1)!.number, counts });
        return { counts, stop };
      });
    });
  }

  /** Copies every record the file matches, whole, before the first change. Says whether a person stopped it. */
  async #backUp(job: Job, record: ImportRecord): Promise<boolean> {
    const { files, platform } = this.options;
    const { records } = platform;
    const planner = await this.#planner(job, record);
    const { describe, plan } = planner.checked;
    const work = this;
    let done = 0;
    async function* matched() {
      for await (const group of work.#batches(record)) {
        await work.stillTheirs(job, record.object, false);
        const ctx = work.context(job);
        const ids = [...(await planner.match(ctx, await planner.read(ctx, group))).values()].flat();
        yield await readStored(records, ctx, describe, ids);
        done += group.length;
        if (await keepImport(ctx.db, job.id, job.lease, work.seconds, { done })) throw new Stopped();
      }
    }
    let backup = null;
    if (plan.mode !== 'insert') {
      const header = { import: job.id, object: describe.name, at: this.context(job).now.toISOString() };
      try {
        // A name of its own for each attempt: a server that was overtaken may still be writing, after the first changes.
        backup = await writeBackup(files, `imports/${job.id}/${job.lease}-backup.ndjson.gz`, header, matched(), () => this.context(job).now);
      } catch (error) {
        if (error instanceof Stopped) return true;
        throw error;
      }
    }
    return inTransaction(this.context(job).db, async (tx) => {
      // Asked first: an import that is stopped here goes back to its preview, whose rows and counts are still there.
      if (await keepImport(tx, job.id, job.lease, this.seconds)) return true;
      await clearRows(tx, job.id);
      return keepImport(tx, job.id, job.lease, this.seconds, { status: 'running', backup, backed_up: true, done: 0, last_row: 0, counts: NO_COUNTS });
    });
  }
}

class Stopped extends Error {}

/** Tries again when the database says that nobody is at fault: two saves in each other's way, or a failover. */
export async function patiently<T>(work: () => Promise<T>, waitMs = 500): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (attempt >= 5 || typeof code !== 'string' || !/^(40001|40P01|08...|57P0.|ECONN.*)$/.test(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs * 2 ** (attempt - 1)));
    }
  }
}

/** The preview undoes each batch, so the database can't see a unique value that an earlier batch of the file already took. */
class RepeatedValues {
  readonly #seen: readonly { readonly name: string; readonly label: string; readonly values: Set<string> }[];

  constructor({ checked: { describe } }: RowPlanner) {
    // Also those no column is mapped to: an automation or a locked rule may fill them. An encrypted value comes masked, and
    // the numbers of an autonumber may come again after each batch is undone.
    this.#seen = describe.fields.filter((f) => f.unique && f.type !== 'encryptedstring' && f.type !== 'autonumber').map(({ name, label }) => ({ name, label, values: new Set() }));
  }

  check(batch: SavedBatch): SavedBatch {
    const rows = batch.rows.map((row, place): NewRow => {
      const result = batch.results.get(place);
      if (!result?.ok) return row;
      const own = this.#seen.flatMap(({ name, label, values }) => {
        const value = result.values[name] ?? '';
        return value === '' ? [] : [{ label, values, value: String(value).toLowerCase() }];
      });
      const taken = own.find((v) => v.values.has(v.value));
      if (taken) return { ...row, outcome: 'failed', message: `Another row above has the same ${taken.label}, which must be unique` };
      for (const { values, value } of own) values.add(value);
      return row;
    });
    return { ...batch, rows };
  }
}
