import { afterAll, beforeAll } from 'vitest';
import { createTestDatabase, type ClosableDatabase } from '../../src/db/index.js';

/** What the formula tests need of a database: PGlite's own has it too. */
export interface FormulaDatabase {
  query<T>(sql: string, params?: readonly unknown[]): Promise<{ rows: T[] }>;
  /** Several statements at once, without parameters. */
  exec(sql: string): Promise<unknown>;
}

/** One database for a test file. It starts before the first test, because starting can take longer than a test may. */
export function useDatabase(): () => FormulaDatabase {
  let db: ClosableDatabase;
  beforeAll(async () => { db = await createTestDatabase(); }, 60_000);
  afterAll(() => db.close());
  return () => ({
    query: async <T>(sql: string, params?: readonly unknown[]) => ({ rows: [...(await db.query(sql, params)).rows] as T[] }),
    exec: async (sql) => {
      for (const statement of sql.split(';')) if (statement.trim()) await db.query(statement);
    },
  });
}
