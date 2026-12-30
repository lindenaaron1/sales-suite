import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allRoutes } from '../../src/server/routes/index.js';
import { serverWorld, type ServerWorld } from '../server/world.js';
import { codeAt } from './codes.js';
import { idsIn, textsIn, wordsIn } from './hunt.js';
import { JOINED } from './parts.js';
import { ACTIVE, readersOf, wordOf } from './people.js';
import { patternOf, methodOf } from './ask.js';
import { OUTSIDE, ROUTES } from './routes.js';
import type { Target, TeamWorld } from './world.js';

/** The table itself: complete, and each of its requests is for the route it stands at. */
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

/** Routes of the team that are described already and come with parts that are not joined yet. */
const isOfTheTeam = (route: string): boolean => / \/team\//.test(route);

describe('the table of routes', () => {
  it('describes every route of the server, and none that is not there', () => {
    const there = allRoutes(world.core, null).map(({ method, path }) => `${method} ${path}`);
    const described = ROUTES.map(({ route }) => route as string);
    expect(there.filter((route) => !described.includes(route)), 'Describe these in routes.ts: who may call them, and what somebody gets who names a record that is closed to them.').toEqual([]);
    expect(described.filter((route) => !there.includes(route) && (JOINED || !isOfTheTeam(route))), 'These are not there any more.').toEqual([]);
    expect(described.filter((route, i) => described.indexOf(route) !== i)).toEqual([]);
  });

  it('describes every address outside that list', () => {
    const lines = world.app.printRoutes({ commonPrefix: false }).split('\n');
    const open: string[] = [];
    const found: string[] = [];
    for (const line of lines) {
      const match = /^((?:│   |    )*)(?:├── |└── )(\S.*?)(?: \(([A-Z, ]+)\))?$/.exec(line);
      if (!match) continue;
      const depth = match[1]!.length / 4;
      open.length = depth;
      open.push(match[2]!);
      for (const method of (match[3] ?? '').split(', ')) if (method !== '' && method !== 'HEAD') found.push(`${method} ${open.join('')}`);
    }
    expect(found.length).toBeGreaterThan(100);
    const outside = found.filter((route) => !route.includes(' /api/crm/'));
    expect(outside.filter((route) => !(route in OUTSIDE)), 'Describe these in OUTSIDE of routes.ts.').toEqual([]);
    if (JOINED) expect(Object.keys(OUTSIDE).filter((route) => !outside.includes(route))).toEqual([]);
  });

  it('asks each route something, at its own address', () => {
    const name = 'zZ9zZ9zZ9zZ9zZ9';
    const anything = new Proxy({}, { get: (_, key) => (key === 'length' ? 0 : name) });
    const target = { who: 'nobody', ids: anything, bait: 'x', mail: 'x@example.com', amount: 1, view: 'View', template: 'Template' } as unknown as Target;
    const asked = { users: anything, dashboard: {} } as unknown as TeamWorld;
    const wrong: string[] = [];
    for (const row of ROUTES) {
      const asks = [...row.plain?.(target, asked) ?? [], ...row.closed?.(target, target, asked) ?? [], ...row.locked?.(target, target) ?? []];
      if (asks.length === 0 && !row.apart) wrong.push(`${row.route} is never asked`);
      const pattern = new RegExp(`^${patternOf(row).replace(/:\w+/g, '[^/]+')}$`);
      // Where one route's address also fits another's, such as `/records/:object/new-defaults`, the literal one wins.
      for (const { path } of asks) {
        const bare = path.split('?')[0]!;
        if (!pattern.test(bare)) wrong.push(`${row.route} is asked as ${bare}`);
        const nearer = ROUTES.find((other) => other !== row && methodOf(other) === methodOf(row) && patternOf(other) === bare);
        if (nearer) wrong.push(`${row.route} is asked as ${bare}, which is ${nearer.route}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('the search for secrets', () => {
  it('finds a word of others however it is written, and lets a person read their own', () => {
    for (const text of ['a secret-of-b2 b', 'SECRET OF B2', 'x%20Secret_Of_B2', '{"n":"secret-of-b2"}', 'secretOfB2']) {
      expect(wordsIn(text, 'a1'), text).toEqual(['secret-of-b2']);
      expect([wordsIn(text, 'b2'), wordsIn(text, 'mb'), wordsIn(text, 'admin')], text).toEqual([[], [], []]);
      expect(wordsIn(text, 'stranger')).toEqual(['secret-of-b2']);
    }
    expect(wordsIn('hook-b2', 'a1')).toEqual([]);
    expect(wordsIn('mine-of-a1', 'ma')).toEqual(['mine-of-a1']);
  });

  it('finds an amount with or without its commas, and not inside another number', () => {
    for (const text of ['73970786', '$73,970,786.00', '"value":73970786.0']) expect(wordsIn(text, 'a1'), text).toEqual(['the amount 73970786']);
    expect(wordsIn('173970786 739707860', 'a1')).toEqual([]);
  });

  it('looks into headers, zips and texts that are encoded', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const zip = zipSync({ 'inside.csv': strToU8(`x,${wordOf('secret', 'b2')}`) });
    expect(wordsIn(textsIn(zip), 'a1')).toEqual(['secret-of-b2']);
    expect(wordsIn(textsIn(Buffer.from('ok'), { 'content-disposition': "attachment; filename*=UTF-8''secret%20of%20b2.txt" }), 'a1')).toEqual(['secret-of-b2']);
  });

  it('finds the id of a record of others, unless it was sent or stands in a lookup of theirs', () => {
    const id = '00QFSwGdpB6urc1YWX';
    const known = new Map([[id, { what: 'lead of b2', readers: readersOf('secret', 'b2'), editors: readersOf('secret', 'b2'), mayHaveId: new Set(['ma'] as const) }]]);
    const found = (who: Parameters<typeof idsIn>[1], sent: readonly string[] = []) => idsIn(`{"id":"${id}"}`, who, known, new Set(sent));
    expect(found('a1')).toEqual(['the id of the lead of b2']);
    expect([found('a1', [id]), found('ma'), found('mb'), found('b2')]).toEqual([[], [], [], []]);
  });
});

it('the people of these tests see what the plan says', () => {
  const readers = Object.fromEntries(ACTIVE.map((who) => [who, [...readersOf('secret', who)].sort()]));
  expect(readers).toEqual({ admin: ['admin'], ma: ['admin', 'ma'], mb: ['admin', 'mb'], a1: ['a1', 'admin', 'ma'], a2: ['a2', 'admin', 'ma'], b1: ['admin', 'b1', 'mb'], b2: ['admin', 'b2', 'mb'] });
});

it('the made-up authenticator shows the codes of RFC 6238', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  expect([59, 1_111_111_109, 1_234_567_890, 20_000_000_000].map((s) => codeAt(secret, s * 1000))).toEqual(['287082', '081804', '005924', '353130']);
});
