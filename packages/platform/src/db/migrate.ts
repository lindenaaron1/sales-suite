import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import type { Tx } from '../contracts.js';
import type { Database } from './database.js';

export interface Migration {
  /** `platform/0001_designs.sql`: unique over every source, applied in this order. */
  readonly name: string;
  readonly sql: string;
}

/**
 * A folder that a source file reads at run time. In the built program every file is one, so the folder lies beside it under a
 * name of its own (`inBuild`).
 */
export function resourceFolder(moduleUrl: string, inSource: string, inBuild: string): string {
  const built = join(dirname(fileURLToPath(moduleUrl)), inBuild);
  return existsSync(built) ? built : fileURLToPath(new URL(inSource, moduleUrl));
}

export const PLATFORM_MIGRATIONS = resourceFolder(import.meta.url, './migrations', 'migrations/platform');

/** What an older program says instead of starting. */
export class NewerData extends Error {
  constructor() {
    super('This data was last used by a newer version of Sales Suite. Install that version or a newer one. Nothing was changed.');
    this.name = 'NewerData';
  }
}

/** Any number that no other user of advisory locks in this database takes. */
const LOCK = 4_015_500;

/** Reads the numbered `.sql` files of a folder. `source` keeps two folders' `0001_` apart. */
export async function readMigrations(folder: string, source: string): Promise<Migration[]> {
  const files = (await readdir(folder)).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  return Promise.all(files.map(async (f) => ({
    name: `${source}/${f}`,
    sql: (await readFile(join(folder, f), 'utf8')).replaceAll('\r\n', '\n'),
  })));
}

/**
 * Applies what is not applied yet, in the order given, all in one transaction under one lock, so that two servers
 * starting together apply each file once. Returns the names applied now. A database that has a file of the same folder which
 * this program doesn't bring was used by a newer version: an older one must not write into it.
 */
export async function migrate(db: Database, migrations: readonly Migration[]): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    await tx.query(`CREATE TABLE IF NOT EXISTS crm_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await tx.query<{ name: string; checksum: string }>('SELECT name, checksum FROM crm_migrations');
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));
    const [known, folders] = [new Set(migrations.map((m) => m.name)), new Set(migrations.map((m) => m.name.split('/')[0]))];
    if (rows.some(({ name }) => folders.has(name.split('/')[0]) && !known.has(name))) throw new NewerData();
    const done: string[] = [];
    for (const { name, sql } of migrations) {
      const checksum = createHash('sha256').update(sql).digest('hex');
      const before = applied.get(name);
      if (before === checksum) continue;
      if (before) throw new Error(`Migration ${name} was changed after it was applied. Put it back and add a new file.`);
      for (const statement of splitStatements(sql)) await tx.query(statement);
      await tx.query('INSERT INTO crm_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
      done.push(name);
    }
    await renewWordOrder(tx);
    return done;
  });
}

/**
 * Another PostgreSQL can bring other rules for the order of words. An index that was built by the old ones would then give
 * wrong lists, so such indexes are built again.
 */
export async function renewWordOrder(tx: Tx): Promise<boolean> {
  const { rows: [old] } = await tx.query<{ id: number }>(
    `SELECT oid::int AS id FROM pg_collation WHERE collname = 'crm_text' AND collversion IS DISTINCT FROM pg_collation_actual_version(oid)`);
  if (!old) return false;
  const { rows: indexes } = await tx.query<{ name: string }>(
    'SELECT indexrelid::regclass::text AS name FROM pg_index WHERE $1::oid = ANY(indcollation::oid[])', [old.id]);
  for (const { name } of indexes) await tx.query(`REINDEX INDEX ${name}`);
  await tx.query('ALTER COLLATION crm_text REFRESH VERSION');
  return true;
}

export async function migratePlatform(db: Database): Promise<string[]> {
  return migrate(db, await readMigrations(PLATFORM_MIGRATIONS, 'platform'));
}

/** Splits on `;`, leaving quoted text, `$tag$` bodies and comments whole: a prepared query holds one statement only. */
export function splitStatements(sql: string): string[] {
  const parts: string[] = [];
  let start = 0;
  const token = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\w*)\$[\s\S]*?\$\1\$|;/g;
  for (const match of sql.matchAll(token)) {
    if (match[0] !== ';') continue;
    parts.push(sql.slice(start, match.index));
    start = match.index + 1;
  }
  parts.push(sql.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim() !== '');
}
