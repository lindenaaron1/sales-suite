import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lead, testPlatform, type TestPlatform } from '../support/platform.js';

/** In the order of their bytes. By the rules of a language, the small a would come first. */
const IDS = ['a010000000000009AA', 'a01000000000000BAA', 'a01000000000000ZAA', 'a01000000000000aAA'];

let p: TestPlatform;
beforeAll(async () => {
  p = await testPlatform();
  for (const id of [IDS[2], IDS[3], IDS[0], IDS[1]]) await p.db.query("INSERT INTO o_zone__c (id, name, offset__c) VALUES ($1, 'Same', -6)", [id]);
});
afterAll(() => p.db.close());

/** How the database would read a statement when it uses an index wherever it can. */
const plan = (sql: string): Promise<string> => p.db.transaction(async (tx) => {
  for (const other of ['seqscan', 'hashjoin', 'mergejoin', 'sort']) await tx.query(`SET LOCAL enable_${other} = off`);
  const { rows } = await tx.query<Record<string, string>>(`EXPLAIN ${sql}`);
  return rows.map((r) => r['QUERY PLAN']).join('\n');
});

describe('the order of ids', () => {
  const zones = async (direction: 'asc' | 'desc') =>
    (await p.records.query(p.ctx(), { object: 'Zone__c', fields: ['Name'], sort: [{ field: 'Offset__c', direction }] })).records.map((r) => r.id);

  it('is by bytes on every server, for records that tie in a sort', async () => {
    expect(await zones('asc')).toEqual(IDS);
    expect(await zones('desc')).toEqual([...IDS].reverse());
  });

  it('is the same for a lookup, and in SQL written by hand', async () => {
    for (const id of [IDS[3]!, IDS[1]!, IDS[2]!]) await p.records.create(p.ctx(), 'Lead', lead('Tie Co', { Zone__c: id }));
    const byLookup = await p.records.query(p.ctx(), { object: 'Lead', fields: ['Zone__c'], sort: [{ field: 'Zone__c', direction: 'asc' }] });
    expect(byLookup.records.map((r) => r.values['Zone__c'])).toEqual(IDS.slice(1));
    const { rows } = await p.db.query<{ id: string }>('SELECT z.id FROM o_lead l JOIN o_zone__c z ON z.id = l.zone__c ORDER BY z.id');
    expect(rows.map((r) => r.id)).toEqual(IDS.slice(1));
  });

  it('is set on ids and lookups only: a text column keeps the order of the database', async () => {
    const { rows } = await p.db.query<{ name: string }>(
      `SELECT a.attname AS name FROM pg_attribute a JOIN pg_collation c ON c.oid = a.attcollation
       WHERE a.attrelid = 'o_lead'::regclass AND a.attnum > 0 AND c.collname = 'C'`);
    const names = rows.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['id', 'ownerid', 'zone__c']));
    for (const text of ['company', 'lastname', 'city', '_search']) expect(names).not.toContain(text);
  });

  it('leaves the indexes in use for lists of ids, joins and the ties of a list', async () => {
    expect(await plan("SELECT id FROM o_zone__c WHERE id = ANY(ARRAY['a', 'b']::text[])")).toContain('Index Cond: (id = ANY');
    // PostgreSQL writes the list's text with a cast: `(x.id)::text`.
    expect(await plan("SELECT z.name FROM unnest(ARRAY['a', 'b']::text[]) AS x(id) JOIN o_zone__c z ON z.id = x.id")).toMatch(/Index Cond: \(id = \(?x\.id/);
    expect(await plan("SELECT id FROM o_lead WHERE zone__c = ANY(ARRAY['a', 'b']::text[])")).toContain('Index Cond: (zone__c = ANY');
    expect(await plan('SELECT z.name FROM crm_field_history h JOIN o_zone__c z ON z.id = h.record_id')).toMatch(/Index Cond: \(id = \(?h\.record_id/);
    expect(await plan('SELECT t.id FROM o_lead t ORDER BY t.createddate ASC NULLS FIRST, t.id ASC LIMIT 50')).not.toContain('Sort');
  });
});
