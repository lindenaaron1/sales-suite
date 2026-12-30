// Tries the built server the way it runs in the finished program: a copy outside this folder, without any packages, on a database of its own.
// Needs `npm run build:server` first, and TEST_DATABASE_URL with a PostgreSQL 16 where databases may be made.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const admin = process.env.TEST_DATABASE_URL;
if (!admin) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL 16 for tests.');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.TEST_PORT ?? 4638);
const BASE = `http://127.0.0.1:${PORT}`;
const name = `sales_try_${process.pid}`;

const onAdmin = async (sql) => {
  const client = new pg.Client({ connectionString: admin });
  await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
};
const url = new URL(admin);
url.pathname = `/${name}`;

// A person's name can have a space and an accent in it, and with it every path.
const folder = mkdtempSync(join(tmpdir(), 'Sales Süite '));
const dataFolder = join(folder, 'data');
cpSync(join(root, 'dist', 'server'), join(folder, 'server'), { recursive: true });

function start(...words) {
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const child = spawn(process.execPath, [join(folder, 'server', 'server.mjs'), ...words], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...(PATH && { PATH }), ...(SystemRoot && { SystemRoot, TEMP, TMP }), DATABASE_URL: url.href, DATA_FOLDER: dataFolder, PORT: String(PORT), DESKTOP_TOKEN: 'made-up-token' },
  });
  const run = { child, out: '', ended: new Promise((done) => child.once('exit', (code, signal) => done(code ?? signal))) };
  child.stdout.on('data', (d) => { run.out += d; });
  child.stderr.on('data', (d) => { run.out += d; });
  return run;
}

async function ready(run) {
  for (let i = 0; i < 600; i++) {
    if (run.child.exitCode !== null) break;
    const answer = await fetch(`${BASE}/api/health`).catch(() => null);
    if (answer?.ok) return answer.json();
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`The server did not get ready:\n${run.out}`);
}

const call = async (method, path, body) => {
  const answer = await fetch(`${BASE}/api/crm${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  assert.equal(answer.status, 200, `${method} ${path}: ${answer.status}`);
  return answer.json();
};
/** `fetch` doesn't let anybody set these two headers. */
const statusWith = (headers) => new Promise((done, failed) => { request(`${BASE}/api/health`, { headers }, (r) => { r.resume(); done(r.statusCode); }).on('error', failed).end(); });

let run;
await onAdmin(`CREATE DATABASE ${name}`);
try {
  let from = Date.now();
  run = start();
  const health = await ready(run);
  console.log(`First start: ${Date.now() - from} ms, version ${health.version}`);
  assert.deepEqual([health.ok, health.app], [true, 'sales-suite']);

  assert.equal(await statusWith({ host: 'evil.example.com' }), 403);
  assert.equal(await statusWith({ origin: 'http://evil.example.com' }), 403);
  assert.equal(await statusWith({ host: `localhost:${PORT}`, origin: `http://localhost:${PORT}` }), 200);
  const licences = await (await fetch(`${BASE}/assets/licences.txt`)).text();
  assert.match(licences, /fastify/);

  const { records } = await call('POST', '/lists/Lead/AllLeads/query', {});
  assert.deepEqual(records.map((r) => r.values.Name), ['TEST LEAD (delete me)']);
  const account = await call('POST', '/records/Account', { values: { Name: 'Made-up Account' } });
  await call('DELETE', '/sample-data');
  await call('PUT', '/ai/plan', { text: 'A made-up plan' });
  const form = new FormData();
  form.set('recordId', account.id);
  form.set('file', new Blob(['Hello']), 'hello.txt');
  const added = await fetch(`${BASE}/api/crm/files`, { method: 'POST', body: form });
  assert.equal(added.status, 200, await added.clone().text());
  const report = await call('GET', '/reports/Pipeline_by_Stage');
  assert.equal(report.rowCount, 0);

  const refused = await fetch(`${BASE}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': 'wrong' } });
  assert.equal(refused.status, 403);
  const stopping = await fetch(`${BASE}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': 'made-up-token' } });
  assert.equal(stopping.status, 202);
  assert.equal(await run.ended, 0, `Ended badly:\n${run.out}`);
  assert.ok(existsSync(join(dataFolder, 'field-key')));

  from = Date.now();
  run = start();
  await ready(run);
  console.log(`Second start: ${Date.now() - from} ms`);
  assert.equal((await call('GET', `/records/Account/${account.id}`)).values.Name, 'Made-up Account');
  assert.deepEqual(await call('GET', '/sample-data'), { there: false });
  assert.equal((await call('GET', '/ai/plan')).text, 'A made-up plan');
  const files = await call('GET', `/files?recordId=${account.id}`);
  assert.equal(files.length, 1);
  assert.equal(await (await fetch(`${BASE}/api/crm/files/${files[0].id}/content`)).text(), 'Hello');
  assert.deepEqual((await call('POST', '/lists/Lead/AllLeads/query', {})).records, []);

  // The backup, made while the server runs.
  const command = async (...words) => { const one = start(...words); return [await one.ended, one.out]; };
  const file = join(folder, 'Köpie 1.zip');
  const [made, said] = await command('backup', file);
  assert.equal(made, 0, said);
  assert.match(said, /The backup is ready/);
  assert.match((await command('backup', file))[1], /is there already/);
  const [good, about] = await command('check', file);
  assert.equal(good, 0, about);
  assert.match(about, /This backup is whole/);
  assert.match((await command('restore', file))[1], /Sales Suite is running with this data/);
  assert.equal((await command('bakcup', file))[0], 2);
  await call('PATCH', `/records/Account/${account.id}`, { values: { Name: 'Changed after the backup' } });
  for (const line of run.out.trim().split('\n')) JSON.parse(line);
  await fetch(`${BASE}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': 'made-up-token' } });
  assert.equal(await run.ended, 0, `Ended badly:\n${run.out}`);

  from = Date.now();
  const [restored, words] = await command('restore', file);
  assert.equal(restored, 0, words);
  console.log(`Restore: ${Date.now() - from} ms`);
  rmSync(file);
  run = start();
  await ready(run);
  assert.equal((await call('GET', `/records/Account/${account.id}`)).values.Name, 'Made-up Account');
  assert.equal(await (await fetch(`${BASE}/api/crm/files/${files[0].id}/content`)).text(), 'Hello');
  assert.deepEqual(readdirSync(dataFolder).sort(), ['field-key', 'files']);
  assert.deepEqual(readdirSync(folder).sort(), ['data', 'server']);
  console.log('The built server works.');
} finally {
  if (run && run.child.exitCode === null) { run.child.kill(); await run.ended; }
  await onAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  rmSync(folder, { recursive: true, force: true });
}
