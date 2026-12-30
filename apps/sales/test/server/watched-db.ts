import type { ClosableDatabase } from '@sales-suite/platform/db';

/**
 * The database in memory has one connection. Work inside a transaction that asks the database itself, and not its
 * transaction, waits for ever; this says which line did.
 */
export function watched<T extends ClosableDatabase>(db: T, afterMs = 5000): T {
  const watch = <R>(what: string, work: Promise<R>): Promise<R> => {
    const { stack } = new Error(`Still waiting after ${afterMs} ms for ${what}`);
    const timer = setTimeout(() => { console.error(stack); }, afterMs);
    return work.finally(() => { clearTimeout(timer); });
  };
  return {
    ...db,
    query: ((sql: string, params?: readonly unknown[]) => watch(sql.slice(0, 200), db.query(sql, params))) as T['query'],
    transaction: ((work: Parameters<T['transaction']>[0], options?: Parameters<T['transaction']>[1]) => watch('a transaction', db.transaction(work, options))) as T['transaction'],
  };
}
