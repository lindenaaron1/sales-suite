import pg from 'pg';
import type { Db } from '../contracts.js';
import { transactionOn, type ClosableDatabase } from './database.js';
import { repeating } from './repeat.js';
import { VALUE_PARSERS } from './values.js';

const types = {
  getTypeParser(oid: number, format?: string) {
    const own = format === 'binary' ? undefined : VALUE_PARSERS[oid];
    return own ?? pg.types.getTypeParser(oid, format as 'text');
  },
};

export interface PgDatabase extends ClosableDatabase {
  readonly pool: pg.Pool;
}

/** Compiling a page's long formulas to machine code takes PostgreSQL many times longer than running them. */
const withoutJit = (client: pg.ClientBase): Promise<unknown> => client.query('SET jit = off');

/**
 * How long PostgreSQL lets one statement run, and how long a transaction may sit waiting for this program with its locks
 * held. Long enough for changing a column of a full table, short enough that a stuck server frees the records it holds.
 */
export const PG_TIMEOUTS = { statement_timeout: 120_000, idle_in_transaction_session_timeout: 60_000 } as const;

/** The real database. `config` is `pg`'s own pool configuration. */
export function createPgDatabase(config: pg.PoolConfig): PgDatabase {
  const pool = new pg.Pool({ onConnect: withoutJit, ...PG_TIMEOUTS, ...config, types: types as unknown as pg.CustomTypesConfig });
  // An idle connection that the server closes (a failover, a restart) must not end the process; the pool replaces it.
  pool.on('error', () => undefined);
  const query = ((sql: string, params?: readonly unknown[]) => pool.query(sql, params as unknown[])) as unknown as Db['query'];
  return {
    pool,
    query,
    transaction: (work, options) => repeating(async () => {
      const client = await pool.connect();
      let broken: Error | undefined;
      // The pool listens to a connection only while it is idle. Without this, one that is closed in mid-transaction ends the process.
      const closed = (error: Error): void => { broken = error; };
      client.on('error', closed);
      const notices: (() => void)[] = [];
      let result;
      try {
        await client.query('BEGIN');
        const onClient = ((sql: string, params?: readonly unknown[]) => client.query(sql, params as unknown[])) as unknown as Db['query'];
        result = await work(transactionOn(onClient, notices));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch((e: Error) => { broken = e; });
        throw error;
      } finally {
        client.off('error', closed);
        client.release(broken);
      }
      for (const notice of notices) notice();
      return result;
    }, options),
    close: () => pool.end(),
  };
}
