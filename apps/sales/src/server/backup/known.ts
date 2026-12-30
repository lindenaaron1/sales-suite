import { createHash } from 'node:crypto';
import { PLATFORM_MIGRATIONS, readMigrations, type Migration } from '@sales-suite/platform/db';
import { salesMigrations } from '../core/migrations.js';

/** Every numbered file of this program, in the order they are applied in. */
export const allMigrations = async (): Promise<readonly Migration[]> => [...await readMigrations(PLATFORM_MIGRATIONS, 'platform'), ...await salesMigrations()];

/** The name of each file with its checksum, as the database keeps them. */
export const knownMigrations = async (): Promise<ReadonlyMap<string, string>> => new Map((await allMigrations()).map((m) => [m.name, createHash('sha256').update(m.sql).digest('hex')]));

/** The tables that those files make. One that somebody added by hand beside them would have no place in a new installation. */
export async function knownTables(): Promise<ReadonlySet<string>> {
  const made = (await allMigrations()).flatMap(({ sql }) => [...sql.matchAll(/^\s*CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?/gim)].map((m) => m[1]!.toLowerCase()));
  return new Set(['crm_migrations', ...made]);
}
