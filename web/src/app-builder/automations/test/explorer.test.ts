import { expect, it } from 'vitest';
import { changesOf, numbered, ordersOf, reordered, withOrders } from '../explorer/model';
import type { TriggeredFlow, TriggersView } from '../flow';

const flow = (name: string, order: number | null, more: Partial<TriggeredFlow> = {}): TriggeredFlow => ({
  name, label: name, description: '', object: 'Lead', moment: 'before', events: ['Update'], order, createdAt: '2026-01-01', version: 1, newestVersion: 1, active: true,
  runsAtOnce: true, paths: [], locked: null, updatedAt: '', updatedBy: '', ...more,
});
const view = (...flows: TriggeredFlow[]): TriggersView => ({ flows, steps: [] });
const numbers = (flows: readonly TriggeredFlow[] | null) => flows && Object.fromEntries(flows.map((f) => [f.name, f.order]));

it('leaves an automation that is not on the screen its number, where the order allows it', () => {
  const all = numbered(view(flow('A', 10), flow('Hidden', 11), flow('B', 12), flow('C', 13)), 'before');
  const [a, , b, c] = all;
  expect(numbers(reordered(all, [c!, a!, b!]))).toMatchObject({ Hidden: 11 });
  const next = reordered(all, [c!, a!, b!])!;
  expect(next.map((f) => f.name)).toEqual(['C', 'Hidden', 'A', 'B']);
  expect(changesOf(all, next).map((x) => x.name)).not.toContain('Hidden');
  // Nothing fits before number 1, so here the hidden one has to give way.
  const tight = numbered(view(flow('A', 1), flow('Hidden', 1), flow('Z', 2)), 'before');
  const moved = reordered(tight, [tight[2]!, tight[0]!])!;
  expect(moved.map((f) => f.name)).toEqual(['Z', 'Hidden', 'A']);
  expect(changesOf(tight, moved).map((x) => x.name)).toContain('Hidden');
});

it('puts the numbers a person gave on what the server has by then, with its newest versions', () => {
  const before = numbered(view(flow('A', 10), flow('B', 20)), 'before');
  const orders = ordersOf(before, reordered(before, [before[1]!, before[0]!])!);
  expect([...orders.keys()]).toHaveLength(1);
  const [name] = [...orders.keys()];
  const fresh = numbered(view(flow('A', 10, { newestVersion: 4 }), flow('B', 20, { newestVersion: 4 }), flow('New', 5)), 'before');
  expect(changesOf(fresh, withOrders(fresh, orders))).toEqual([{ name, version: 4, order: orders.get(name!) }]);
  // It was locked in the meantime.
  const locked = fresh.map((f) => ({ ...f, locked: 'Fixed.' }));
  expect(changesOf(locked, withOrders(locked, orders))).toEqual([]);
});
