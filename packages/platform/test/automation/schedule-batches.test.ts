import { afterAll, beforeAll, expect, it } from 'vitest';
import { lead, person } from '../support/platform.js';
import { automation, flow, lit, ref, to, type TestAutomation } from './support.js';

let p: TestAutomation;
beforeAll(async () => { p = await automation(); });
afterAll(() => p.db.close());

it('a scheduled automation over many records holds only a batch of them at a time', async () => {
  await p.records.saveMany(p.ctx('import'), 'Lead', Array.from({ length: 600 }, (_, i) => ({ values: lead(`Many ${i}`, { City: 'Manyville' }) })));
  // A mark for each saved row: the transaction that saved it.
  await p.db.query('CREATE TABLE seen (tx bigint)');
  await p.db.query("CREATE FUNCTION note_tx() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO seen VALUES (txid_current()); RETURN NEW; END $$");
  await p.db.query('CREATE TRIGGER note_tx AFTER UPDATE ON o_lead FOR EACH ROW EXECUTE FUNCTION note_tx()');
  await p.use(flow('Nightly', {
    start: { triggerType: 'Scheduled', object: 'Lead', schedule: { frequency: 'Daily', startDate: '2026-12-21', startTime: '18:30:00.000Z' }, connector: to('Up'), filters: [{ field: 'City', operator: 'EqualTo', value: lit('Manyville') }] },
    recordUpdates: [{ name: 'Up', object: 'Lead', filters: [{ field: 'Id', operator: 'EqualTo', value: ref('$Record.Id') }], inputAssignments: [{ field: 'State', value: lit('Ohio') }] }],
  }));
  p.clock.now = new Date('2026-12-22T01:00:00.000Z');
  expect(await p.engine.runDue(p.ctx('job'), { user: async (_, id) => person(id) })).toBe(1);
  const { rows } = await p.db.query<{ n: number }>('SELECT count(*)::int AS n FROM seen GROUP BY tx');
  expect(rows.reduce((sum, r) => sum + r.n, 0)).toBe(600);
  expect(Math.max(...rows.map((r) => r.n))).toBeLessThanOrEqual(200);
}, 120_000);

it('a batch that could not be run is run again later, and the others are not run twice', async () => {
  await p.db.query("UPDATE o_lead SET state = NULL WHERE city = 'Manyville'");
  await p.db.query('TRUNCATE seen');
  await p.db.query('CREATE SEQUENCE broken_once');
  await p.db.query("CREATE FUNCTION broken_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.company = 'Many 450' AND nextval('broken_once') = 1 THEN RAISE EXCEPTION 'the disk is full' USING ERRCODE = '53100'; END IF; RETURN NEW; END $$");
  await p.db.query('CREATE TRIGGER broken_once BEFORE UPDATE ON o_lead FOR EACH ROW EXECUTE FUNCTION broken_once()');
  const saved = async () => (await p.db.query<{ n: number }>('SELECT count(*)::int AS n FROM seen')).rows[0]!.n;
  const due = () => p.engine.runDue(p.ctx('job'), { user: async (_, id) => person(id) });
  p.clock.now = new Date('2026-12-23T01:00:00.000Z');
  await due();
  expect(await saved()).toBe(400);
  p.clock.now = new Date('2026-12-23T01:10:00.000Z');
  await due();
  expect(await saved()).toBe(600);
  await due();
  expect(await saved()).toBe(600);
}, 120_000);
