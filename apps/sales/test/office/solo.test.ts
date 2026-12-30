import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import type { FastifyInstance } from 'fastify';
import { closeCore, createCore, fillIn, type Core } from '../../src/server/core/core.js';
import { memoryStorage } from '../../src/server/files/storage.js';
import { createApp } from '../../src/server/http/app.js';
import { OFFICE_PORT, OFFICE_PORTS } from '../../src/server/office/door.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { settingsFrom } from '../../src/server/settings.js';
import { freePort } from './world.js';

/** Every address this computer has in a network, of both kinds. None of them is listened on here: they are only tried. */
const ownAddresses = (): string[] => Object.values(networkInterfaces()).flatMap((all) => all ?? []).filter((one) => !one.internal).map((one) => one.family === 'IPv6' && one.scopeid ? `${one.address}%${one.scopeid}` : one.address);

/** Does anything take a connection there? Refused and silent both count as no. */
const answers = (host: string, port: number): Promise<boolean> => new Promise((done) => {
  const socket = connect({ host, port });
  const end = (yes: boolean): void => { socket.destroy(); done(yes); };
  socket.once('connect', () => end(true));
  socket.once('error', () => end(false));
  socket.setTimeout(1500, () => end(false));
});

/** How many addresses this program listens on. */
const listeners = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'TCPServerWrap').length;

describe('a program for one person', () => {
  let core: Core;
  let app: FastifyInstance;
  let port = 0;
  let before = 0;
  const folder = mkdtempSync(join(tmpdir(), 'office-solo-'));

  beforeAll(async () => {
    before = listeners();
    port = await freePort();
    // What the installed program gives its server, with a token: the only kind of program that could open a second door at all.
    const settings = settingsFrom({ DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', PORT: String(port), DESKTOP_TOKEN: 'made-up-token' });
    core = await createCore({
      db: await createTestDatabase(), storage: memoryStorage(), dataFiles: localFileStore(join(folder, 'files')), encryptionKey: Buffer.alloc(32, 7), designCheckMs: 0, dataFolder: folder,
      office: { canTurnOn: settings.desktopToken !== null },
    });
    await fillIn(core);
    app = createApp({ core, routes: allRoutes(core, null), port, shutdown: { token: settings.desktopToken!, stop: () => undefined } });
    // The same steps in the same order as the start of the real server.
    core.office.attach(app);
    await app.listen({ host: settings.host, port: settings.port });
    await core.office.start();
  }, 180_000);

  afterAll(async () => {
    await core?.office.stop();
    await app?.close();
    if (core) await closeCore(core);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  it('listens on this computer alone unless it is told otherwise', () => {
    expect(settingsFrom({ DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none' }).host).toBe('127.0.0.1');
  });

  it('answers on its inner address, and on no other address this computer has', async () => {
    expect(await answers('127.0.0.1', port)).toBe(true);
    const all = ownAddresses();
    // A computer in no network at all has nothing to try; then the count of listeners below is the whole proof.
    const reached = (await Promise.all(all.map(async (host) => (await answers(host, port)) ? host : null))).filter(Boolean);
    expect(reached).toEqual([]);
  });

  it('has exactly one listener, and opens no second door whoever asks for it', async () => {
    expect(listeners() - before).toBe(1);
    await core.office.opened();
    await core.office.watch();
    const view = await core.office.view();
    expect([view.mode, view.reachable, view.computers]).toEqual(['solo', false, []]);
    expect(listeners() - before).toBe(1);
    await expect(core.office.joinText(null)).rejects.toMatchObject({ status: 409 });
  });

  it('holds none of the ports of the office door on any address', async () => {
    // Another program on this computer may hold one of these ports; this program must not. So the count of its listeners
    // is what is asserted, and the tries only show what a look from outside would find.
    const ports = Array.from({ length: OFFICE_PORTS }, (_one, i) => OFFICE_PORT + i);
    const open = (await Promise.all(ownAddresses().flatMap((host) => ports.map(async (one) => (await answers(host, one)) ? `${host}:${one}` : null)))).filter(Boolean);
    expect(listeners() - before).toBe(1);
    expect(open, 'another program on this computer answers on a port of the office door').toEqual([]);
  });
});
