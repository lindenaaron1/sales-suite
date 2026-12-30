import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { databaseOf, newData, openProgram, programUrl, removeData, type OpenProgram } from '../../../desktop/test/plain';

const REPO = path.resolve(import.meta.dirname, '../../..');
const BUILT = path.join(REPO, 'dist/server/server.mjs');
const FROM_SOURCE = path.join(REPO, 'apps/sales/src/main.ts');
const PROGRAM: readonly string[] = existsSync(BUILT) ? [BUILT] : ['--import', 'tsx', FROM_SOURCE];
export const WEB = path.join(REPO, 'dist/web');

/**
 * TEST_PROGRAM: the installed program (its .exe or .app) instead of the built server. Each test then opens it on a data folder
 * of its own, with the Node.js and the database that came along, and uses its pages in the browser of the tests.
 */
export const INSTALLED = process.env['TEST_PROGRAM'] || null;

/** A PostgreSQL server on this computer; every test gets a database of its own there, which is dropped again. */
function postgres(): URL {
  const address = process.env['CRM_TEST_POSTGRES'];
  if (!address) throw new Error('The browser tests need a PostgreSQL server on this computer. Name it, for example: CRM_TEST_POSTGRES=postgres://postgres:postgres@localhost:5432/postgres');
  const url = new URL(address);
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('CRM_TEST_POSTGRES has to name a server on this computer.');
  return url;
}
async function sql(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: postgres().href });
  await client.connect();
  try { await client.query(text); } finally { await client.end(); }
}

/** What an installation keeps: its database and its data folder. The installed program has its database in that folder. */
export interface Installation { readonly database: string; readonly folder: string }

export async function newInstallation(from?: Installation): Promise<Installation> {
  if (INSTALLED) return { database: '', folder: newData(from?.folder) };
  const database = `sales_browser_test_${randomBytes(6).toString('hex')}`;
  await sql(`CREATE DATABASE ${database} TEMPLATE ${from?.database ?? 'template0'}`);
  const folder = mkdtempSync(path.join(tmpdir(), 'sales-suite-test-'));
  if (from && existsSync(from.folder)) cpSync(from.folder, folder, { recursive: true });
  mkdirSync(folder, { recursive: true });
  return { database, folder };
}
export async function removeInstallation({ database, folder }: Installation): Promise<void> {
  if (INSTALLED) { removeData(folder); return; }
  await sql(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

export interface Answer { readonly status: number; readonly data: unknown }

/** The real program, as `npm start` runs it, or the installed one. */
export class Program {
  private child: ChildProcess | null = null;
  private window: OpenProgram | null = null;
  private said = '';
  private readonly token = randomBytes(16).toString('hex');
  private constructor(readonly installation: Installation, readonly port: number, private readonly env: Readonly<Record<string, string>>) {}

  static async start(installation: Installation, env: Readonly<Record<string, string>> = {}): Promise<Program> {
    const program = new Program(installation, INSTALLED ? Number(new URL(programUrl).port) : await freePort(), env);
    await program.run();
    return program;
  }

  private get settings(): NodeJS.ProcessEnv {
    const address = postgres();
    address.pathname = `/${this.installation.database}`;
    return { ...process.env, NODE_OPTIONS: '', DATABASE_URL: address.href, DATA_FOLDER: this.installation.folder, WEB_FOLDER: WEB, HOST: '127.0.0.1', PORT: String(this.port), DESKTOP_TOKEN: this.token, ...this.env };
  }
  /** Runs one of the program's commands beside it, as somebody at the server would, and gives what it says. */
  command(...words: readonly string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(process.execPath, [...PROGRAM, ...words], { cwd: REPO, env: this.settings, timeout: 60_000 }, (error, out, complaint) => { if (error) reject(new Error(`${words.join(' ')}: ${complaint || error.message}`)); else resolve(out.trim()); });
    });
  }

  get url(): string { return `http://127.0.0.1:${this.port}`; }

  async run(): Promise<void> {
    if (INSTALLED) { this.window = await openProgram(INSTALLED, this.installation.folder); return; }
    this.said = '';
    const child = spawn(process.execPath, PROGRAM, { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'], env: this.settings });
    this.child = child;
    const keep = (text: Buffer): void => { this.said = (this.said + text.toString()).slice(-20_000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const until = Date.now() + 90_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`The program stopped at its start:\n${this.said}`);
      if (await fetch(`${this.url}/api/health`).then((r) => r.ok, () => false)) return;
      if (Date.now() > until) throw new Error(`The program did not start:\n${this.said}`);
      await new Promise((r) => { setTimeout(r, 60); });
    }
  }

  async stop(): Promise<void> {
    if (this.window) { const { window } = this; this.window = null; await window.quit(); return; }
    const { child } = this;
    if (!child || child.exitCode !== null) return;
    const gone = new Promise<void>((resolve) => { child.once('exit', () => resolve()); });
    await fetch(`${this.url}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': this.token } }).catch(() => undefined);
    const late = setTimeout(() => child.kill(), 10_000);
    await gone;
    clearTimeout(late);
    this.child = null;
  }

  /** What the program wrote to its log. */
  get log(): string { return this.said; }

  async ask(method: string, route: string, body?: unknown, headers: Readonly<Record<string, string>> = {}): Promise<Answer> {
    const res = await fetch(`${this.url}/api/crm${route}`, { method, headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const text = await res.text();
    let data: unknown = text;
    try { data = text === '' ? null : JSON.parse(text); } catch { /* a file */ }
    return { status: res.status, data };
  }
  /** Asks, and stops the test when the program refuses. */
  async call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const { status, data } = await this.ask(method, route, body);
    if (status >= 400) throw new Error(`${method} ${route}: ${status} ${JSON.stringify(data)}`);
    return data as T;
  }
}

/** For what no page can do, such as locking a design. */
export async function inDatabase({ database, folder }: Installation, text: string, values: readonly unknown[] = []): Promise<void> {
  const address = INSTALLED ? new URL(databaseOf(folder)) : postgres();
  if (!INSTALLED) address.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: address.href });
  await client.connect();
  try { await client.query(text, [...values]); } finally { await client.end(); }
}
