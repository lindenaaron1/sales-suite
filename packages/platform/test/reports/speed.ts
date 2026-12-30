/**
 * Measures reports over made-up leads, half of them with one or two tasks. Not part of the test suite. From the repository's root:
 *
 *   npx tsx packages/platform/test/reports/speed.ts [leads=100000]
 *
 * In memory (PGlite), or in a new database, dropped at the end, of the server on this computer that TEST_DATABASE_URL names:
 *
 *   docker run -d --rm --name report-speed -e POSTGRES_PASSWORD=test -p 127.0.0.1:55497:5432 postgres:16
 *   TEST_DATABASE_URL=postgresql://postgres:test@127.0.0.1:55497/postgres npx tsx packages/platform/test/reports/speed.ts
 *   docker stop report-speed
 */
import { performance } from 'node:perf_hooks';
import type { JsonObject, RecordValues, UserContext } from '../../src/contracts.js';
import { createTestDatabase, migrate, migratePlatform, NO_TEST_POSTGRES } from '../../src/db/index.js';
import { createPlatform } from '../../src/platform.js';
import { createReportEngine, reportMigrations } from '../../src/reports/index.js';
import { CRM } from '../support/crm.js';

const count = Number(process.argv[2] ?? 100_000);
const db = await createTestDatabase();
const owner: UserContext = { id: '005000000000000AAA', role: 'owner', timeZone: 'America/Chicago', values: {} };
const CITIES = ['Ashton', 'Northfield', 'Elton', 'Jasper', 'Milton', 'Luton', 'Windham', 'Gilroy', 'Belmont', 'Plainville'];
const STATUSES = ['New', 'New', 'New', 'New', 'Contacted', 'Won', 'STOP'];

const platform = createPlatform({ db });
const ctx = (source: 'page' | 'migration') => platform.context(owner, source);
await migratePlatform(db);
await migrate(db, await reportMigrations());
await platform.designs.seed(ctx('migration'), CRM, { existing: 'keep' });
await platform.records.saveMany(ctx('migration'), 'User', [{ values: { Id: owner.id, LastName: 'Owner' } }], { allowAuditFields: true });
const madeUp = (i: number): RecordValues => ({
  LastName: `Last${i % 1009}`, Company: `Example Company ${(i * 7919) % count}`, City: CITIES[i % CITIES.length]!, State: 'IL', Status: STATUSES[i % STATUSES.length]!, Ref__c: String(100_000_000 + i),
  Deal_Size__c: i % 11 === 0 ? null : (i * 104_729) % 20_000_000, Fee__c: (i * 31) % 90_000, Attempts__c: i % 5, OwnerId: owner.id, CreatedDate: new Date(Date.UTC(2026, i % 12, 1 + (i % 28), 18)).toISOString(),
});
const saved = await platform.records.saveMany(ctx('migration'), 'Lead', Array.from({ length: count }, (_, i) => ({ values: madeUp(i) })), { allowAuditFields: true });
const tasks = saved.flatMap((r, i) => Array.from({ length: r.ok ? Math.max(0, (i % 4) - 1) : 0 }, (_, k): RecordValues => ({ Subject: `Call ${k + 1}`, Status: 'Completed', WhoId: r.ok ? r.id : null, OwnerId: owner.id })));
await platform.records.saveMany(ctx('migration'), 'Task', tasks.map((values) => ({ values })), { allowAuditFields: true });
await db.query('ANALYZE');

const engine = createReportEngine();
engine.connect(platform);
const FEE: JsonObject[] = [{ field: 'Company' }, { field: 'City' }, { field: 'Fee__c', aggregateTypes: ['Sum', 'Average'] }];
const BUCKET = { developerName: 'Size', masterLabel: 'Size', bucketType: 'number', sourceColumnName: 'Deal_Size__c', values: [{ value: 'Small', sourceValues: [{ to: '1000000' }] }, { value: 'Large', sourceValues: [{ from: '1000000' }] }] };
const REPORTS: readonly (readonly [string, JsonObject])[] = [
  ['Tabular, sorted by Company', { columns: FEE, sortColumn: 'Company' }],
  ['By status with details', { columns: FEE, groupingsDown: [{ field: 'Status' }] }],
  ['By status and city, no details', { columns: FEE, groupingsDown: [{ field: 'Status' }, { field: 'City' }], showDetails: false }],
  ['Matrix: status by month', { columns: FEE, groupingsDown: [{ field: 'Status' }], groupingsAcross: [{ field: 'CreatedDate', dateGranularity: 'Month' }], showDetails: false }],
  ['Largest cities first, with details', { columns: FEE, groupingsDown: [{ field: 'City', sortOrder: 'Desc', sortByName: 'Fee__c', aggregateType: 'Sum', sortType: 'Aggregate' }] }],
  ['By bucket, with a record formula field summed', { columns: [{ field: 'Priority__c', aggregateTypes: ['Sum'] }], buckets: [BUCKET], groupingsDown: [{ field: 'Size' }], showDetails: false }],
  ['Leads without tasks, by owner', { columns: FEE, groupingsDown: [{ field: 'OwnerId' }], crossFilters: [{ operation: 'without', primaryTableColumn: 'Id', relatedTable: 'Task', relatedTableJoinColumn: 'WhoId' }] }],
  ['Leads with a task of an owner by name', { columns: FEE, groupingsDown: [{ field: 'Status' }], crossFilters: [{ operation: 'with', primaryTableColumn: 'Id', relatedTable: 'Task', relatedTableJoinColumn: 'WhoId', criteriaItems: [{ column: 'OwnerId', operator: 'equals', value: 'Owner' }] }] }],
  // The fee of a lead with two tasks counts once; the count of rows needs no such care.
  ['Leads with tasks by status, rows counted', { reportType: 'Lead$Task.WhoId', columns: [{ field: 'Lead$Company' }], groupingsDown: [{ field: 'Lead$Status' }], showDetails: false }],
  ['Leads with tasks by status, fee summed', { reportType: 'Lead$Task.WhoId', columns: [{ field: 'Lead$Fee__c', aggregateTypes: ['Sum', 'Average', 'Median'] }], groupingsDown: [{ field: 'Lead$Status' }], showDetails: false }],
  ['Leads with tasks by city and month, fee summed', { reportType: 'Lead$Task.WhoId', columns: [{ field: 'Lead$Fee__c', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Lead$City' }], groupingsAcross: [{ field: 'Lead$CreatedDate', dateGranularity: 'Month' }], showDetails: false }],
];

async function time(what: string, work: () => Promise<unknown>, runs = 3): Promise<void> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    await work();
    times.push(performance.now() - start);
  }
  console.log(`${what.padEnd(48)} ${times.sort((a, b) => a - b)[Math.floor(runs / 2)]!.toFixed(0).padStart(7)} ms`);
}
console.log(`${count.toLocaleString('en-US')} leads and ${tasks.length.toLocaleString('en-US')} tasks ${NO_TEST_POSTGRES ? 'in memory' : 'in PostgreSQL'}`);
for (const [what, body] of REPORTS) await time(what, () => engine.run(ctx('page'), { body: { reportType: 'Lead', ...body } }));
for (const layout of ['formatted', 'details'] as const) {
  await time(`Export, ${layout}`, async () => {
    const { rows } = await engine.export(ctx('page'), { body: { reportType: 'Lead', columns: FEE, groupingsDown: [{ field: 'Status' }] } }, layout);
    let lines = 0;
    for await (const _ of rows) lines += 1;
    if (lines < count) throw new Error(`${lines} lines only`);
  }, 1);
}
await db.close();
