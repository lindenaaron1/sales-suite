import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/http/app.js';
import { allRoutes } from '../../src/server/routes/index.js';
import { makeAiKey } from '../../src/server/team/ai-keys.js';
import { PORT } from '../server/world.js';
import { teamWorld, type As, type TeamWorld } from './world.js';

/** An AI program reads what its person sees on the page: never more, and nothing about the computer that Sales Suite runs on. */
let world: TeamWorld;
let ada: As, a1: As;
let id = '';
beforeAll(async () => {
  world = await teamWorld();
  [ada, a1] = [world.as('ada'), world.as('a1')];
  await ada.good('POST', '/builder/fields/Lead', { name: 'Secret__c', label: 'Secret', body: { label: 'Secret', type: 'EncryptedText', length: 40, maskType: 'lastFour', maskChar: 'asterisk' } });
  id = await world.make('Lead', { LastName: 'Heron', Company: 'Example', Secret__c: '123-45-6789' }, 'a1');
  for (const who of [ada, a1]) await who.good('PUT', '/ai', { mode: 'records' });
}, 180_000);
afterAll(() => world.close());

it('gets an encrypted value as its person sees it: whole for an admin, with the mask for everybody else', async () => {
  const report = { name: 'x', format: 'Tabular', reportType: 'Lead', showDetails: true, columns: [{ field: 'Name' }, { field: 'Secret__c' }] };
  await ada.good('POST', '/builder/designs', { kind: 'report', name: 'Secrets', label: 'Secrets', body: report });
  const asks: readonly (readonly [string, string, object?])[] = [
    ['GET', `/records/Lead/${id}`], ['POST', '/query', { object: 'Lead', fields: ['Name', 'Secret__c'], filters: [], sort: [], limit: 5 }], ['POST', '/reports/run', { name: 'Secrets' }],
  ];
  for (const [who, whole] of [[ada, true], [a1, false]] as const) {
    for (const [method, path, body] of asks) {
      const [page, program] = [await who.call(method, path, body), await who.ai(method, path, body)];
      expect([page.status, program.status], path).toEqual([200, 200]);
      for (const { body: read } of [page, program]) {
        expect(JSON.stringify(read).includes('123-45-6789'), `${path} ${whole}`).toBe(whole);
        expect(JSON.stringify(read)).toContain('6789');
      }
    }
  }
});

it('never hears how the computer of the program starts the connection', async () => {
  const command = { node: 'C:\\Users\\dana\\node.exe', script: 'C:\\Users\\dana\\mcp.mjs' };
  const app = createApp({ core: world.core, routes: allRoutes(world.core, command), port: PORT });
  const { key } = await makeAiKey(world.core.db, world.id.a1, 'Mine', world.clock.now);
  const ask = async (headers: Record<string, string>) => (await app.inject({ method: 'GET', url: '/api/crm/ai', headers: { host: `127.0.0.1:${PORT}`, ...headers } })).json();
  expect((await ask(await world.pageOf('a1'))).command).toEqual(command);
  const heard = await ask({ authorization: `Bearer ${key}` });
  expect(heard).toMatchObject({ mode: 'records', command: null });
  await app.close();
});
