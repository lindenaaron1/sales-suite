import { afterAll, beforeAll, expect, it } from 'vitest';
import { createCrm, type Crm } from '../src/sales/api/client';
import { eventsOfToday } from '../src/sales/sales/events';
import { program } from './program';

let server: Awaited<ReturnType<typeof program>>;
let crm: Crm;
let me: string;
const add = (Subject: string, start: string, end: string, IsAllDayEvent = false) => crm.create('Event', { values: { Subject, StartDateTime: `${start}:00.000Z`, EndDateTime: `${end}:00.000Z`, IsAllDayEvent, OwnerId: me } });
beforeAll(async () => {
  server = await program();
  crm = createCrm(server.transport);
  me = server.world.me;
});
afterAll(() => server.close());

/** What the card shows at a moment on a clock somewhere. */
const shown = async (timeZone: string, now: string) => (await eventsOfToday(crm, me, timeZone, 20, new Date(now))).map((r) => r.values['Subject']);

it('has the all-day events of today until midnight, made here or imported, and no others', async () => {
  // Midnight of December 21 and 22 in Chicago (UTC-6) and in Tokyo (UTC+9), and in UTC as an import may bring it.
  await add('Yesterday, imported', '2026-12-20T00:00', '2026-12-20T00:00', true);
  await add('Today, imported', '2026-12-21T00:00', '2026-12-21T00:00', true);
  await add('Tomorrow, imported', '2026-12-22T00:00', '2026-12-22T00:00', true);
  await add('Until today in Chicago', '2026-12-19T06:00', '2026-12-21T06:00', true);
  await add('Tomorrow in Chicago', '2026-12-22T06:00', '2026-12-22T06:00', true);
  await add('Over', '2026-12-21T14:00', '2026-12-21T15:00');
  await add('Later', '2026-12-21T20:00', '2026-12-21T21:00');
  expect(await shown('America/Chicago', '2026-12-21T17:00:00.000Z')).toEqual(['Until today in Chicago', 'Today, imported', 'Later']);
  expect(await shown('America/Chicago', '2026-12-22T05:59:00.000Z')).toEqual(['Until today in Chicago', 'Today, imported']);
  await add('Today in Tokyo', '2026-12-20T15:00', '2026-12-20T15:00', true);
  await add('Tomorrow in Tokyo', '2026-12-21T15:00', '2026-12-21T15:00', true);
  // 8 in the morning there; the events of Chicago are at other hours of these days.
  expect((await shown('Asia/Tokyo', '2026-12-20T23:00:00.000Z')).filter((s) => !String(s).includes('Chicago'))).toEqual(['Today in Tokyo', 'Today, imported', 'Over']);
});
