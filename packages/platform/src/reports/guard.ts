import type { RunContext } from '../contracts.js';
import { inTransaction, isTransaction } from '../db/database.js';
import { fromDatabaseError, ReportError } from './errors.js';

export interface GuardOptions {
  /** One statement may run this long. */
  readonly statementMs: number;
  /** Reports that run at the same time; the others wait. */
  readonly atOnce: number;
  /** Reports that may wait. One more is told to try again. */
  readonly waiting: number;
}

/** Keeps reports from taking the whole server: few at a time, each with a time limit, none able to change anything. */
export class Guard {
  #running = 0;
  readonly #queue: (() => void)[] = [];

  constructor(private readonly options: GuardOptions) {}

  async run<T>(ctx: RunContext, work: (ctx: RunContext) => Promise<T>): Promise<T> {
    await this.#enter();
    try {
      return await inTransaction(ctx.db, async (db) => {
        const isOwn = !isTransaction(ctx.db);
        // All the statements of one report see the same moment, so that its totals fit its rows.
        if (isOwn) await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        const { rows } = await db.query<{ before: string }>(`SELECT current_setting('statement_timeout') AS before`);
        await db.query(`SELECT set_config('statement_timeout', $1, true)`, [String(this.options.statementMs)]);
        const result = await work({ ...ctx, db });
        if (!isOwn) await db.query(`SELECT set_config('statement_timeout', $1, true)`, [rows[0]!.before]);
        return result;
      });
    } catch (error) {
      throw fromDatabaseError(error);
    } finally {
      this.#leave();
    }
  }

  async #enter(): Promise<void> {
    if (this.#running < this.options.atOnce) {
      this.#running += 1;
      return;
    }
    if (this.#queue.length >= this.options.waiting) throw new ReportError('BUSY', 'Many reports are running right now. Wait a minute, then run this one again.');
    // Whoever leaves hands its place over, so the number running stays the same.
    await new Promise<void>((resolve) => { this.#queue.push(resolve); });
  }

  #leave(): void {
    const next = this.#queue.shift();
    if (next) next();
    else this.#running -= 1;
  }
}
