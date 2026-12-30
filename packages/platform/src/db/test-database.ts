import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { ClosableDatabase } from './database.js';
import { quoted } from './names.js';
import { createPgDatabase } from './pg.js';
import { createPgliteDatabase } from './pglite.js';

/** Why a test that needs PostgreSQL itself is skipped, or null when there is a server for tests. */
export const NO_TEST_POSTGRES: string | null = process.env['TEST_DATABASE_URL'] ? null : 'needs a PostgreSQL server for tests (TEST_DATABASE_URL)';

interface TestServer {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string | undefined;
  readonly database: string;
}

/**
 * The server for tests. Only one on this same machine is accepted, and only the parts of the address read here are used:
 * `pg` would take another host from `?host=` behind an address that begins with localhost.
 */
export function testServer(address: string): TestServer {
  const refuse = (why: string): never => { throw new Error(`TEST_DATABASE_URL is refused: ${why}. Tests only ever use a server on localhost.`); };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return refuse('it is not an address');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') refuse('it is not the address of a PostgreSQL server');
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') refuse('its host is not localhost');
  if (url.search !== '' || url.hash !== '') refuse('it has settings behind the name of the database');
  return {
    host: url.hostname, port: Number(url.port || 5432), user: decodeURIComponent(url.username) || 'postgres', password: decodeURIComponent(url.password) || undefined,
    database: decodeURIComponent(url.pathname.slice(1)) || 'postgres',
  };
}

/**
 * An empty database for one test file: in memory, or, when TEST_DATABASE_URL names a server, a new one there with a name
 * of its own and several connections, as in the running program. `close` drops that one again.
 */
export async function createTestDatabase(): Promise<ClosableDatabase> {
  const address = process.env['TEST_DATABASE_URL'];
  if (!address) return createPgliteDatabase();
  const server = testServer(address);
  const name = `crm_test_${randomBytes(8).toString('hex')}`;
  const onServer = async (sql: string): Promise<void> => {
    const client = new pg.Client(server);
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  // `template0` is the one template that other test files never hold open.
  await onServer(`CREATE DATABASE ${quoted(name)} TEMPLATE template0`);
  const db = createPgDatabase({ ...server, database: name, max: 6 });
  await db.query('CREATE EXTENSION pg_trgm');
  return {
    // With its `pool`, by which the jobs tell a server with several connections: only there they take their lock.
    ...db,
    close: async () => {
      await db.close();
      await onServer(`DROP DATABASE ${quoted(name)} WITH (FORCE)`);
    },
  };
}
