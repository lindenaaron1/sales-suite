import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, NO_TEST_POSTGRES, testServer } from '../../src/db/index.js';

vi.setConfig({ testTimeout: 60_000 });
afterEach(() => { vi.unstubAllEnvs(); });

describe('the server for tests', () => {
  it('is one on localhost', () => {
    expect(testServer('postgresql://postgres@localhost:5432/postgres')).toEqual({ host: 'localhost', port: 5432, user: 'postgres', password: undefined, database: 'postgres' });
    expect(testServer('postgres://localhost')).toMatchObject({ host: 'localhost', port: 5432, user: 'postgres', database: 'postgres' });
  });

  it.each([
    ['another host', 'postgresql://postgres@db.example.com:5432/postgres'],
    ['a name that only begins like it', 'postgresql://postgres@localhost.example.com/postgres'],
    ['localhost as the user', 'postgresql://localhost@db.example.com/postgres'],
    ['another host behind the address', 'postgresql://postgres@localhost/postgres?host=db.example.com'],
    ['a second host', 'postgresql://postgres@localhost,db.example.com/postgres'],
    ['no host', 'postgresql:///postgres'],
    ['another kind of server', 'https://localhost/postgres'],
    ['no address', 'localhost'],
  ])('is never %s', async (_, address) => {
    expect(() => testServer(address)).toThrow('TEST_DATABASE_URL is refused');
    vi.stubEnv('TEST_DATABASE_URL', address);
    await expect(createTestDatabase()).rejects.toThrow('TEST_DATABASE_URL is refused');
  });
});

describe.skipIf(NO_TEST_POSTGRES)('a database on that server', () => {
  it('is its own, empty, on PostgreSQL 16 with several connections, and gone after close', async () => {
    const [one, two] = await Promise.all([createTestDatabase(), createTestDatabase()]);
    const nameOf = async (db: typeof one): Promise<string> => (await db.query<{ name: string }>('SELECT current_database() AS name')).rows[0]!.name;
    const names = [await nameOf(one), await nameOf(two)];
    expect(names[0]).not.toBe(names[1]);
    expect(names[0]).toMatch(/^crm_test_[0-9a-f]{16}$/);
    expect((await one.query<{ v: number }>("SELECT current_setting('server_version_num')::int / 10000 AS v")).rows[0]!.v).toBe(16);
    expect((await one.query("SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'")).rows).toHaveLength(1);
    expect((await one.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).rows).toHaveLength(0);
    const connection = async (tx: Pick<typeof one, 'query'>): Promise<number> => (await tx.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
    expect(await one.transaction(async (tx) => (await connection(tx)) === (await connection(one)))).toBe(false);
    await one.close();
    expect((await two.query('SELECT 1 FROM pg_database WHERE datname = $1', [names[0]])).rows).toHaveLength(0);
    await two.close();
  });
});
