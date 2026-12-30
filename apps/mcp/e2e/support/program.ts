// The program the end-to-end tests talk to: the built server on a new, empty database, or one that already runs (APP_URL).
// TEST_PROGRAM: another one, new for each file of tests, and with the command that this one gives an AI. Either the installed
// program (its .exe or .app), or "docker" for the containers of compose.yaml. Both keep to one address, so they need
// --maxWorkers=1, and nothing else may be open there.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { newData, openProgram, programUrl, removeData } from '../../../../desktop/test/plain.ts';

export const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SERVER = process.env['SALES_SERVER_FILE'] ?? join(ROOT, 'dist', 'server', 'server.mjs');
const WEB = process.env['SALES_WEB_FOLDER'] ?? join(ROOT, 'dist', 'web');
const POSTGRES = process.env['MCP_TEST_POSTGRES'] ?? 'postgres://postgres:postgres@127.0.0.1:55483/postgres';
const TOKEN = 'made-up-token';

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type Mode = 'off' | 'build' | 'records';
export interface Answer<T> { readonly status: number; readonly body: T }

/** What a test needs of the program, however it was started. */
export interface Program {
  readonly url: string;
  /** A request the way the pages make it: without the mark of an AI. */
  readonly call: <T = any>(method: string, path: string, body?: unknown) => Promise<Answer<T>>;
  readonly setMode: (mode: Mode) => Promise<void>;
  readonly stop: () => Promise<void>;
}

const calls = (url: string): Pick<Program, 'call' | 'setMode'> => {
  const call = async <T>(method: string, path: string, body?: unknown): Promise<Answer<T>> => {
    // What a browser says by itself: that the page asks its own site, and the origin when something changes. The switch of the AI connection and the bell ask for it.
    const answer = await fetch(`${url}/api/crm${path}`, { method, headers: { 'sec-fetch-site': 'same-origin', ...(method !== 'GET' && { origin: url }), ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const text = await answer.text();
    return { status: answer.status, body: (text ? JSON.parse(text) : null) as T };
  };
  return {
    call,
    setMode: async (mode) => {
      const { status, body } = await call('PUT', '/ai', { mode });
      if (status !== 200) throw new Error(`The mode could not be set: ${JSON.stringify(body)}`);
    },
  };
};

export const freePort = (): Promise<number> => new Promise((done, failed) => {
  const server = createServer();
  server.once('error', failed).listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close(() => (address && typeof address === 'object' ? done(address.port) : failed(new Error('No free port.'))));
  });
});

const onAdmin = async (sql: string): Promise<void> => {
  const client = new pg.Client({ connectionString: POSTGRES });
  await client.connect();
  try { await client.query(sql); } finally { await client.end(); }
};

/** What an AI program starts for the program of TEST_PROGRAM, once that is open. */
export let ownCommand: readonly string[] | null = null;

/** The installed program on a data folder of its own. Its command is the one that its page "AI connection" shows. */
async function startInstalled(file: string): Promise<Program> {
  const folder = newData();
  let open: Awaited<ReturnType<typeof openProgram>> | undefined;
  const stop = async (): Promise<void> => { await open?.quit(); removeData(folder); };
  try {
    open = await openProgram(file, folder);
    const { body } = await calls(programUrl).call<{ readonly command: { readonly node: string; readonly script: string } | null }>('GET', '/ai');
    if (!body.command) throw new Error('The installed program does not say how an AI is connected.');
    ownCommand = [body.command.node, body.command.script];
    return { url: programUrl, ...calls(programUrl), stop };
  } catch (error) { await stop(); throw error; }
}

/** The containers, as compose.yaml makes them from the image that is there, on volumes that go away with them. */
async function startContainers(): Promise<Program> {
  if (await fetch(`${programUrl}/api/health`).then(() => true, () => false)) throw new Error(`Something answers at ${programUrl} already. Close it first.`);
  const taken = execFileSync('docker', ['ps', '--all', '--quiet', '--filter', 'name=^/sales-suite$'], { encoding: 'utf8' }).trim();
  if (taken) throw new Error('There is a container "sales-suite" already. The tests touch only their own.');
  const compose = (...args: readonly string[]): void => { execFileSync('docker', ['compose', '--project-name', 'sales-suite-ai-test', '--file', join(ROOT, 'compose.yaml'), ...args], { stdio: 'pipe', timeout: 1_200_000 }); };
  const stop = (): Promise<void> => { compose('down', '--volumes'); return Promise.resolve(); };
  try {
    compose('up', '--detach');
    for (let i = 0; i < 600; i++) {
      const health = await fetch(`${programUrl}/api/health`).catch(() => null);
      if (health?.ok) {
        ownCommand = ['docker', 'exec', '-i', 'sales-suite', 'node', '/app/mcp.mjs'];
        return { url: programUrl, ...calls(programUrl), stop };
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('The containers did not get ready.');
  } catch (error) { await stop(); throw error; }
}

let made = 0;
/** Starts the program on a database of its own, or uses the one at APP_URL. That one has to be a new installation for each file of tests, because each builds from nothing. */
export async function startProgram(): Promise<Program> {
  const running = process.env['APP_URL'];
  if (running) return { url: running, ...calls(running), stop: () => Promise.resolve() };
  const other = process.env['TEST_PROGRAM'];
  if (other) return other === 'docker' ? startContainers() : startInstalled(other);
  if (!existsSync(SERVER)) throw new Error('Run "npm run build" first: dist/server is missing.');
  const database = `sales_mcp_${process.pid}_${Date.now()}_${++made}`;
  await onAdmin(`CREATE DATABASE ${database}`);
  const folder = mkdtempSync(join(tmpdir(), 'sales-mcp-'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const own = new URL(POSTGRES);
  own.pathname = `/${database}`;
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const child: ChildProcess = spawn(process.execPath, [SERVER], {
    cwd: folder, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...(PATH && { PATH }), ...(SystemRoot && { SystemRoot }), ...(TEMP && { TEMP }), ...(TMP && { TMP }), DATABASE_URL: own.href, DATA_FOLDER: folder, PORT: String(port), DESKTOP_TOKEN: TOKEN, ...(existsSync(WEB) && { WEB_FOLDER: WEB }) },
  });
  let out = '';
  child.stdout?.on('data', (d) => { out += d; if (process.env['SHOW_PROGRAM']) process.stderr.write(d); });
  child.stderr?.on('data', (d) => { out += d; if (process.env['SHOW_PROGRAM']) process.stderr.write(d); });
  const ended = new Promise<void>((done) => child.once('exit', () => done()));
  const stop = async (): Promise<void> => {
    await fetch(`${url}/api/shutdown`, { method: 'POST', headers: { 'x-desktop-token': TOKEN } }).catch(() => undefined);
    const late = setTimeout(() => child.kill(), 15_000);
    await ended;
    clearTimeout(late);
    await onAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  for (let i = 0; i < 600 && child.exitCode === null; i++) {
    const health = await fetch(`${url}/api/health`).catch(() => null);
    if (health?.ok) return { url, ...calls(url), stop };
    await new Promise((r) => setTimeout(r, 200));
  }
  await stop();
  throw new Error(`The program did not get ready:\n${out}`);
}
