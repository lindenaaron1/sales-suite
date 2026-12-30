import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TeamState } from '@sales-suite/platform/team-api';
import { PORT, serverWorld, type ServerWorld } from '../server/world.js';
import { everything, methodOf, send } from './ask.js';
import { nextCode, passwordOf, turnOn, Visitor } from './door.js';
import { noFaults, wordsIn } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { ACTIVE, PEOPLE, readersOf, wordOf } from './people.js';
import { OUTSIDE, ROUTES, type Ask, type Row } from './routes.js';
import { DESKTOP_TOKEN, NAMES, teamWorld, type Ids, type Target, type TeamWorld } from './world.js';

const target: Target = {
  who: 'nobody', ids: Object.fromEntries(NAMES.map((name) => [name, '00QzZ9zZ9zZ9zZ9zZ9'])) as unknown as Ids, bait: 'hook-b2', mail: 'hook-b2@example.com', amount: 1, view: 'Hidden_b2', template: 'Template_b2',
};
const asksOf = (row: Row, world: TeamWorld): readonly Ask[] => [...row.plain?.(target, world) ?? [], ...row.closed?.(target, target, world) ?? [], ...row.locked?.(target, target) ?? []].slice(0, 1);

/** A program of one person asks nobody to sign in. What keeps others out is where a request comes from. */
describe.skipIf(!JOINED)(`a program of one person${WAITS}`, { timeout: 300_000 }, () => {
  let server: ServerWorld;
  let stopped = 0;
  beforeAll(async () => {
    server = await serverWorld({ leads: 2, app: { shutdown: { token: DESKTOP_TOKEN, stop: () => { stopped += 1; } } } });
  }, 180_000);
  afterAll(() => server?.close());

  /** How a request looks that comes from another computer, or from a page of somebody else that is open on this one. */
  const FROM_ELSEWHERE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    'another computer, by the address of this one': { host: `192.168.1.20:${PORT}`, origin: `http://192.168.1.20:${PORT}` },
    'another computer, by the name of this one': { host: `front-desk.local:${PORT}`, origin: `http://front-desk.local:${PORT}` },
    'a website whose name points at this computer': { host: `website.example.com:${PORT}`, origin: `http://website.example.com:${PORT}` },
    'a page of another website': { origin: 'https://website.example.com', 'sec-fetch-site': 'cross-site' },
    'a page with no address': { origin: 'null' },
    'another program on this computer': { origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-site' },
    'a picture on another website': { origin: `http://127.0.0.1:${PORT}`, 'sec-fetch-site': 'cross-site' },
  };

  it.each(Object.entries(FROM_ELSEWHERE))('refuses %s at every address, and does nothing for it', async (_, headers) => {
    const world = { server, users: {}, targets: {}, dashboard: {} } as unknown as TeamWorld;
    const before = await everything({ server });
    const visitor = new Visitor(server, 'stranger');
    const asks = [
      ...ROUTES.flatMap((row) => { const [ask] = asksOf(row, world); return [[methodOf(row), ask?.path ?? row.route.slice(row.route.indexOf(' ') + 1), ask?.body]] as const; }),
      ...Object.entries(OUTSIDE).map(([route, { body }]) => [...route.split(' '), body] as unknown as readonly [string, string, unknown]),
    ];
    expect(asks.length).toBeGreaterThan(200);
    const faults: string[] = [];
    for (const [method, path, body] of asks) {
      const { status, bytes } = await visitor.ask(method, path, body, { ...headers, 'x-desktop-token': DESKTOP_TOKEN });
      const said = bytes.toString('utf8');
      if (status !== 403 || !/^\{"message":"This program only answers at http:[^"]+"\}$/.test(said)) faults.push(`stranger: ${method} ${path} gave ${status}: ${said.slice(0, 160)}`);
    }
    noFaults(faults);
    const after = await everything({ server });
    expect([...after].filter(([place, row]) => before.get(place) !== row).map(([place]) => place)).toEqual([]);
    expect(after.size).toBe(before.size);
    expect(stopped).toBe(0);
  });

  it('works without a sign-in, a cookie or a key, for the page and for an AI program', async () => {
    const page = new Visitor(server, 'admin');
    expect(await page.must<TeamState>('GET', '/api/team/state')).toMatchObject({ mode: 'solo', step: 'in' });
    const lead = await server.lead();
    await page.must('PATCH', `/records/Lead/${lead}`, { values: { Title: 'Changed' } });
    expect((await page.must('GET', `/records/Lead/${lead}`)).values.Title).toBe('Changed');
    expect(page.cookies).toEqual([]);
    expect((await server.call('GET', `/records/Lead/${lead}`)).status).toBe(200);
    await server.call('PUT', '/ai', { mode: 'records' }, { origin: `http://127.0.0.1:${PORT}` });
    expect((await server.ai('GET', `/records/Lead/${lead}`)).body.values.Title).toBe('Changed');
  });
});

describe.skipIf(!JOINED)(`a team that is turned off${WAITS}`, { timeout: 300_000 }, () => {
  let world: TeamWorld;
  let one: Visitor;
  let before: Readonly<Record<string, number>>;
  const OBJECTS = ['Lead', 'Account', 'Contact', 'Opportunity', 'Campaign', 'Task', 'Event', 'Note', 'EmailMessage', 'Boat__c', 'Plank__c', 'ContentDocument', 'ActionableList'] as const;
  const counts = async (): Promise<Record<string, number>> => Object.fromEntries(await Promise.all(OBJECTS.map(async (object) => [object, (await world.server.core.platform.records.query(world.server.core.systemContext('migration'), { object, fields: ['Id'], limit: 1, withTotal: true })).total ?? -1])));
  beforeAll(async () => {
    world = await teamWorld();
    before = await counts();
    await world.as.admin.must('POST', '/team/office/off', { password: passwordOf('admin'), code: nextCode(world.server, world.passes.admin.secret) });
    // A browser that never signed in.
    one = new Visitor(world.server, 'admin');
  }, 600_000);
  afterAll(() => world?.close());

  it('loses no record, and gives them all to the one person: also those of people who had left', async () => {
    expect(await one.must<TeamState>('GET', '/api/team/state')).toMatchObject({ mode: 'solo', step: 'in' });
    expect(await counts()).toEqual(before);
    for (const object of OBJECTS) expect((await one.must('POST', '/query', { object, fields: ['Id'], limit: 1, withTotal: true })).total, object).toBe(before[object]);
    for (const who of PEOPLE) {
      const { ids } = world.targets[who];
      expect(JSON.stringify(await one.must('GET', `/pages/record/Lead/${ids.lead}`)), who).toContain(wordOf('secret', who));
      await one.must('PATCH', `/records/Lead/${ids.lead}`, { values: { Title: 'Mine again' } });
      await one.must('DELETE', `/records/Task/${ids.done}`);
      await one.must('POST', `/records/Task/${ids.done}/undelete`, {});
    }
  });

  const rows = ROUTES.filter((row) => !row.apart && !/ \/team\//.test(row.route));
  it('answers every route again as for one person, about the records of everybody', async () => {
    const faults: string[] = [];
    const ask = async (row: Row, one_: Ask, fits: readonly number[], word: string | null): Promise<void> => {
      const { status, bytes } = await send(one, methodOf(row), one_);
      const said = bytes.toString('utf8');
      if (!fits.includes(status)) faults.push(`admin: ${methodOf(row)} ${one_.path} ${JSON.stringify(one_.body ?? '').slice(0, 200)} gave ${status} instead of ${fits.join(' or ')}: ${said.slice(0, 200)}`);
      else if (word !== null && !said.includes(word)) faults.push(`admin: ${methodOf(row)} ${one_.path} doesn't show ${word}`);
    };
    for (const row of rows) {
      for (const plain of row.plain?.(world.targets.admin, world) ?? []) await ask(row, plain, row.fits ?? [200], null);
      if (row.own === false) continue;
      for (const who of ['admin', 'b2', 'off'] as const) {
        for (const closed of row.closed?.(world.targets[who], world.targets.admin, world) ?? []) {
          if ((closed.kind ?? 'secret') === 'secret') await ask(row, closed, [200], wordOf('secret', who));
        }
      }
    }
    noFaults(faults);
  });

  it('keeps nobody signed in and no key alive: the cookies of a person open no more than no cookies do', async () => {
    const { db } = world.server.core;
    for (const table of ['team_sessions', 'team_ai_keys', 'team_invitations']) expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n, table).toBe(0);
    const mine = JSON.stringify((await one.must('GET', '/session')).user);
    for (const who of ACTIVE) expect(JSON.stringify((await world.as[who].twin().must('GET', '/session')).user), who).toBe(mine);
  });

  it('limits everybody again once it is turned on again', async () => {
    // Everybody of before may sign in again.
    await turnOn(world.server, one, { name: 'Ada Moor', loginName: 'ada.moor', password: passwordOf('admin') }, PEOPLE.map((who) => world.users[who]));
    expect((await one.must<TeamState>('GET', '/api/team/state')).step).toBe('in');
    world.leaks();
    for (const who of ['a1', 'mb'] as const) {
      const visitor = world.visitor(who);
      expect((await visitor.ask('GET', '/session')).status).toBe(401);
      expect((await world.as[who].ask('GET', '/session')).status, 'the cookies from before the team was off').toBe(401);
      expect((await world.ai[who].ask('GET', '/ai')).status, 'the key from before the team was off').toBe(401);
      await visitor.must('POST', '/api/team/sign-in', { loginName: world.passes[who].loginName, password: world.passes[who].password });
      await visitor.must('POST', '/api/team/second-step', { code: nextCode(world.server, world.passes[who].secret) });
      for (const p of PEOPLE) {
        const { status, bytes } = await visitor.ask('GET', `/records/Lead/${world.targets[p].ids.lead}`);
        expect(status, `${who} opens the lead of ${p}`).toBe(readersOf('secret', p).has(who) ? 200 : 404);
        expect(wordsIn(bytes.toString('utf8'), who)).toEqual([]);
      }
    }
    noFaults(world.leaks());
  });
});
