import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SaveError, type RunContext, type SaveHook } from '../../src/contracts.js';
import { rolledBack } from '../../src/db/index.js';
import { CRM, field, lead, object, person, testPlatform, type TestPlatform } from '../support/platform.js';

const lookup = (referenceTo: string, deleteConstraint: string) => ({ type: 'Lookup', referenceTo, deleteConstraint });
/** Records that hang together in every way there is. */
const LINKED = [
  object('Box__c', 'Box', { keyPrefix: 'b01', nameField: { label: 'Name', type: 'Text' } }),
  object('Tag__c', 'Tag', { keyPrefix: 'b02', nameField: { label: 'Name', type: 'Text' } }),
  field('Box__c.Inside__c', 'Inside', lookup('Box__c', 'Cascade')),
  field('Box__c.Beside__c', 'Beside', lookup('Box__c', 'SetNull')),
  field('Box__c.Under__c', 'Under', lookup('Box__c', 'Restrict')),
  field('Tag__c.On__c', 'On', lookup('Box__c', 'Cascade')),
  field('Tag__c.Also_On__c', 'Also On', lookup('Box__c', 'Cascade')),
  field('Tag__c.Near__c', 'Near', lookup('Box__c', 'SetNull')),
  field('Tag__c.Holds__c', 'Holds', lookup('Box__c', 'Restrict')),
];

let p: TestPlatform;
let heard: ((ctx: RunContext, id: string) => Promise<void>) | null = null;
let isAsked = 0;
const listener: SaveHook = {
  name: 'hears a delete',
  hearsDelete: async (_ctx, name) => { isAsked += 1; return heard !== null && name === 'Lead'; },
  afterDelete: async (ctx, change) => { await heard?.(ctx, change.record.id); },
};
beforeAll(async () => { p = await testPlatform([...CRM, ...LINKED], { hooks: [listener] }); });
afterAll(() => p.db.close());

/** Small numbers that look random and are the same in every run. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor(state / 65_536) % sides;
  };
}

type Way = (ctx: RunContext, ids: readonly string[]) => Promise<ReadonlyMap<string, unknown>>;
const together: Way = (ctx, ids) => p.records.removeMany(ctx, 'Box__c', ids);
const oneByOne: Way = async (ctx, ids) => {
  const refused = new Map<string, unknown>();
  for (const id of ids) await p.records.remove(ctx, 'Box__c', id).catch((error: unknown) => { refused.set(id, (error as SaveError).errors); });
  return refused;
};

/** Everything that is stored after deleting, with the root of each deletion in place of its made-up id. What was done is undone again. */
function stored(way: Way, ids: readonly string[]): Promise<unknown> {
  return rolledBack(p.db, async (db) => {
    const refused = await way({ ...p.ctx(), db }, ids);
    const rows = async (sql: string) => (await db.query(sql)).rows;
    const all = [
      ...await rows('SELECT * FROM o_box__c ORDER BY id'), ...await rows('SELECT * FROM o_tag__c ORDER BY id'),
      ...await rows('SELECT deletion_id, object, record_id, field, old_value FROM crm_cleared_lookups ORDER BY record_id, field'),
    ];
    const roots = new Map(all.filter((r) => r['_deletion_root'] === true).map((r) => [r['_deletion_id'], r['id']]));
    return { refused: [...refused], all: all.map((r) => ({ ...r, ...('_deletion_id' in r && { _deletion_id: roots.get(r['_deletion_id']) ?? r['_deletion_id'] }), ...('deletion_id' in r && { deletion_id: roots.get(r['deletion_id']) })})) };
  });
}

describe('deleting many records at once', () => {
  it('leaves exactly what deleting them one after the other leaves, however they hang together', async () => {
    let refusals = 0;
    for (let round = 1; round <= 30; round++) {
      const roll = dice(round);
      await p.db.query('DELETE FROM o_box__c');
      await p.db.query('DELETE FROM o_tag__c');
      const boxes: string[] = [];
      const some = (chance: number): string | null => (boxes.length > 0 && roll(chance) === 0 ? boxes[roll(boxes.length)]! : null);
      // From hardly linked to thoroughly.
      const chance = 2 + round % 9;
      for (let i = 0; i < 14; i++) {
        const made = await p.records.create(p.ctx(), 'Box__c', { Name: `Box ${i}`, Inside__c: some(chance), Beside__c: some(chance), Under__c: some(chance * 2) });
        boxes.push(made.id);
      }
      for (let i = 0; i < 8; i++) await p.records.create(p.ctx(), 'Tag__c', { Name: `Tag ${i}`, On__c: some(chance), Also_On__c: some(chance), Near__c: some(2), Holds__c: some(chance * 3) });
      await p.records.remove(p.ctx(), 'Box__c', boxes[13]!).catch(() => undefined);
      const ids = boxes.filter(() => roll(4) > 0).sort(() => roll(3) - 1);

      const expected = await stored(oneByOne, ids) as { refused: unknown[] };
      refusals += expected.refused.length;
      expect(await stored(together, ids), `round ${round}`).toEqual(expected);
    }
    expect(refusals).toBeGreaterThan(20);
  });

  it('brings each one back alone, with what went with it', async () => {
    const [one, two] = [await p.records.create(p.ctx(), 'Box__c', { Name: 'One' }), await p.records.create(p.ctx(), 'Box__c', { Name: 'Two' })];
    const tags = [];
    for (const { id } of [one, two]) tags.push(await p.records.create(p.ctx(), 'Tag__c', { Name: 'Tag', On__c: id }), await p.records.create(p.ctx(), 'Tag__c', { Name: 'Near', Near__c: id }));
    expect((await p.records.removeMany(p.ctx(), 'Box__c', [one.id, two.id])).size).toBe(0);
    await p.records.undelete(p.ctx(), 'Box__c', two.id);
    const now = await Promise.all(tags.map(async (t) => (await p.records.get(p.ctx(), 'Tag__c', t.id, ['On__c', 'Near__c']))?.values));
    expect(now).toEqual([undefined, { On__c: null, Near__c: null }, { On__c: two.id, Near__c: null }, { On__c: null, Near__c: two.id }]);
    expect(await p.records.get(p.ctx(), 'Box__c', one.id)).toBeNull();
  });

  it('asks the database as often for a hundred records as for ten', async () => {
    const queriesFor = async (many: number): Promise<number> => {
      const saved = await p.records.saveMany(p.ctx(), 'Lead', Array.from({ length: many }, (_, i) => ({ values: lead(`Fast ${i}`) })));
      const ids = saved.map((s) => s.id!);
      let asked = 0;
      await p.records.transaction(p.ctx(), async (ctx) => {
        const db = { ...ctx.db, query: (sql: string, params?: readonly unknown[]) => { asked += 1; return ctx.db.query(sql, params); } } as typeof ctx.db;
        // The savepoint is of the real transaction, so what runs in it is counted through a plain one.
        await p.records.removeMany({ ...ctx, db: { inTransaction: true, query: db.query } as typeof ctx.db }, 'Lead', ids);
      });
      expect(await p.records.count(p.ctx(), { object: 'Lead', fields: [], filters: [{ field: 'Id', operator: 'in', value: ids }] })).toBe(0);
      return asked;
    };
    const ten = await queriesFor(10);
    expect(ten).toBeGreaterThan(5);
    expect(await queriesFor(100)).toBe(ten);
  });

  it('takes turns when something runs after a delete, which then finds the later ones still there and can keep one', async () => {
    const saved = await p.records.saveMany(p.ctx(), 'Lead', ['A', 'B', 'C', 'D'].map((name) => ({ values: lead(`Turn ${name}`) })));
    const ids = saved.map((s) => s.id!);
    const left: number[] = [];
    heard = async (ctx, id) => {
      left.push(await p.records.count(ctx, { object: 'Lead', fields: [], filters: [{ field: 'Id', operator: 'in', value: ids }] }));
      if (id === ids[1]) throw new SaveError([{ field: null, code: 'FIELD_CUSTOM_VALIDATION_EXCEPTION', message: 'This one stays.' }]);
    };
    try {
      const refused = await p.records.removeMany(p.ctx(), 'Lead', ids);
      expect([...refused].map(([id, errors]) => [id, errors[0]!.message])).toEqual([[ids[1], 'This one stays.']]);
      expect(left).toEqual([3, 2, 2, 1]);
      expect(await p.records.get(p.ctx(), 'Lead', ids[1]!)).not.toBeNull();
    } finally {
      heard = null;
    }
    const before = isAsked;
    await p.records.removeMany(p.ctx(), 'Lead', ids);
    expect(isAsked).toBe(before + 1);
  });

  it('refuses users, one that is gone and one that is named twice as one delete after the other does', async () => {
    const [a, b] = [await p.records.create(p.ctx(), 'Lead', lead('Gone')), await p.records.create(p.ctx(), 'Lead', lead('Twice'))];
    await p.records.remove(p.ctx(), 'Lead', a.id);
    const codes = async (name: string, ids: string[]) => [...await p.records.removeMany(p.ctx(), name, ids)].map(([id, errors]) => [id, errors[0]!.code]);
    expect(await codes('Lead', [a.id, b.id])).toEqual([[a.id, 'ENTITY_IS_DELETED']]);
    const c = await p.records.create(p.ctx(), 'Lead', lead('Twice'));
    expect(await codes('Lead', [c.id, c.id])).toEqual([[c.id, 'ENTITY_IS_DELETED']]);
    expect(await codes('User', [person().id])).toEqual([[person().id, 'INSUFFICIENT_ACCESS_OR_READONLY']]);
    expect(await codes('Lead', [])).toEqual([]);
  });

  it('leaves a record out of the caller\'s reach where it is, in the words of one that is gone, whichever way the list goes', async () => {
    const saved = await p.records.saveMany(p.ctx(), 'Lead', ['Near One', 'Far', 'Near Two'].map((name) => ({ values: lead(name, { City: name === 'Far' ? 'Elsewhere' : 'Here' }) })));
    const [one, far, two] = saved.map((s) => s.id!);
    const reach: RunContext['reach'] = (object, alias) => (object === 'Lead' ? `${alias}.city = 'Here'` : null);
    const never = `${far!.slice(0, 3)}000000000000ZZZ`;
    const refused = await p.records.removeMany({ ...p.ctx(), reach }, 'Lead', [one!, far!, never, two!]);
    expect([...refused]).toEqual([[far, refused.get(never)], [never, [expect.objectContaining({ code: 'ENTITY_IS_DELETED' })]]]);
    expect([await p.records.get(p.ctx(), 'Lead', one!), await p.records.get(p.ctx(), 'Lead', two!)]).toEqual([null, null]);
    expect(await p.records.get(p.ctx(), 'Lead', far!)).not.toBeNull();
    await expect(p.records.remove({ ...p.ctx(), reach }, 'Lead', far!)).rejects.toMatchObject({ errors: refused.get(never) });
  });
});
