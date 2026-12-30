import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { walk } from './ask.js';
import { noFaults, wordsIn } from './hunt.js';
import { JOINED, WAITS } from './parts.js';
import { ACTIVE, baitOf, PEOPLE, wordOf } from './people.js';
import { ROUTES } from './routes.js';
import { teamWorld, type Ids, type TeamWorld } from './world.js';

/** Every route, asked by everybody with everything of everybody else. */
describe.skipIf(!JOINED)(`every route, asked by everybody${WAITS}`, { timeout: 300_000 }, () => {
  let world: TeamWorld;
  beforeAll(async () => { world = await teamWorld(); }, 600_000);
  afterAll(() => world?.close());

  it('nobody saw anything of others while they were at work', () => {
    noFaults(world.leaks());
  });

  describe('who finds which records', () => {
    const FOUND: readonly (readonly [string, readonly (keyof Ids)[]])[] = [
      ['Lead', ['lead', 'spare']], ['Account', ['account']], ['Contact', ['contact']], ['Opportunity', ['opportunity']], ['Campaign', ['campaign']], ['CampaignMember', ['member']], ['Task', ['task', 'done', 'cross']], ['Event', ['event']],
      ['Note', ['note', 'severalNote']], ['EmailMessage', ['email']], ['Plank__c', ['plank']], ['Boat__c', ['boat']], ['ActionableList', ['list']], ['ContentDocument', ['document', 'looseDocument']], ['FeedItem', ['post', 'poll']], ['FeedComment', ['comment']],
    ];
    it.each(FOUND)('%s: exactly those in reach, and their number', async (object, names) => {
      for (const who of ACTIVE) {
        // The app of the boats is not switched on for this person, so there are none.
        const none = who === 'a2' && /^(Boat|Plank)__c$/.test(object);
        const { status, body } = await world.as[who].ask('POST', '/query', { object, fields: ['Id'], limit: 2000, withTotal: true });
        if (none) {
          expect(status, `${who} asks for ${object}`).toBe(404);
          continue;
        }
        expect(status, `${who} asks for ${object}: ${JSON.stringify(body)}`).toBe(200);
        const found: readonly string[] = body.records.map((r: { id: string }) => r.id);
        const wanted = PEOPLE.flatMap((p) => names.map((name) => world.targets[p].ids[name])).filter((id) => world.known.get(id)!.readers.has(who));
        expect(found.filter((id) => world.known.has(id)).sort(), `${who} finds these of ${object}`).toEqual(wanted.sort());
        expect(body.total, `${who}: the number of ${object}`).toBe(found.length);
        if (who !== 'admin') expect(found.filter((id) => !world.known.has(id) && object !== 'Task'), `${who} finds records of ${object} that are nobody's here`).toEqual([]);
      }
    });

    it('people see their own words where they should', async () => {
      for (const who of ACTIVE) {
        const own = await world.as[who].must('POST', '/query', { object: 'Lead', fields: ['LastName', 'Company', 'Email'], search: baitOf(who) });
        expect(JSON.stringify(own), who).toContain(wordOf('secret', who));
        for (const path of [`/search?q=${baitOf(who)}`, '/recycle-bin', `/activities/${world.targets[who].ids.lead}`, '/notes?list=all', '/feed/all', '/calendars/items?from=2026-12-20&to=2027-01-02', '/reports/Every_Lead', '/not-sent']) {
          expect(JSON.stringify(await world.as[who].must('GET', path)), `${who}: ${path}`).toContain(wordOf('secret', who));
        }
      }
    });
  });

  describe.each(ROUTES.filter((row) => !row.apart).map((row) => [row.route, row] as const))('%s', (_, row) => {
    it('gives everybody what is theirs, and nothing else', async () => {
      const faults = await walk(world, row, ACTIVE);
      noFaults([...faults, ...world.leaks()]);
    });
  });

  describe('once reps may build, import and export', () => {
    beforeAll(async () => { await world.setRole('Rep', { program: { builder: true }, record: { import: true, export: true } }); });
    const more = ROUTES.filter(({ need, apart }) => !apart && ['builder', 'import', 'export'].includes(need));
    it.each(more.map((row) => [row.route, row] as const))('%s shows them no more records than before', async (_, row) => {
      const faults = await walk(world, row, ['a1', 'b2'], { may: () => true });
      noFaults([...faults, ...world.leaks()]);
    });
  });

  it('nothing of a person, no password, key or code came into the log of the server', () => {
    const log = JSON.stringify(world.server.log);
    expect(wordsIn(log, 'stranger')).toEqual([]);
    expect(PEOPLE.filter((who) => log.includes(baitOf(who)))).toEqual([]);
    expect(world.secrets.filter((secret) => log.includes(secret))).toEqual([]);
  });
});
