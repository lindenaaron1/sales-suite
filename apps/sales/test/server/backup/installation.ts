import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { createPgDatabase, createTestDatabase, quoted, type ClosableDatabase, type PgDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import { closeCore, createCore, fillIn, type Core } from '../../../src/server/core/core.js';
import { fieldKey } from '../../../src/server/files/field-key.js';
import { folderStorage } from '../../../src/server/files/storage.js';
import { createApp } from '../../../src/server/http/app.js';
import { allRoutes } from '../../../src/server/routes/index.js';

/** A database on the server for tests and a data folder, as an installed program has them. */
export interface Installation {
  readonly url: string;
  readonly folder: string;
  readonly db: PgDatabase;
  /** Lets go of the database, as a program that was stopped. `db` opens it again by itself for the next question. */
  release(): Promise<void>;
  /** Takes both away again. */
  close(): Promise<void>;
}

export async function installation(): Promise<Installation> {
  const made = await createTestDatabase();
  const { rows: [r] } = await made.query<{ name: string }>('SELECT current_database()::text AS name');
  const address = new URL(process.env['TEST_DATABASE_URL']!);
  address.pathname = `/${r!.name}`;
  const folder = await mkdtemp(join(tmpdir(), 'sales-backup-'));
  const release = async (): Promise<void> => { await onServer(`SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = '${r!.name}'`); };
  await release();
  return {
    url: address.href, folder, db: made as unknown as PgDatabase, release,
    close: async () => { await made.close(); await rm(folder, { recursive: true, force: true }); },
  };
}

export interface Program {
  readonly core: Core;
  readonly app: FastifyInstance;
  good<T = any>(method: string, path: string, body?: unknown): Promise<T>;
  upload(path: string, name: string, bytes: Buffer, fields?: Record<string, string>): Promise<any>;
  stop(): Promise<void>;
}

/** The program on an installation, with a connection of its own. */
export async function program({ url, folder }: Installation, clock: () => Date = () => new Date()): Promise<Program> {
  const files = join(folder, 'files');
  const core = await createCore({ db: open(url), storage: folderStorage(files), dataFiles: localFileStore(files), encryptionKey: await fieldKey(folder), dataFolder: folder, designCheckMs: 0, clock });
  await fillIn(core);
  const app = createApp({ core, routes: allRoutes(core, null), port: 4620, log: () => undefined });
  await app.ready();
  const send = async (method: string, path: string, payload: Buffer | string | undefined, type: string): Promise<any> => {
    const answer = await app.inject({ method: method as 'GET', url: `/api/crm${path}`, headers: { host: '127.0.0.1:4620', ...(payload !== undefined && { 'content-type': type }) }, ...(payload !== undefined && { payload }) });
    if (answer.statusCode !== 200) throw new Error(`${method} ${path}: ${answer.statusCode} ${answer.body}`);
    return answer.json();
  };
  return {
    core, app,
    good: (method, path, body) => send(method, path, body === undefined ? undefined : JSON.stringify(body), 'application/json'),
    upload(path, name, bytes, fields = {}) {
      const line = '----made-up-boundary';
      const parts = Object.entries(fields).map(([key, value]) => Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
      const file = [Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`), bytes, Buffer.from(`\r\n--${line}--\r\n`)];
      return send('POST', path, Buffer.concat([...parts, ...file]), `multipart/form-data; boundary=${line}`);
    },
    async stop() {
      await app.close();
      await closeCore(core);
    },
  };
}

export const open = (url: string): PgDatabase => createPgDatabase({ connectionString: url, max: 4, application_name: 'sales-suite' });

/** Values that get lost or changed easily on the way through a file, put into every kind of place there is. */
export async function fillWithOddThings(at: Installation): Promise<void> {
  const { core, good, upload, stop } = await program(at);
  const ctx = core.systemContext();
  const { records } = core.platform;
  const texts = ['Zoë Müller-Øster & Čapek GmbH', '日本語 العربية עברית', '👩‍👩‍👧 family', 'tab\there', 'line\nbreak\r\nand\\N and \\. too', '\\N', '  spaces around  ', '"quotes", \'single\', {braces}, (round)', '\\', '\u0001\u007f\u0085\u2028'];
  const accounts: string[] = [];
  for (const Name of texts) accounts.push((await records.create(ctx, 'Account', { Name: Name.trim() || 'Blank', Description: `${Name} `.repeat(3) })).id);
  const long = 'Ünïcödé 0123456789 '.repeat(6000);
  await records.update(ctx, 'Account', accounts[0]!, { Description: long.slice(0, 30_000) });

  await good('POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'AutoNumber', label: 'Boat Number', displayFormat: 'B-{0000}', startingNumber: 7 }, allowActivities: true });
  for (const [name, body] of [
    ['Length__c', { type: 'Number', precision: 18, scale: 4 }], ['Built__c', { type: 'Date' }], ['Seen__c', { type: 'DateTime' }], ['Sold__c', { type: 'Checkbox', defaultValue: 'true' }], ['Motto__c', { type: 'Text', length: 80 }], ['Gone__c', { type: 'Text', length: 80 }],
  ] as const) await good('POST', '/builder/fields/Boat__c', { name, label: name.replace('__c', ''), body: { label: name.replace('__c', ''), ...body } });
  for (let i = 0; i < 5; i++) await records.create(ctx, 'Boat__c', { Length__c: i * 1.25, Built__c: '1899-12-31', Seen__c: '1887-03-04T05:06:07.000Z', Sold__c: i % 2 === 0, Gone__c: `still here ${i}`, Motto__c: null });
  // A deleted field and a deleted object stay in the bin with their values.
  await core.platform.schema.deleteField(core.systemContext(), 'Boat__c', 'Gone__c');
  await good('POST', '/builder/objects', { name: 'Raft__c', label: 'Raft', pluralLabel: 'Rafts', nameField: { type: 'Text', label: 'Raft Name' } });
  await records.create(ctx, 'Raft__c', { Name: 'Medusa' });
  await core.platform.designs.remove(core.systemContext(), { kind: 'object', name: 'Raft__c' });
  // One record in the recycle bin.
  await records.remove(ctx, 'Account', accounts[3]!);

  const account = accounts[1]!;
  await upload('/files', 'Überblick.txt', Buffer.from('Grüße\0binary\xff', 'latin1'), { recordId: account });
  await upload('/files', 'large.bin', Buffer.alloc(3_000_000, 'abc'), { recordId: account });
  // The first of two parts of an upload waits in the database.
  await upload('/files', 'half.bin', Buffer.from([0, 1, 2, 9, 10, 13, 34, 92, 255]), { recordId: account, uploadId: randomUUID(), part: '1', parts: '2' });
  await stop();

  // Straight into the tables: more than the pages let anybody type.
  await at.db.query(`UPDATE o_boat__c SET length__c = CASE name WHEN 'B-0007' THEN 123456789012345678901234567890.123456789012345678901234567890 WHEN 'B-0008' THEN -0.000000000000000000000000000001 WHEN 'B-0009' THEN 1.10 WHEN 'B-0010' THEN 1.1 END,
    built__c = CASE name WHEN 'B-0007' THEN date '0001-01-01' WHEN 'B-0008' THEN date '9999-12-31' WHEN 'B-0009' THEN date '1582-10-04' ELSE built__c END,
    seen__c = CASE name WHEN 'B-0007' THEN timestamptz '1799-07-14 12:00:00.123456+02' WHEN 'B-0008' THEN timestamptz 'infinity' ELSE seen__c END,
    motto__c = CASE name WHEN 'B-0007' THEN '' WHEN 'B-0008' THEN NULL WHEN 'B-0009' THEN repeat('ß€', 2000000) ELSE motto__c END`);
}

export interface TableRows { readonly rows: number; readonly hash: string; readonly columns: string }

/** Every table of a database, by a hash over all its rows and over its columns. It shares nothing with the program's own sums. */
export async function allTables(db: ClosableDatabase | PgDatabase): Promise<Record<string, TableRows>> {
  const found: Record<string, TableRows> = {};
  const { rows: tables } = await db.query<{ name: string; columns: string }>(
    `SELECT c.relname::text AS name, string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || a.attidentity::text || ' ' || COALESCE((SELECT pg_get_expr(adbin, adrelid) FROM pg_attrdef WHERE adrelid = c.oid AND adnum = a.attnum), '') || ' ' || a.attcollation::regcollation::text, ', ' ORDER BY a.attnum) AS columns
     FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' GROUP BY c.relname ORDER BY 1`);
  for (const { name, columns } of tables) {
    const { rows: [r] } = await db.query<{ n: number; hash: string }>(`SELECT count(*)::int AS n, COALESCE(md5(string_agg(h, '' ORDER BY h COLLATE "C")), '') AS hash FROM (SELECT md5(t::text) AS h FROM ${quoted(name)} t) x`);
    found[name] = { rows: r!.n, hash: r!.hash, columns };
  }
  return found;
}

/** The indexes, the rules and the sequences, as PostgreSQL writes them. */
export async function rulesOf(db: ClosableDatabase | PgDatabase): Promise<readonly string[]> {
  const { rows } = await db.query<{ line: string }>(
    `SELECT indexdef AS line FROM pg_indexes WHERE schemaname = 'public'
     UNION ALL SELECT conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
     UNION ALL SELECT 'sequence ' || sequencename || ' ' || start_value || ' ' || min_value || ' ' || max_value || ' ' || increment_by || ' ' || COALESCE(last_value, -1) FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`);
  return rows.map((r) => r.line);
}

/** Every file of the data that a backup takes along, with its content. */
export async function allFiles(folder: string): Promise<Record<string, string>> {
  const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((p) => /[\\/](files|office)[\\/]|field-key$/.test(p));
  return Object.fromEntries(await Promise.all(names.sort().map(async (p) => [p.slice(folder.length + 1).replaceAll('\\', '/'), (await readFile(p)).toString('base64')] as const)));
}

/** Asks the server itself, by a connection of its own. */
export async function onServer(sql: string): Promise<pg.QueryResult> {
  const client = new pg.Client({ connectionString: process.env['TEST_DATABASE_URL'] });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}
