import type { Db, Tx } from '../contracts.js';
import type { TransactionOptions } from './repeat.js';

/** A database that can open a transaction. A `Tx` made by these adapters is one too: its transactions are savepoints. */
export interface Database extends Db {
  transaction<T>(work: (tx: DatabaseTx) => Promise<T>, options?: TransactionOptions): Promise<T>;
}

export interface DatabaseTx extends Tx, Database {
  /** The same object for every nested transaction of one outer transaction. */
  readonly root: object;
  /** Runs once the outermost transaction is saved; not at all when this one is undone. For notices inside this process. */
  afterCommit(notice: () => void): void;
}

export interface ClosableDatabase extends Database {
  close(): Promise<void>;
}

type Query = Db['query'];

let savepoints = 0;

/** Wraps a connection that already is in a transaction. Whoever commits it calls what `notices` then holds. */
export function transactionOn(query: Query, notices: (() => void)[], root: object = {}): DatabaseTx {
  // Savepoints nest on one connection, so two started side by side must take turns or they would undo each other.
  let last: Promise<unknown> = Promise.resolve();
  return {
    inTransaction: true,
    root,
    query,
    afterCommit: (notice) => { notices.push(notice); },
    transaction<T>(work: (tx: DatabaseTx) => Promise<T>): Promise<T> {
      const run = async (): Promise<T> => {
        const name = `sp_${++savepoints}`;
        const inner: (() => void)[] = [];
        await query(`SAVEPOINT ${name}`);
        try {
          const result = await work(transactionOn(query, inner, root));
          await query(`RELEASE SAVEPOINT ${name}`);
          notices.push(...inner);
          return result;
        } catch (error) {
          await query(`ROLLBACK TO SAVEPOINT ${name}`);
          await query(`RELEASE SAVEPOINT ${name}`);
          throw error;
        }
      };
      const mine = last.then(run, run);
      last = mine.catch(() => undefined);
      return mine;
    },
  };
}

export function isTransaction(db: Db): db is Tx {
  return (db as Partial<Tx>).inTransaction === true;
}

const plainTransactions = new WeakMap<object, DatabaseTx>();

/** Runs `work` in a transaction of `db`; when `db` already is one, in a savepoint of it. */
export function inTransaction<T>(db: Db, work: (tx: DatabaseTx) => Promise<T>, options?: TransactionOptions): Promise<T> {
  const own = db as Partial<Database>;
  if (typeof own.transaction === 'function' && (!isTransaction(db) || 'root' in db)) return own.transaction(work, options);
  if (isTransaction(db)) {
    let wrapped = plainTransactions.get(db);
    if (!wrapped) {
      wrapped = transactionOn((sql, params) => db.query(sql, params), [], db);
      plainTransactions.set(db, wrapped);
    }
    return wrapped.transaction(work);
  }
  return Promise.reject(new Error('This database connection cannot open a transaction.'));
}

/** `inTransaction` without the savepoint when a transaction is already open: a failure then undoes all of it. */
export function joinTransaction<T>(db: Db, work: (tx: DatabaseTx) => Promise<T>): Promise<T> {
  if (isTransaction(db) && 'root' in db) return work(db as DatabaseTx);
  return inTransaction(db, work);
}

/** Changes nothing in the end: runs `work`, keeps its result and undoes what it did. */
export async function rolledBack<T>(db: Db, work: (tx: DatabaseTx) => Promise<T>, options?: TransactionOptions): Promise<T> {
  const undo = Symbol('undo');
  let result: { value: T } | undefined;
  try {
    await inTransaction(db, async (tx) => {
      result = { value: await work(tx) };
      throw undo;
    }, options);
  } catch (error) {
    if (error !== undo) throw error;
  }
  return result!.value;
}
