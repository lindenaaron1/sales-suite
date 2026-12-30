import { createHash } from 'node:crypto';
import type { DashboardResult } from '../api.js';
import type { Db, Design, UserContext } from '../contracts.js';
import { readMigrations, resourceFolder, type Migration } from '../db/migrate.js';

export function reportMigrations(): Promise<Migration[]> {
  return readMigrations(resourceFolder(import.meta.url, './migrations', 'migrations/reports'), 'reports');
}

/** Results nobody looked at for this long are dropped; the next look works them out again. */
const KEEP_DAYS = 30;

/** Raise it when reports count other records than before, so that numbers kept until then are not shown any more. */
const COUNTED = 2;

/** Everything that changes the numbers: whose they are, what that person's role may see, the filters chosen, the reports they can't open and the fields that are hidden from them. */
export function resultKey(dashboard: Design, user: UserContext, filters: readonly (number | null)[], closed: readonly string[], reach = '', hidden: readonly string[] = []): string {
  return createHash('sha256').update(JSON.stringify([COUNTED, dashboard.id, user.id, user.role, user.timeZone, filters, ...(closed.length > 0 ? [closed] : []), ...(reach === '' ? [] : [{ reach }]), ...(hidden.length > 0 ? [{ hidden }] : [])])).digest('hex');
}

export interface StoredResult {
  readonly components: DashboardResult['components'];
  readonly asOf: string;
}

/** Null when there is none, or when the dashboard was changed since. */
export async function storedResult(db: Db, key: string, version: number): Promise<StoredResult | null> {
  const { rows } = await db.query<{ result: DashboardResult['components']; as_of: string }>('SELECT result, as_of FROM crm_dashboard_results WHERE key = $1 AND version = $2', [key, version]);
  const row = rows[0];
  return row ? { components: row.result, asOf: new Date(row.as_of).toISOString() } : null;
}

export async function storeResult(db: Db, key: string, dashboard: Design, { components, asOf }: StoredResult): Promise<void> {
  await db.query(
    `INSERT INTO crm_dashboard_results (key, dashboard, version, result, as_of) VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)
     ON CONFLICT (key) DO UPDATE SET version = EXCLUDED.version, result = EXCLUDED.result, as_of = EXCLUDED.as_of`,
    [key, dashboard.name, dashboard.version, JSON.stringify(components), asOf]);
  await db.query('DELETE FROM crm_dashboard_results WHERE as_of < $1::timestamptz', [new Date(Date.parse(asOf) - KEEP_DAYS * 86_400_000).toISOString()]);
}
