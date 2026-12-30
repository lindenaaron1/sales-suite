/**
 * Measures the time and the memory of imports and exports of made-up leads, in memory (PGlite) or on a real PostgreSQL.
 * Not part of the test suite. From the repository's root:
 *
 *   npx tsx packages/platform/test/speed/import-export.ts [rows=100000]
 *
 * With SPEED_DATABASE_URL set it uses that database, which must be empty: the tables stay there. PGlite keeps its data
 * in this process, so only the JavaScript memory ("heap") says something there.
 */
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { ImportPlan, ImportView } from '../../src/api.js';
import type { UserContext } from '../../src/contracts.js';
import { createPgDatabase, createPgliteDatabase, migrate, migratePlatform } from '../../src/db/index.js';
import { createImportExport, importExportMigrations, localFileStore, tableFile } from '../../src/import-export/index.js';
import { utf8 } from '../../src/import-export/files/streams.js';
import { createPlatform } from '../../src/platform.js';
import { CRM } from '../support/crm.js';

const count = Number(process.argv[2] ?? 100_000);
const url = process.env['SPEED_DATABASE_URL'];
const db = url ? createPgDatabase({ connectionString: url }) : await createPgliteDatabase();
const owner: UserContext = { id: '005000000000000AAA', role: 'owner', timeZone: 'America/Chicago', values: {} };
const platform = createPlatform({ db });
await migratePlatform(db);
await migrate(db, await importExportMigrations());
await platform.designs.seed(platform.context(owner, 'migration'), CRM, { existing: 'keep' });
await platform.records.saveMany(platform.context(owner, 'migration'), 'User', [{ values: { Id: owner.id, LastName: 'Owner' } }], { allowAuditFields: true });
const files = localFileStore(await mkdtemp(join(tmpdir(), 'speed-')));
const data = createImportExport({ platform, files, userFor: async () => owner, log: console.log });
const ctx = () => platform.context(owner, 'page');

let highest = 0;
setInterval(() => { highest = Math.max(highest, process.memoryUsage().heapUsed); }, 50).unref();

async function time<T>(what: string, work: () => Promise<T>): Promise<T> {
  highest = 0;
  const start = performance.now();
  const result = await work();
  const seconds = (performance.now() - start) / 1000;
  highest = Math.max(highest, process.memoryUsage().heapUsed);
  console.log(`${what.padEnd(44)} ${seconds.toFixed(1).padStart(7)} s ${Math.round(count / seconds).toLocaleString('en-US').padStart(8)} rows a second, heap at most ${Math.round(highest / 1_048_576)} MB`);
  return result;
}

const CITIES = ['Ashton', 'Northfield', 'Elton', 'Jasper', 'Milton'];
const einOf = (i: number): string => `12-${String(1_000_000 + i)}`;

async function* lines(changed: boolean): AsyncGenerator<string> {
  yield 'Ref,Company,Last Name,Phone,City,State/Province,Deal Size,Fee\r\n';
  for (let i = 0; i < count; i++) {
    yield `${einOf(i)},"Example Company ${i}, LLC",Tester ${i % 1009},555-555-01${String(i % 100).padStart(2, '0')},${changed ? '' : CITIES[i % 5]},IL,"$${(i * 104_729) % 20_000_000 + (changed ? 7 : 0)}",${i % 90_000}\r\n`;
  }
}

async function step(id: string, start: () => Promise<ImportView>): Promise<ImportView> {
  await start();
  await data.imports.finished(id);
  return data.imports.get(ctx(), id);
}

async function load(name: string, changed: boolean, more: Partial<ImportPlan>): Promise<string> {
  const { id, columns } = await time(`${name}: upload and read`, () => data.imports.upload(ctx(), { fileName: 'made up.csv', content: utf8(lines(changed)), object: 'Lead' }));
  await data.imports.plan(ctx(), id, { object: 'Lead', mode: 'insert', matchField: null, runAutomations: true, ownerId: null, mapping: columns.map((c) => ({ column: c.name, field: c.suggested })), ...more });
  await time(`${name}: preview`, () => step(id, () => data.imports.preview(ctx(), id)));
  const { counts, message } = await time(`${name}: import`, () => step(id, () => data.imports.run(ctx(), id)));
  console.log(`  ${JSON.stringify(counts)} ${message ?? ''}`);
  return id;
}

await load('Add', false, {});
await db.query('ANALYZE');
const update = await load('Update by Ref', true, { mode: 'update', matchField: 'Ref__c' });
await time('Undo the update', () => step(update, () => data.imports.undo(ctx(), update)));

for (const format of ['csv', 'xlsx'] as const) {
  const { id } = await time(`Export all fields, ${format}`, async () => {
    const started = await data.exports.start(ctx(), { source: { object: 'Lead', spec: { object: 'Lead', fields: [], sort: [{ field: 'Company', direction: 'asc' }] } }, columns: 'all', format });
    await data.exports.finished(started.id);
    return started;
  });
  const { status, bytes } = await data.exports.get(ctx(), id);
  console.log(`  ${status}, ${Math.round((bytes ?? 0) / 1_048_576)} MB`);
}
await time('Full export', async () => { const { id } = await data.exports.startFull(ctx()); await data.exports.finished(id); });

async function* excelRows() {
  for (let i = 0; i < count; i++) yield { cells: [einOf(i), `Example Company ${i}, LLC`, CITIES[i % 5]!, (i * 104_729) % 20_000_000] };
}
const workbook = tableFile({ name: 'Leads', columns: [{ label: 'Ref', type: 'string' }, { label: 'Company', type: 'string' }, { label: 'City', type: 'string' }, { label: 'Deal Size', type: 'currency' }], rows: excelRows() }, 'xlsx', owner.timeZone);
await time('Upload and read an Excel file', () => data.imports.upload(ctx(), { fileName: 'made up.xlsx', content: workbook, object: 'Lead' }));
await db.close();
process.exit(0);
