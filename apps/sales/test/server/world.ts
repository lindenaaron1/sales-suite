import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { RecordValues } from '@sales-suite/platform';
import { createTestDatabase, type ClosableDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import type { SeedFile } from '../../src/seed/index.js';
import { closeCore, createCore, fillIn, type Core, type CoreOptions } from '../../src/server/core/core.js';
import { memoryStorage } from '../../src/server/files/storage.js';
import { createApp, type AppOptions, type LogLine } from '../../src/server/http/app.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { watched } from './watched-db.js';

export interface Answer<T = any> { readonly status: number; readonly body: T; readonly headers: Record<string, unknown>; readonly bytes: Buffer }

export interface ServerWorld {
  readonly core: Core;
  readonly app: FastifyInstance;
  readonly log: LogLine[];
  readonly clock: { now: Date };
  /** The id of the owner's User record. */
  readonly me: string;
  call<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer<T>>;
  /** The same request, made by an AI program. */
  ai<T = any>(method: string, path: string, body?: unknown): Promise<Answer<T>>;
  upload(path: string, fileName: string, bytes: Buffer, fields?: Record<string, string>, contentType?: string, headers?: Record<string, string>): Promise<Answer>;
  /** The id of a made-up lead, in the order they were made. */
  lead(skip?: number): Promise<string>;
  close(): Promise<void>;
}

/** A Monday at 11:00 in the time zone of the person in these tests. */
export const MONDAY = new Date('2026-12-21T17:00:00Z');
export const PORT = 4620;
const HOST = `127.0.0.1:${PORT}`;
/** What a browser says by itself with a request of a page of the program: the origin only when something changes. */
export const fromPage = (method: string): Record<string, string> => ({ 'sec-fetch-site': 'same-origin', ...(method !== 'GET' && { origin: `http://${HOST}` }) });

export interface WorldOptions {
  /** How many made-up leads; without it none, and only what comes with the program is there. */
  readonly leads?: number;
  /** One that is there, such as another world's; nothing made up is added to it. */
  readonly db?: ClosableDatabase;
  readonly seed?: readonly SeedFile[];
  readonly app?: Partial<AppOptions>;
  readonly core?: Partial<CoreOptions>;
  /** The office is joined to the app before it answers, as the start of the real program does it. */
  readonly office?: boolean;
}

export async function serverWorld({ leads = 0, db: given, seed, app: more, core: options, office = false }: WorldOptions = {}): Promise<ServerWorld> {
  const clock = { now: MONDAY };
  const log: LogLine[] = [];
  const db = given ?? watched(await createTestDatabase());
  const core = await createCore({
    db, storage: memoryStorage(), dataFiles: localFileStore(join(tmpdir(), `sales-test-${randomUUID()}`)), encryptionKey: Buffer.alloc(32, 7), clock: () => clock.now, designCheckMs: 0,
    failed: (what, error) => log.push({ level: 'error', what, why: error instanceof Error ? error.message : String(error) }), ...options,
  });
  await fillIn(core, seed);
  const { id: me } = await core.users.owner(db);
  if (!given) {
    await core.platform.records.update(core.systemContext(), 'User', me, { TimeZoneSidKey: 'America/Chicago' });
    await core.users.owner(db);
    if (leads > 0) await addMadeUpLeads(core, me, leads);
  }
  const app = createApp({ core, routes: allRoutes(core, null), port: PORT, log: (line) => log.push(line), ...more });
  if (office) core.office.attach(app);
  await app.ready();

  const send = async (method: string, path: string, payload: Buffer | string | undefined, contentType: string, headers: Record<string, string> = {}): Promise<Answer> => {
    const answer = await app.inject({
      method: method as 'GET', url: path.startsWith('/api/') ? path : `/api/crm${path}`, headers: { host: HOST, ...(payload !== undefined && { 'content-type': contentType }), ...headers }, ...(payload !== undefined && { payload }),
    });
    const json = String(answer.headers['content-type'] ?? '').startsWith('application/json');
    return { status: answer.statusCode, body: json ? answer.json() : answer.body, headers: answer.headers, bytes: answer.rawPayload };
  };
  const call: ServerWorld['call'] = (method, path, body, headers) => send(method, path, body === undefined ? undefined : JSON.stringify(body), 'application/json', headers);
  return {
    core, app, log, clock, me, call,
    ai: (method, path, body) => call(method, path, body, { 'x-ai': '1', 'x-ai-client': 'Test Client' }),
    upload(path, fileName, bytes, fields = {}, contentType = 'text/plain', headers = {}) {
      const line = '----made-up-boundary';
      const parts = Object.entries(fields).map(([name, value]) => Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
      const file = [Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`), bytes, Buffer.from(`\r\n--${line}--\r\n`)];
      return send('POST', path, Buffer.concat([...parts, ...file]), `multipart/form-data; boundary=${line}`, headers);
    },
    async lead(skip = 0) {
      const { records } = await core.platform.records.query(core.systemContext(), {
        object: 'Lead', fields: ['Id'], filters: [{ field: 'LeadSource', operator: 'equals', value: 'Other' }, { field: 'IsConverted', operator: 'equals', value: false }], sort: [{ field: 'NumberOfEmployees', direction: 'asc' }], limit: 1, offset: skip,
      });
      return records[0]!.id;
    },
    async close() {
      await app.close();
      await closeCore(core);
    },
  };
}

const FIRST = ['Adrian', 'Blair', 'Casey', 'Devon', 'Ellis', 'Finley', 'Gray', 'Harper', 'Indigo', 'Jules', 'Kerry', 'Logan'];
const LAST = ['Ashdown', 'Birchwood', 'Coldwater', 'Dunmore', 'Elmhurst', 'Fairlane', 'Glenwood', 'Hartwell', 'Ironside', 'Jarrow', 'Kingsley', 'Larkspur'];
const KIND = ['Widgets LLC', 'Dental Group', 'Machine Works Inc', 'Roofing Co', 'Bakery LLC', 'Design Studio', 'Logistics Inc', 'Veterinary Clinic'];

/** `Number of employees` is 1, 2, 3 …, so that a test can name one. */
async function addMadeUpLeads(core: Core, owner: string, howMany: number): Promise<void> {
  const saved = await core.platform.records.saveMany(core.systemContext('migration'), 'Lead', Array.from({ length: howMany }, (_, i): { readonly values: RecordValues } => ({
    values: {
      FirstName: FIRST[i % FIRST.length]!, LastName: LAST[(i * 5) % LAST.length]!, Company: `${LAST[(i * 7) % LAST.length]} ${KIND[i % KIND.length]} ${i + 1}`, Title: 'Office Manager', Email: `lead${i + 1}@example.com`,
      Phone: `(555) 555-01${String(i % 100).padStart(2, '0')}`, City: 'Springfield', State: 'IL', PostalCode: `000${String(i % 100).padStart(2, '0')}`, Street: `${100 + i} Example Street`, Status: 'New', LeadSource: 'Other', NumberOfEmployees: i + 1, OwnerId: owner,
    },
  })), { allOrNone: true });
  const wrong = saved.find((r) => !r.ok);
  if (wrong && !wrong.ok) throw new Error(`A made-up lead was refused: ${wrong.errors[0]?.message}`);
}

export async function until<T>(look: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await look();
    if (good(value)) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('It did not happen in time.');
}
