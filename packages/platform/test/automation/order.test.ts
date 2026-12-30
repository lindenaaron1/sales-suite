import { describe, expect, it } from 'vitest';
import type { Design, JsonObject } from '../../src/contracts.js';
import { triggeredFlow, withOrder } from '../../src/automation/explorer.js';
import { byOrder, numbersFor } from '../../src/automation/order.js';

const one = (name: string, order: number | null = null, createdAt = '2026-01-01', fixed = false) => ({ name, order, createdAt, fixed });
type Row = ReturnType<typeof one>;
/** The numbers for a list, after a check that they give exactly that order. */
function orders(wanted: readonly Row[]): (number | null)[] | null {
  const numbers = numbersFor(wanted);
  if (!numbers) return null;
  const now = wanted.map((w) => ({ ...w, order: numbers.get(w.name)! }));
  expect([...now].sort(byOrder).map((w) => w.name)).toEqual(wanted.map((w) => w.name));
  return now.map((w) => w.order);
}

describe('the order of automations', () => {
  it('is 1 to 1,000, then those without a number by age, then 1,001 to 2,000', () => {
    const all = [one('Late', 1001), one('Young', null, '2026-03-01'), one('Old', null, '2026-02-01'), one('First', 5), one('Same', 5, '2026-05-01')];
    expect(all.sort(byOrder).map((a) => a.name)).toEqual(['First', 'Same', 'Old', 'Young', 'Late']);
  });

  it('is made with as few new numbers as possible', () => {
    expect(orders([one('C', null, '3'), one('A', null, '1'), one('B', null, '2')])).toEqual([10, null, null]);
    expect(orders([one('B', null, '2'), one('C', null, '3'), one('A', null, '1')])).toEqual([null, null, 1010]);
    expect(orders([one('B', 20), one('A', 10), one('C', 30)])!.filter((n, i) => n !== [20, 10, 30][i])).toHaveLength(1);
    expect(orders([one('A', 10), one('B', 20)])).toEqual([10, 20]);
  });

  it('finds a number between two others, and gives them new ones when there is none', () => {
    expect(orders([one('A', 10), one('C', 90), one('B', 20)])).toEqual([10, 15, 20]);
    const tight = orders([one('A', 1), one('C', 90), one('B', 2)])!;
    expect(tight.filter((n, i) => n !== [1, 90, 2][i])).toHaveLength(1);
    expect(orders([one('C', 3), one('A', 1), one('B', 2)])).not.toBeNull();
    const many = Array.from({ length: 300 }, (_, i) => one(`F${String(i).padStart(3, '0')}`, 300 - i));
    expect(orders(many)).toHaveLength(300);
  });

  it('never gives a locked one another number, and says so when an order is not possible', () => {
    expect(orders([one('Mine', 1500), one('Locked', null, '1', true)])).toEqual([10, null]);
    expect(orders([one('Locked', null, '1', true), one('Mine', 5)])).toEqual([null, 1010]);
    expect(orders([one('L1', null, '1', true), one('Mine', 5), one('L2', null, '2', true)])).toBeNull();
    expect(orders([one('L2', null, '2', true), one('L1', null, '1', true)])).toBeNull();
    expect(orders([one('Mine', null, '9'), one('Locked', 1, '1', true)])).toBeNull();
  });
});

describe('what the explorer lists', () => {
  const design = (body: JsonObject, more: Partial<Design> = {}): Design => ({
    id: 'd1', kind: 'flow', name: 'A_Flow', label: 'A Flow', body, version: 3, activeVersion: 2, locked: false, lockReason: null, ownerId: null, createdAt: '2026-01-01', updatedAt: '2026-01-02', updatedBy: 'x', ...more,
  });
  const start = { object: 'Garden__c', triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', connector: { targetReference: 'X' } };

  it('speaks about the active version, and about the newest when none is active', () => {
    const [newest, active] = [design({ triggerOrder: 7, start }), design({ triggerOrder: 4, start })];
    expect(triggeredFlow(newest, active)).toMatchObject({ order: 4, version: 2, newestVersion: 3, active: true, events: ['Create', 'Update'], moment: 'after', runsAtOnce: true, locked: null });
    expect(triggeredFlow(design({ triggerOrder: 7, start }, { activeVersion: null }), null)).toMatchObject({ order: 7, version: 3, active: false });
    expect(triggeredFlow(design({ start: { object: 'Garden__c', triggerType: 'Scheduled' } }), null)).toBeNull();
    expect(triggeredFlow(design({}), null)).toBeNull();
    expect(triggeredFlow(design({ start }, { locked: true, lockReason: 'Fixed.' }), null)!.locked).toBe('Fixed.');
  });

  it('knows one that only runs later', () => {
    const later: JsonObject = { ...start, connector: null, scheduledPaths: [{ pathType: 'AsyncAfterCommit', connector: { targetReference: 'X' } }, { name: 'Empty' }] };
    expect(triggeredFlow(design({ start: later }), null)).toMatchObject({ runsAtOnce: false, paths: [{ pathType: 'AsyncAfterCommit' }] });
  });

  it('changes nothing but the number', () => {
    expect(withOrder({ start, triggerOrder: 5 }, null)).toEqual({ start });
    expect(withOrder({ start }, 20)).toEqual({ start, triggerOrder: 20 });
  });
});
