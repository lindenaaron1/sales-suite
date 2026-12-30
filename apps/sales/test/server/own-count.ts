import { expect } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import { startOfDay } from '@sales-suite/platform/records';
import { serverWorld } from './world.js';

/**
 * Made-up opportunities with awkward values, and a copy of them in memory. The tests count that copy with a few lines of their own and
 * compare the result with the program's. `COUNT_ZONE` runs them in another time zone, `COUNT_ROUNDS=5` with five times as many tries.
 */
export const zoneFor = (usual: string): string => process.env['COUNT_ZONE'] ?? usual;
export const ROUNDS = Number(process.env['COUNT_ROUNDS'] ?? 1);

export interface Deal {
  readonly id: string;
  readonly Name: string;
  readonly StageName: string;
  readonly Amount: number | null;
  readonly CloseDate: string;
  readonly Type: string | null;
  readonly NextStep: string | null;
  readonly AccountId: string | null;
  readonly Score__c: number | null;
  readonly Tags__c: string | null;
  readonly At__c: string | null;
  readonly Note__c: string | null;
  readonly Hot__c: boolean;
}

export const STAGES = ['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];
export const TAGS = ['Red', 'Green', 'Dark Red', 'Blue, light'];
export const ACCOUNTS = ['Acme, Inc.', 'Acme', 'Inc.', 'Zeta', 'Äpfel', 'Apple', 'zeta'];
const NAMES = ['Deal', 'deal', 'Ärger', 'Zoo', 'zoo', 'Big, deal', '100% sure', 'under_score', "O'Neil"];
const AMOUNTS = [0, 0.01, 0.1, 0.2, 19.99, 1000, 1000.5, 1234.56, 99999.99, -50.25];
/** Counted from today: ends of weeks, months, quarters and years. */
const DAYS = [-400, -100, -81, -80, -30, -22, -21, -20, -8, -7, -2, -1, 0, 1, 5, 6, 10, 11, 12, 40, 380];
/** The first and the last second of these days are among the times, and hours that a change of the clocks doubles or skips. */
const EDGES = ['2026-10-01', '2026-11-01', '2026-11-02', '2026-12-13', '2026-12-20', '2026-12-21', '2026-12-22', '2027-01-01'];
const DOUBLED = ['2026-11-01T06:30:00.000Z', '2026-11-01T07:30:00.000Z'];
export const TODAY = '2026-12-21';

let seed = 12345;
/** The same numbers in every run. */
export const random = (below: number): number => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * below);
};
export const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
export const some = <T>(count: number, make: () => T): T[] => Array.from({ length: count }, make);
export const plus = (day: string, days: number): string => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

export async function dealWorld(zone: string, count = 200) {
  const world = await serverWorld();
  const good = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await world.call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 600)}`).toBe(200);
    return answer.body;
  };
  await good('DELETE', '/sample-data');
  // One second into the day: in half of the world it is still, or already, another one in London.
  world.clock.now = new Date(startOfDay(TODAY, zone).getTime() + 1000);
  await world.core.platform.records.update(world.core.systemContext(), 'User', world.me, { TimeZoneSidKey: zone });
  await world.core.users.owner(world.core.db);
  expect((await good('GET', '/session')).user.timeZone).toBe(zone);

  const field = (name: string, body: object): Promise<unknown> => good('POST', '/builder/fields/Opportunity', { name, label: name.replace('__c', ''), body: { label: name.replace('__c', ''), ...body } });
  await field('Score__c', { type: 'Number', precision: 18, scale: 2 });
  await field('Tags__c', { type: 'MultiselectPicklist', visibleLines: 4, valueSet: { valueSetDefinition: { sorted: false, value: TAGS.map((v) => ({ valueName: v, label: v, default: false })) } } });
  await field('At__c', { type: 'DateTime' });
  await field('Note__c', { type: 'Text', length: 100 });
  await field('Hot__c', { type: 'Checkbox', defaultValue: 'false' });

  const save = async (object: string, rows: readonly object[]): Promise<string[]> => (await world.core.platform.records.saveMany(world.core.systemContext('migration'), object, rows.map((values) => ({ values: values as RecordValues })))).map((r) => {
    if (!r.ok) throw new Error(JSON.stringify(r));
    return r.id;
  });
  const accounts = await save('Account', ACCOUNTS.map((Name) => ({ Name, OwnerId: world.me })));
  const edges = [...EDGES.flatMap((day) => [0, -1000].map((ms) => new Date(startOfDay(day, zone).getTime() + ms).toISOString())), ...DOUBLED];
  const rows = Array.from({ length: count }, (_, i): Omit<Deal, 'id'> => ({
    Name: pick(NAMES) + (random(3) ? ` ${i}` : ''), StageName: pick(STAGES), Amount: random(6) ? pick(AMOUNTS) : null, CloseDate: plus(TODAY, pick(DAYS)), Type: pick([null, 'New Business', 'Existing Business']),
    NextStep: pick([null, 'Call', 'call', 'Mail', 'x,y', 'x', 'y', 'Ring Ring']), AccountId: pick([null, ...accounts]), Score__c: pick([null, 0, 1.5, 2.25, 10, -3]), Tags__c: pick([null, 'Red', 'Green', 'Red;Green', 'Dark Red', 'Blue, light', 'Red;Blue, light']),
    At__c: pick([null, pick(edges), new Date(world.clock.now.getTime() + (random(800) - 400) * 3_600_000).toISOString()]), Note__c: pick([null, 'a_b', 'aXb', '10% off', '100 off', 'Call me', 'call ME']), Hot__c: random(5) === 0,
  }));
  const ids = await save('Opportunity', rows.map((r) => ({ ...r, OwnerId: world.me })));
  // Every tenth one is in the recycle bin, where nothing counts it.
  for (const id of ids.filter((_, i) => i % 10 === 3)) await good('DELETE', `/records/Opportunity/${id}`);
  const deals = rows.map((r, i): Deal => ({ id: ids[i]!, ...r })).filter((_, i) => i % 10 !== 3);

  const clock = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return { world, good, deals, accounts, accountOf: (d: Deal): string => ACCOUNTS[accounts.indexOf(d.AccountId ?? '')] ?? '', dayOf: (at: string): string => clock.format(new Date(at)) };
}
export type DealWorld = Awaited<ReturnType<typeof dealWorld>>;

/** A difference below a millionth is none. */
export const near = (a: number | null | undefined, b: number | null): boolean => (a ?? null) === b || (typeof a === 'number' && b !== null && Math.abs(a - b) < 1e-6);
export const present = (values: readonly (number | null)[]): number[] => values.filter((v) => v !== null);
export const sum = (values: readonly (number | null)[]): number | null => (present(values).length > 0 ? present(values).reduce((a, b) => a + b, 0) : null);
export const median = (values: readonly (number | null)[]): number | null => {
  const sorted = present(values).sort((a, b) => a - b);
  return sorted.length > 0 ? (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2 : null;
};
