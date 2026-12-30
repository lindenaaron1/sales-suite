# db

The database behind the `Db` and `Tx` of `contracts.ts`.

- `createPgDatabase(poolConfig)` is the real one, `createPgliteDatabase()` one in memory for tests. Both give the same JavaScript values: numbers as numbers, dates as `YYYY-MM-DD`, moments as ISO texts.
- Tests call `createTestDatabase()`: in memory, or, when `TEST_DATABASE_URL` holds the address of a PostgreSQL server on this computer (any other host is refused), a new database there with several connections, dropped at `close()`. The checks on GitHub use a real server. Tests of what two connections do to each other are skipped without the variable (`describe.skipIf(NO_TEST_POSTGRES)`).
- `inTransaction(db, work)` starts a transaction, or a savepoint when `db` already is one. `rolledBack(db, work)` always undoes its work: the dry run.
- With `{ repeatable: true }` a transaction runs again from the start, four times at most, when PostgreSQL gave it up for another one (a deadlock, a serialization failure). Only for work that touches nothing but the database. Saves of records and designs do this by themselves; a transaction of your own must ask for it, and saves inside it can't.
- The real database ends a statement after 2 minutes and a transaction that waits for this program after 1 (`PG_TIMEOUTS`; `poolConfig` can say otherwise). So never wait for a file or another service inside a transaction.
- `migratePlatform(db)` applies `migrations/*.sql` that are not applied yet, under one lock. Another folder's files: `migrate(db, await readMigrations(folder, 'name'))`. A file that was applied never changes; write a new one.
- Object tables are not in the migrations. They are made from the object and field designs (`records/schema`).
