import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createPgDatabase, type ClosableDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import { startTicker } from '../jobs/ticker.js';
import { settleRestore } from './backup/commands.js';
import { closeCore, createCore, fillIn, type Core } from './core/core.js';
import { fieldKey } from './files/field-key.js';
import { folderStorage } from './files/storage.js';
import { createApp, type LogLine } from './http/app.js';
import { errorForLog } from './http/errors.js';
import { allRoutes } from './routes/index.js';
import type { ServerSettings } from './settings.js';
import { adminsWhoCanSignIn, anAdminIsThere } from './team/people.js';
import { settleMode, teamOf } from './team/state.js';
import { VERSION } from './version.js';

type Log = (line: LogLine) => void;

/** Long enough for changing a column of a full table. */
const LONG_QUERY_MS = 120_000;
/** Nobody waits longer than this for a page. */
const PAGE_QUERY_MS = 25_000;

const openDatabase = (connectionString: string, longest: number, max: number): ClosableDatabase =>
  createPgDatabase({ connectionString, max, application_name: 'sales-suite', connectionTimeoutMillis: 10_000, idleTimeoutMillis: 60_000, statement_timeout: longest });

/** Opens everything a server needs: the data folder, the database with its migrations, the engines and the designs of the program. */
export async function openCore({ databaseUrl, dataFolder, backupFolder, port, desktopToken, teamServer, publicAddress }: ServerSettings, log: Log): Promise<Core> {
  const encryptionKey = await fieldKey(dataFolder);
  const files = join(dataFolder, 'files');
  const core = await createCore({
    db: openDatabase(databaseUrl, LONG_QUERY_MS, 10), pageDb: openDatabase(databaseUrl, PAGE_QUERY_MS, 10), storage: folderStorage(files), dataFiles: localFileStore(files), encryptionKey, dataFolder, backupFolder,
    // A team in an office is turned on in the installed program, which is the one that sends this token.
    // The others come in only when an admin can sign in with both steps: who that is, the sign-in knows.
    office: { canTurnOn: desktopToken !== null, ready: async (db) => (await adminsWhoCanSignIn(db)).length > 0 },
    address: publicAddress ?? `http://127.0.0.1:${port}`, failed: (work, error) => log({ level: 'error', work, ...errorForLog(error) }), log: (message) => log({ message }),
  });
  // Before anything asks who is there: the way in that fits this place.
  await settleMode(core.db, teamServer, new Date());
  const from = performance.now();
  const { written, unchanged, keptByPeople } = await fillIn(core);
  log({ message: 'Designs of this version', written, unchanged, keptByPeople, ms: Math.round(performance.now() - from) });
  return core;
}

/** Said before the database is touched: a second program at the same address must not work on the data of the first. */
export async function addressIsFree(host: string, port: number): Promise<void> {
  const probe = createServer().listen({ host, port });
  await once(probe, 'listening');
  probe.close();
  await once(probe, 'close');
}

export interface RunningServer {
  readonly app: FastifyInstance;
  readonly core: Core;
  stop(): Promise<void>;
}

/** `stopAll`: what the program on the desktop asks for with `POST /api/shutdown`. */
export async function startServer(settings: ServerSettings, log: Log, stopAll: () => void): Promise<RunningServer> {
  log({ message: 'Starting', version: VERSION });
  await addressIsFree(settings.host, settings.port);
  const left = await settleRestore(settings);
  if (left) log({ message: left === 'finished' ? 'A restore that was cut off is finished now' : 'A restore that was cut off is undone: the data is as it was before' });
  const core = await openCore(settings, log);
  const app = createApp({
    core, routes: allRoutes(core, settings.aiCommand), port: settings.port, log, webFolder: settings.webFolder, publicAddress: settings.publicAddress, aiCommand: settings.aiCommand,
    ...(settings.desktopToken && { shutdown: { token: settings.desktopToken, stop: stopAll } }),
  });
  // The second door, for the other computers of an office, belongs to the same program. It opens after the first and closes before it.
  core.office.attach(app);
  await app.listen({ host: settings.host, port: settings.port });
  await core.office.start().catch((error: unknown) => log({ level: 'error', message: 'The door for other computers could not be opened', ...errorForLog(error) }));
  const ticker = startTicker(core, log);
  log({ message: 'Listening', host: settings.host, port: settings.port });
  // The code itself is never written here: whoever can run a command on the server asks for one.
  if ((await teamOf(core.db)).mode === 'server' && !(await anAdminIsThere(core.db))) log({ message: 'This server has no admin yet. The command claim-code on the server shows the code that makes the first one.' });
  return {
    app, core,
    async stop() {
      // Nobody comes in from another computer any more.
      await core.office.stop();
      // Pages that wait for changes are answered first, or closing would wait for them.
      core.changes.stop();
      // A backup that is being made is given up, for it can take longer than a stop may.
      await core.backups.stop();
      await app.close();
      await ticker.stop();
      await closeCore(core);
    },
  };
}
