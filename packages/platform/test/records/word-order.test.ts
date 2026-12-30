import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db, RunContext } from '../../src/contracts.js';
import { PLATFORM_MIGRATIONS, readMigrations, renewWordOrder, splitStatements, type Migration } from '../../src/db/index.js';
import { firstCells, reportPlatform, type ReportPlatform } from '../reports/support.js';
import { lead } from '../support/platform.js';

/** As a person looks for them: an umlaut or accent stands beside its plain letter, and capitals don't count. */
const WORDS = ['10 Downing', '9 Lives', 'Aal', 'apple', 'Ärger', 'Éclair', 'élan', 'Öl', 'Oslo', 'Zebra', 'Zoë', 'zulu'];

let t: ReportPlatform;
beforeAll(async () => {
  t = await reportPlatform();
  const mixed = [...WORDS].sort((a, b) => (a.length - b.length) || (a < b ? 1 : -1));
  await t.records.saveMany(t.ctx('import'), 'Lead', mixed.map((word) => ({ values: lead(word, { City: word, State: 'Words' }) })));
});
afterAll(() => t.db.close());

const filters = [{ field: 'State', operator: 'equals' as const, value: 'Words' }];
const filter = { criteriaItems: [{ column: 'State', operator: 'equals', value: 'Words' }] };

describe('the order of words', () => {
  it('is the one of a dictionary in a list, both ways', async () => {
    const list = async (direction: 'asc' | 'desc') =>
      (await t.records.query(t.ctx(), { object: 'Lead', fields: ['Company'], filters, sort: [{ field: 'Company', direction }] })).records.map((r) => r.values['Company']);
    expect(await list('asc')).toEqual(WORDS);
    expect(await list('desc')).toEqual([...WORDS].reverse());
  });

  it('is the same in the rows and the groups of a report', async () => {
    expect(firstCells(await t.report({ columns: [{ field: 'Company' }], filter, sortColumn: 'Company' }))).toEqual(WORDS);
    const grouped = await t.report({ columns: [{ field: 'Company' }], filter, groupingsDown: [{ field: 'City' }] });
    expect(grouped.groupsDown.map((g) => g.label)).toEqual(WORDS);
    expect(firstCells(grouped)).toEqual(WORDS);
  });

  it('goes with finding a word in small or capital letters, whatever the setting of the database', async () => {
    const found = async (more: object) => (await t.records.query(t.ctx(), { object: 'Lead', fields: ['Company'], ...more })).records.map((r) => r.values['Company']);
    for (const typed of ['ärger', 'Ärger', 'ÄRGER']) {
      expect(await found({ search: typed }), typed).toEqual(['Ärger']);
      for (const operator of ['equals', 'contains', 'startsWith']) expect(await found({ filters: [{ field: 'Company', operator, value: typed }] }), typed).toEqual(['Ärger']);
      expect(await found({ filters: [{ field: 'Company', operator: 'in', value: [typed, 'nobody'] }] }), typed).toEqual(['Ärger']);
    }
  });

  it('comes from an index on a long list', async () => {
    await t.db.query(`INSERT INTO o_lead (id, company, lastname, isdeleted, createddate, lastmodifieddate, systemmodstamp)
      SELECT 'zz' || lpad(n::text, 16, '0'), 'Many ' || md5(n::text), 'Person', false, now(), now(), now() FROM generate_series(1, 20000) n`);
    await t.db.query('ANALYZE o_lead');
    const asked: [string, readonly unknown[]][] = [];
    const ctx = t.ctx();
    const db = { ...ctx.db, query: (sql: string, params: readonly unknown[] = []) => { asked.push([sql, params]); return ctx.db.query(sql, params); } } as Db;
    await t.records.query({ ...ctx, db } as RunContext, { object: 'Lead', fields: ['Company'], sort: [{ field: 'Company', direction: 'asc' }], limit: 50 });
    const [sql, params] = asked.find(([text]) => text.startsWith('WITH p'))!;
    const { rows } = await t.db.query<Record<string, string>>(`EXPLAIN ${sql}`, params);
    expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/Index Scan using s_o_lead_company/);
    await t.db.query("DELETE FROM o_lead WHERE id LIKE 'zz%'");
  });

  it('a word typed in the search box reads no record that does not have it', async () => {
    await t.db.query(`INSERT INTO o_lead (id, company, lastname, isdeleted, createddate, lastmodifieddate, systemmodstamp, _search)
      SELECT 'zz' || lpad(n::text, 16, '0'), 'Many', 'Person ' || md5(n::text), false, now(), now(), now(), 'many person ' || md5(n::text) FROM generate_series(1, 20000) n`);
    await t.records.create(t.ctx(), 'Lead', lead('Kept Co', { FirstName: null, LastName: 'Quillfeather Two' }));
    await t.db.query('VACUUM ANALYZE o_lead');
    const asked: [string, readonly unknown[]][] = [];
    const ctx = t.ctx();
    const db = { ...ctx.db, query: (sql: string, params: readonly unknown[] = []) => { asked.push([sql, params]); return ctx.db.query(sql, params); } } as Db;
    const found = async (text: string) => (await t.records.search({ ...ctx, db } as RunContext, text, { objects: ['Lead'] })).flatMap((f) => f.records.map((r) => r.values['Name']));
    for (const typed of ['quillf', 'QuillFeather t']) expect(await found(typed), typed).toEqual(['Quillfeather Two']);
    expect(await found('xylophone')).toEqual([]);
    const looked = asked.filter(([text]) => text.startsWith('WITH p') && text.includes('o_lead'));
    expect(looked).toHaveLength(6);
    for (const [sql, params] of looked) {
      const { rows } = await t.db.query<Record<string, string>>(`EXPLAIN ${sql}`, params);
      expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/Bitmap Index Scan on g_o_lead__search/);
    }
    await t.db.query("DELETE FROM o_lead WHERE id LIKE 'zz%' OR company = 'Kept Co'");
  });

  it('is built again when PostgreSQL brings other rules, and only then', async () => {
    expect(await t.db.transaction(renewWordOrder)).toBe(false);
    await t.db.query("UPDATE pg_collation SET collversion = '1' WHERE collname = 'crm_text'");
    expect(await t.db.transaction(renewWordOrder)).toBe(true);
    expect(await t.db.transaction(renewWordOrder)).toBe(false);
  });

  it('falls back to the order of the database where PostgreSQL has no ICU', async () => {
    const [{ sql }] = (await readMigrations(PLATFORM_MIGRATIONS, 'platform')) as [Migration];
    const make = splitStatements(sql).find((s) => s.includes('CREATE COLLATION'))!;
    await t.db.query(make.replaceAll('crm_text', 'crm_text_plain').replace('provider = icu', 'provider = missing'));
    const { rows } = await t.db.query('SELECT collprovider AS provider FROM pg_collation WHERE collname = $1', ['crm_text_plain']);
    expect(rows).toEqual([{ provider: 'c' }]);
    expect((await t.db.query("SELECT lower(('B') COLLATE crm_text_plain) AS word")).rows).toEqual([{ word: 'b' }]);
  });
});
