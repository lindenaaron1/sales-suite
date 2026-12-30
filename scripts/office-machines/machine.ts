// The main computer of a team as one program, for a try on one computer: the real server with its sign-in and its
// office, on a database in memory. The door for the other computers opens on 127.0.0.1 only, whatever addresses the
// computer has: nothing of a try listens on a network. The team is turned on and off as a person does it, at the pages.
//   machine.mjs <data folder> <port of the pages> <port of the door>
// The pages answer as http://127.0.0.1:4620, which is their address in the installed program, on the port that is given.
// Words on standard input: "later <days>" moves the clock of the program forward, "end" stops it.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createTestDatabase } from '@sales-suite/platform/db';
import { localFileStore } from '@sales-suite/platform/import-export';
import { closeCore, createCore, fillIn } from '../../apps/sales/src/server/core/core.js';
import { memoryStorage } from '../../apps/sales/src/server/files/storage.js';
import { createApp } from '../../apps/sales/src/server/http/app.js';
import { OfficeDoor } from '../../apps/sales/src/server/office/door.js';
import { allRoutes } from '../../apps/sales/src/server/routes/index.js';

const [folder = '', pagePort = '', doorPort = ''] = process.argv.slice(2);
if (!folder || !Number(pagePort) || !Number(doorPort)) throw new Error('Usage: machine.mjs <data folder> <port of the pages> <port of the door>');
mkdirSync(folder, { recursive: true });
const INNER = [{ name: 'inner', address: '127.0.0.1', bits: 8 }];
let ahead = 0;
const said: string[] = [];
const say = (line: unknown): void => { console.log(JSON.stringify(line)); };

const core = await createCore({
  db: await createTestDatabase(), storage: memoryStorage(), dataFiles: localFileStore(join(folder, 'files')), encryptionKey: Buffer.alloc(32, 7), designCheckMs: 0, dataFolder: folder,
  clock: () => new Date(Date.now() + ahead), log: (message) => { said.push(message); say({ message }); },
  office: {
    canTurnOn: true, computerName: 'FRONT-DESK', windows: null, interfaces: () => ({}),
    // The real door, on this computer's inner address and letting in what comes from there.
    door: (options) => {
      const real = new OfficeDoor({ ...options, lets: () => true });
      return { get port() { return real.port; }, get addresses() { return real.addresses; }, open: () => real.open(INNER, Number(doorPort)), close: () => real.close() };
    },
  },
});
await fillIn(core);
const app = createApp({ core, routes: allRoutes(core, null), port: 4620, shutdown: { token: 'the-token-of-this-main-computer', stop: () => undefined }, log: (line) => { if (line.level === 'error') say(line); } });
core.office.attach(app);
await app.listen({ host: '127.0.0.1', port: Number(pagePort) });
await core.office.start();
say({ ready: true });

for await (const line of createInterface({ input: process.stdin })) {
  const [word, much] = line.trim().split(' ');
  if (word === 'later') { ahead += Number(much) * 86_400_000; say({ ahead }); }
  if (word === 'end') {
    await core.office.stop();
    await app.close();
    await closeCore(core);
    process.exit(0);
  }
}
