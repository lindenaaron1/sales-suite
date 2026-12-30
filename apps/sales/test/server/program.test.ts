import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type ClosableDatabase } from '@sales-suite/platform/db';
import type { ChangesView } from '@sales-suite/platform/api';
import { readSeed, type SeedFile } from '../../src/seed/index.js';
import { fillIn, isOlder } from '../../src/server/core/core.js';
import type { LogLine } from '../../src/server/http/app.js';
import { addressIsFree, startServer } from '../../src/server/start.js';
import { PORT, serverWorld, type ServerWorld } from './world.js';

const VERSION = /^\d+\.\d+\.\d+/;

describe('the running program', () => {
  let world: ServerWorld;
  let stops = 0;
  beforeAll(async () => { world = await serverWorld({ app: { shutdown: { token: 'made-up-token', stop: () => { stops += 1; } } } }); }, 180_000);
  afterAll(() => world.close());

  it('says that it is well, and whether something is going on', async () => {
    expect((await world.call('GET', '/api/health')).body).toEqual({ ok: true, app: 'sales-suite', version: expect.stringMatching(VERSION), busy: false, busyText: null });
  });

  it('answers only at its own two addresses', async () => {
    const asked = async (headers: Record<string, string>, path = '/session') => (await world.call('GET', path, undefined, headers)).status;
    for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `LOCALHOST:${PORT}`]) expect(await asked({ host }), host).toBe(200);
    for (const host of ['127.0.0.1', `127.0.0.1:${PORT + 1}`, 'localhost', `evil.example:${PORT}`, `127.0.0.1.evil.example:${PORT}`, `0.0.0.0:${PORT}`]) for (const path of ['/session', '/api/health']) expect(await asked({ host }, path), host).toBe(403);
    for (const origin of [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]) expect(await asked({ origin }), origin).toBe(200);
    for (const origin of ['http://evil.example', `https://127.0.0.1:${PORT}`, `http://localhost:${PORT}.evil.example`, 'null', 'http://localhost']) expect(await asked({ origin }), origin).toBe(403);
    // Also before anything is changed.
    expect((await world.call('DELETE', '/sample-data', undefined, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await world.call('GET', '/sample-data')).body).toEqual({ there: true });
    // A picture on another website sends no origin.
    for (const site of ['cross-site', 'same-site']) {
      for (const path of ['/session', '/api/health', '/api/%63rm/session', '/%61pi/health', '/ap%69/crm/session', '/api/nothing', '/files/1/download']) expect(await asked({ 'sec-fetch-site': site }, path), `${site} ${path}`).toBe(403);
    }
    for (const site of ['same-origin', 'none']) expect(await asked({ 'sec-fetch-site': site }), site).toBe(200);
    // A link in an e-mail opens a page. (There are none in this test, so nothing is at this address.)
    expect((await world.app.inject({ method: 'GET', url: '/app/Sales/Lead', headers: { host: `127.0.0.1:${PORT}`, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(404);
  });

  it('stops only for the one who knows the token', async () => {
    for (const headers of [undefined, { 'x-desktop-token': '' }, { 'x-desktop-token': 'made-up-tokem' }, { 'x-desktop-token': 'made-up-tok\u00e9n' }]) expect((await world.call('POST', '/api/shutdown', undefined, headers)).status).toBe(403);
    expect(stops).toBe(0);
    expect((await world.call('POST', '/api/shutdown', undefined, { 'x-desktop-token': 'made-up-token' })).status).toBe(202);
    await new Promise((done) => setTimeout(done, 50));
    expect(stops).toBe(1);
  });

  it('can be stopped by nobody when it was started without a token', async () => {
    const other = await serverWorld();
    try {
      for (const token of ['', 'undefined', 'made-up-token']) expect((await other.call('POST', '/api/shutdown', undefined, { 'x-desktop-token': token })).status).toBe(403);
    } finally {
      await other.close();
    }
  });

  it('writes no name, address or question into its log', () => {
    expect(world.log.length).toBeGreaterThan(10);
    expect(JSON.stringify(world.log)).not.toMatch(/evil|made-up-token|example/);
  });
});

describe('the sample lead', () => {
  it('is no sample any more once a person has made it a real one, and is then never erased', async () => {
    const world = await serverWorld();
    try {
      const { records } = await world.core.platform.records.query(world.core.systemContext(), { object: 'Lead', fields: ['Id'], limit: 5 });
      const { id } = records[0]!;
      const change = (values: object) => world.call('PATCH', `/records/Lead/${id}`, { values });
      const there = async () => (await world.call('GET', '/sample-data')).body.there;
      expect((await change({ Phone: '555-0101' })).status).toBe(200);
      expect(await there()).toBe(true);
      expect((await change({ Email: 'dana@example.com' })).status).toBe(200);
      expect(await there()).toBe(false);
      await change({ Email: 'test@example.com', LastName: 'Hartwell' });
      expect((await world.call('DELETE', '/sample-data')).body).toEqual({ there: false });
      expect((await world.call('GET', `/records/Lead/${id}`)).body.values.LastName).toBe('Hartwell');
    } finally {
      await world.close();
    }
  });
});

it('a second program at the same address is told so before it touches the data', async () => {
  const first = createServer().listen({ host: '127.0.0.1', port: 0 });
  await once(first, 'listening');
  const { port } = first.address() as AddressInfo;
  await expect(addressIsFree('127.0.0.1', port)).rejects.toMatchObject({ code: 'EADDRINUSE' });
  first.close();
  await once(first, 'close');
  await addressIsFree('127.0.0.1', port);
});

it('a server that finds its address taken stops before it opens its data folder and its database', async () => {
  const first = createServer().listen({ host: '127.0.0.1', port: 0 });
  await once(first, 'listening');
  const { port } = first.address() as AddressInfo;
  const dataFolder = join(tmpdir(), `sales-test-${randomUUID()}`);
  const said: LogLine[] = [];
  try {
    // Nothing answers at the address of this database, so a server that came so far would stop for another reason.
    const settings = { host: '127.0.0.1', port, databaseUrl: 'postgres://nobody@127.0.0.1:1/none', dataFolder, webFolder: dataFolder, backupFolder: null, teamServer: false, desktopToken: null, aiCommand: null };
    await expect(startServer(settings, (line) => said.push(line), () => undefined)).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(existsSync(dataFolder)).toBe(false);
    expect(said.map((line) => line.message)).toEqual(['Starting']);
  } finally {
    first.close();
    await once(first, 'close');
    await rm(dataFolder, { recursive: true, force: true });
  }
});

describe('the changes of designs', () => {
  let world: ServerWorld;
  beforeAll(async () => { world = await serverWorld(); }, 180_000);
  afterAll(() => world.close());
  const ask = async (since?: number): Promise<ChangesView> => (await world.call('GET', `/changes${since === undefined ? '' : `?since=${since}`}`)).body;
  const object = (name: string) => world.call('POST', '/builder/objects', { name: `${name}__c`, label: name, pluralLabel: `${name}s`, nameField: { type: 'Text', label: 'Name' } });

  it('are given at once when there are any after the number, whoever made them', async () => {
    const { version, designs } = await ask();
    expect(designs).toEqual([]);
    await object('Boat');
    await world.ai('POST', '/builder/fields/Boat__c', { name: 'Length__c', label: 'Length', body: { label: 'Length', type: 'Text', length: 20 } });
    const next = await ask(version);
    expect(next.version).toBeGreaterThan(version);
    expect(next.designs).toEqual(expect.arrayContaining([{ kind: 'object', name: 'Boat__c' }, { kind: 'field', name: 'Boat__c.Length__c' }]));
    expect((await ask(0)).designs.length).toBeGreaterThan(100);
  });

  it('are waited for, and the answer comes as soon as something is saved', async () => {
    const { version } = await ask();
    let answered = false;
    const waiting = ask(version).finally(() => { answered = true; });
    await new Promise((done) => setTimeout(done, 600));
    expect(answered).toBe(false);
    await object('Berth');
    expect((await waiting).designs).toContainEqual({ kind: 'object', name: 'Berth__c' });
  });

  it('are no longer waited for once the program stops, or the page is closed', async () => {
    await world.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = world.app.server.address() as AddressInfo;
    const { version } = await ask();
    const page = request({ host: '127.0.0.1', port, path: `/api/crm/changes?since=${version}`, headers: { host: `127.0.0.1:${PORT}` } });
    page.on('error', () => undefined);
    page.end();
    await once(world.app.server, 'request');
    page.destroy();
    const waiting = ask(version);
    world.core.changes.stop();
    expect(await waiting).toEqual({ version, designs: [] });
  });
});

describe('a restart', () => {
  let db: ClosableDatabase;
  /** The database goes on when a server stops. */
  const kept = (): ClosableDatabase => new Proxy(db, {
    get: (of, name) => {
      const value: unknown = Reflect.get(of, name, of);
      return name === 'close' ? async () => undefined : typeof value === 'function' ? value.bind(of) : value;
    },
  });
  const good = async (world: ServerWorld, method: string, path: string, body?: unknown): Promise<any> => {
    // The settings page names itself, as a browser does.
    const answer = await world.call(method, path, body, path === '/ai' ? { origin: `http://127.0.0.1:${PORT}` } : undefined);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 300)}`).toBe(200);
    return answer.body;
  };
  beforeAll(async () => { db = await createTestDatabase(); }, 180_000);
  afterAll(() => db.close());

  it('keeps every record, every design and every setting, and makes the sample lead no second time', async () => {
    const first = await serverWorld({ db: kept() });
    expect(await good(first, 'GET', '/sample-data')).toEqual({ there: true });
    await good(first, 'DELETE', '/sample-data');
    const account = (await good(first, 'POST', '/records/Account', { values: { Name: 'Kept Co' } })).id;
    await good(first, 'POST', '/builder/objects', { name: 'Boat__c', label: 'Boat', pluralLabel: 'Boats', nameField: { type: 'Text', label: 'Boat Name' } });
    const boat = (await good(first, 'POST', '/records/Boat__c', { values: { Name: 'Seagull' } })).id;
    await good(first, 'POST', '/builder/designs', { kind: 'app', name: 'Harbor', label: 'Harbor', body: { label: 'Harbor', tabs: ['Boat__c'], icon: 'utility:package', color: '#8A4B08' } });
    await good(first, 'PUT', '/ai', { mode: 'off' });
    await good(first, 'PUT', '/ai/plan', { text: 'A plan' });
    await good(first, 'PUT', '/time-zone', { timeZone: 'Europe/Vienna', chosen: true });
    const text = await good(first, 'GET', '/builder/designs/text/Button_Edit');
    await good(first, 'PUT', '/builder/designs/text/Button_Edit', { label: text.label, body: { ...text.body, value: 'Change' }, baseVersion: text.version });
    await good(first, 'DELETE', '/builder/designs/listView/Opportunity.ClosingThisMonth');
    await first.close();

    const second = await serverWorld({ db: kept() });
    expect(await good(second, 'GET', '/sample-data')).toEqual({ there: false });
    expect((await good(second, 'POST', '/query', { object: 'Lead', fields: ['Id'], withTotal: true })).total).toBe(0);
    expect((await good(second, 'GET', `/records/Account/${account}`)).values.Name).toBe('Kept Co');
    expect((await good(second, 'GET', `/records/Boat__c/${boat}`)).values.Name).toBe('Seagull');
    expect(await good(second, 'GET', '/apps/own')).toMatchObject([{ name: 'Harbor', icon: 'utility:package', color: '#8A4B08' }]);
    expect(await good(second, 'GET', '/ai')).toMatchObject({ mode: 'off' });
    expect(await good(second, 'GET', '/ai/plan')).toEqual({ text: 'A plan' });
    const session = await good(second, 'GET', '/session');
    expect([session.user.id, session.labels.Button_Edit]).toEqual([first.me, 'Change']);
    expect((await second.core.users.owner(second.core.db)).timeZone).toBe('Europe/Vienna');
    await second.close();
  });

  it('refuses to start as an older version than the one before, and changes nothing', async () => {
    const world = await serverWorld({ db: kept() });
    const seed = readSeed();
    await fillIn(world.core, seed, '1.10.0');
    const older = seed.map((d) => (d.kind === 'text' && d.name === 'Button_Delete' ? { ...d, body: { ...d.body, value: 'From long ago' } } : d));
    await expect(fillIn(world.core, older, '1.9.3')).rejects.toThrow('used by a newer version of Sales Suite');
    expect((await good(world, 'GET', '/session')).labels.Button_Delete).not.toBe('From long ago');
    expect([isOlder('1.9.3', '1.10.0'), isOlder('1.10.0', '1.9.3'), isOlder('2.0.0', '2.0.0'), isOlder('0.0.0-source', '1.0.0')]).toEqual([true, false, false, true]);
    await world.core.db.query("DELETE FROM crm_own_settings WHERE key = 'version'");
    await world.close();
  });

  it('with a new version brings its new designs, and leaves alone what the person changed', async () => {
    const seed = readSeed();
    const words: Readonly<Record<string, string>> = { Button_Edit: 'Edit it', Button_Delete: 'Remove' };
    const report = seed.find((d) => d.kind === 'report' && d.name === 'Tasks_Due')!;
    const next: SeedFile[] = [
      ...seed.map((d) => (d.kind === 'text' && words[d.name] ? { ...d, body: { ...d.body, value: words[d.name]! } } : d)),
      { ...report, name: 'New_Of_This_Version', label: 'New of this version' },
    ];
    const world = await serverWorld({ db: kept(), seed: next });
    const { labels } = await good(world, 'GET', '/session');
    expect([labels.Button_Edit, labels.Button_Delete]).toEqual(['Change', 'Remove']);
    expect((await good(world, 'GET', '/reports')).map((r: { name: string }) => r.name)).toContain('New_Of_This_Version');
    expect((await good(world, 'GET', '/lists/Opportunity')).lists.map((l: { name: string }) => l.name)).not.toContain('ClosingThisMonth');
    await world.close();
  });
});
