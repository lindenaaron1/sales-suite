import type { PGlite } from '@electric-sql/pglite';
import type { Db } from '../contracts.js';
import { transactionOn, type ClosableDatabase } from './database.js';
import { repeating } from './repeat.js';
import { VALUE_PARSERS } from './values.js';

export interface PgliteDatabase extends ClosableDatabase {
  readonly pglite: PGlite;
}

type Queryable = Pick<PGlite, 'query'>;

const queryOn = (on: Queryable) => (async (sql: string, params?: readonly unknown[]) => {
  const result = await on.query(sql, params as unknown[], { parsers: VALUE_PARSERS as Record<number, (text: string) => unknown> });
  return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
}) as unknown as Db['query'];

/** An in-memory PostgreSQL for tests. */
export async function createPgliteDatabase(options: { readonly dataDir?: string } = {}): Promise<PgliteDatabase> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const pglite = await PGlite.create({ ...options, extensions: { pg_trgm } });
  return {
    pglite,
    query: queryOn(pglite),
    transaction: (work, options) => repeating(async () => {
      const notices: (() => void)[] = [];
      const result = await pglite.transaction((tx) => work(transactionOn(queryOn(tx as unknown as Queryable), notices)));
      for (const notice of notices) notice();
      return result as never;
    }, options),
    close: () => pglite.close(),
  };
}
