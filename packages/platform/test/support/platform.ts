import { vi } from 'vitest';
import type { RecordValues, RunContext, UserContext } from '../../src/contracts.js';
import { createTestDatabase, migratePlatform, type ClosableDatabase } from '../../src/db/index.js';
import type { SeedDesign } from '../../src/design-store/index.js';
import { createPlatform, type Platform, type PlatformOptions } from '../../src/platform.js';
import { CRM } from './crm.js';

export { CRM, field, lead, object, picklist } from './crm.js';

// Several suites start a database at the same time, which is slow on a busy machine.
vi.setConfig({ hookTimeout: 60_000, testTimeout: 30_000 });

export const OWNER = '005000000000000AAA';
export const MEMBER = '005000000000000BBB';

export function person(id = OWNER, role = 'owner', values: RecordValues = {}): UserContext {
  return { id, role, timeZone: 'America/Chicago', values: { Id: id, ...values } };
}

/** Monday, December 21, 2026, 11:00 AM Central. */
export const NOW = new Date('2026-12-21T17:00:00.000Z');

export interface TestPlatform extends Platform {
  readonly db: ClosableDatabase;
  readonly clock: { now: Date };
  ctx(source?: RunContext['source'], user?: UserContext): RunContext;
}

export async function testPlatform(designs: readonly SeedDesign[] = CRM, options: Partial<PlatformOptions> = {}): Promise<TestPlatform> {
  const db = await createTestDatabase();
  await migratePlatform(db);
  const clock = { now: NOW };
  const platform = createPlatform({ db, designCheckMs: 0, clock: () => clock.now, encryptionKey: Buffer.alloc(32, 7), ...options });
  const ctx = (source: RunContext['source'] = 'page', user = person()) => platform.context(user, source);
  await platform.designs.seed(ctx('migration'), designs, { existing: 'keep' });
  await platform.records.saveMany(ctx('migration'), 'User', [
    { values: { Id: OWNER, FirstName: 'Olive', LastName: 'Owner', Email: 'olive@example.com' } },
    { values: { Id: MEMBER, FirstName: 'Carl', LastName: 'Member', Email: 'carl@example.com' } },
  ], { allowAuditFields: true });
  return { ...platform, db, clock, ctx };
}
