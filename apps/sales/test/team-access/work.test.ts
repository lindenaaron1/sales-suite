import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JsonObject } from '@sales-suite/platform';
import type { NotSentView } from '@sales-suite/platform/api';
import type { FlowRunView } from '@sales-suite/platform/automation';
import { runJob } from '../../src/jobs/jobs.js';
import { MONDAY } from '../server/world.js';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Work that the server does later in somebody's name: it is theirs, with what they may see at that moment. */
let world: TeamWorld;
const HOUR = 3_600_000;
const REPORT = '/subscriptions/report/Open_Leads_by_Status';
const NOON = { frequency: 'daily', weekdays: [], monthDay: 1, hour: 12, email: true };
const SECRET = 'Yellowpine Works';

const to = (targetReference: string): JsonObject => ({ targetReference });
const text = (stringValue: string): JsonObject => ({ stringValue });
/** Marks every lead of a city that the automation finds, at once or an hour after the person's click. */
const marking = (name: string, city: string, waits: boolean) => ({
  kind: 'flow' as const, name, label: name, active: true, body: {
    processType: 'Flow', status: 'Active', start: { connector: to('Ask') },
    screens: [{ name: 'Ask', label: 'Ask', connector: to(waits ? 'Wait' : 'Mark'), fields: [{ name: 'Said', fieldType: 'DisplayText', fieldText: 'Mark them?' }] }],
    ...(waits && { waits: [{ name: 'Wait', label: 'Wait', waitEvents: [{ name: 'Later', label: 'Later', offset: 1, offsetUnit: 'Hours', connector: to('Mark') }] }] }),
    recordUpdates: [{
      name: 'Mark', label: 'Mark', object: 'Lead', filterLogic: 'and', filters: [{ field: 'City', operator: 'EqualTo', value: text(city) }],
      inputAssignments: [{ field: 'Description', value: text(`Marked by ${name}`) }],
    }],
  } as JsonObject,
});

const leadIn = (city: string, owner: Person, company = `${owner} of ${city}`): Promise<string> => world.make('Lead', { LastName: `${owner} ${city}`, Company: company, City: city }, owner);
const marked = async (id: string): Promise<string | null> => (await world.as('ada').good('GET', `/records/Lead/${id}?fields=Description`)).values.Description ?? null;
const written = async (who: Person): Promise<NotSentView['items']> => (await world.as(who).good<NotSentView>('GET', '/not-sent')).items;
const wait = (ms: number): void => { world.clock.now = new Date(world.clock.now.getTime() + ms); };
const click = async (who: Person, name: string): Promise<FlowRunView> => {
  const first: FlowRunView = await world.as(who).good('POST', `/flows/${name}/start`, { recordId: null });
  return world.as(who).good('POST', `/flows/runs/${first.runId}/next`, { step: first.step, values: {} });
};

beforeAll(async () => {
  world = await teamWorld();
  await world.core.platform.designs.seed(world.core.systemContext('migration'), [marking('Mark_Now', 'Nowville', false), marking('Mark_Later', 'Laterville', true)], { existing: 'replace' });
  for (const who of ['a1', 'b1', 'ma'] as const) await world.core.platform.records.update(world.core.systemContext('migration'), 'User', world.id[who], { Email: `${who}@example.com` });
}, 180_000);
afterAll(() => world.close());

describe('an automation that a person clicks through', () => {
  it('finds and changes only what that person reaches', async () => {
    const [mine, theirs, below] = [await leadIn('Nowville', 'a1'), await leadIn('Nowville', 'b1', SECRET), await leadIn('Nowville', 'a2')];
    const done = await click('a1', 'Mark_Now');
    expect(JSON.stringify(done)).not.toContain(SECRET);
    expect([await marked(mine), await marked(theirs), await marked(below)]).toEqual(['Marked by Mark_Now', null, null]);
    // The manager above both reps reaches both, and still not the other team's.
    await click('ma', 'Mark_Now');
    expect([await marked(theirs), await marked(below)]).toEqual([null, 'Marked by Mark_Now']);
    await click('ada', 'Mark_Now');
    expect(await marked(theirs)).toBe('Marked by Mark_Now');
  });

  it('goes on after waiting as that person, not as the server', async () => {
    world.clock.now = MONDAY;
    const [mine, theirs] = [await leadIn('Laterville', 'a1'), await leadIn('Laterville', 'b1', SECRET)];
    await click('a1', 'Mark_Later');
    expect([await marked(mine), await marked(theirs)]).toEqual([null, null]);
    wait(2 * HOUR);
    expect(await runJob(world.core, 'scheduled-automations')).toBe('done');
    expect([await marked(mine), await marked(theirs)]).toEqual(['Marked by Mark_Later', null]);
  });

  it('stops while it waits when the person is switched off, and says so in the log of the automations', async () => {
    world.clock.now = MONDAY;
    const [mine, theirs] = [await leadIn('Laterville', 'b2'), await leadIn('Laterville', 'b1', SECRET)];
    await click('b2', 'Mark_Later');
    await world.set('b2', { state: 'off' });
    wait(2 * HOUR);
    expect(await runJob(world.core, 'scheduled-automations')).toBe('done');
    await world.core.automation.idle();
    expect([await marked(mine), await marked(theirs)]).toEqual([null, null]);
    expect((await world.core.db.query("SELECT 1 FROM crm_flow_jobs WHERE flow = 'Mark_Later'")).rows).toEqual([]);
    const failures = await world.core.automation.failures(world.core.systemContext(), { flow: 'Mark_Later' });
    expect(failures.map((f) => f.message)).toEqual([expect.stringContaining('is not here any more')]);
    // Switched on again, nothing of it comes back.
    await world.set('b2', { state: 'active' });
    wait(HOUR);
    await runJob(world.core, 'scheduled-automations');
    expect(await marked(mine)).toBeNull();
  });
});

describe('a subscription to a report', () => {
  it('is worked out for each person with what they see, and written down for them alone', async () => {
    world.clock.now = MONDAY;
    await world.core.db.query('DELETE FROM crm_not_sent');
    for (const owner of ['a1', 'a1', 'b1', 'b1', 'b1'] as const) await world.make('Lead', { LastName: `Sub ${owner}`, Company: 'Subscribed Co', Status: 'New' }, owner);
    const all = (await world.as('ada').good('POST', '/query', { object: 'Lead', fields: ['Id'], filters: [{ field: 'IsConverted', operator: 'equals', value: false }], withTotal: true, limit: 1 })).total;
    const count = async (who: Person): Promise<number> => (await world.as(who).good('POST', '/query', { object: 'Lead', fields: ['Id'], filters: [{ field: 'IsConverted', operator: 'equals', value: false }], withTotal: true, limit: 1 })).total;
    const [ofA1, ofB1] = [await count('a1'), await count('b1')];
    expect(ofA1).toBeLessThan(all);
    expect(ofB1).not.toBe(ofA1);
    for (const who of ['a1', 'b1', 'ada'] as const) expect((await world.as(who).call('PUT', REPORT, NOON)).status, who).toBe(200);
    wait(HOUR + 60_000);
    expect(await runJob(world.core, 'subscriptions')).toBe('done');

    const [forA1, forB1] = [await written('a1'), await written('b1')];
    expect(forA1).toMatchObject([{ origin: 'subscription', to: ['a1@example.com'] }]);
    expect(forA1[0]!.text).toContain(`Total Records: ${ofA1}`);
    expect(forB1).toMatchObject([{ origin: 'subscription', to: ['b1@example.com'] }]);
    expect(forB1[0]!.text).toContain(`Total Records: ${ofB1}`);
    // An admin has every e-mail that was written down, with their own figures in their own.
    const forAdmin = await written('ada');
    expect(forAdmin).toHaveLength(3);
    expect(forAdmin.some((mail) => mail.text.includes(`Total Records: ${all}`))).toBe(true);

    // Deleting them is the same: each their own.
    await world.as('a1').good('DELETE', '/not-sent');
    expect([(await written('a1')).length, (await written('b1')).length, (await written('ada')).length]).toEqual([0, 1, 2]);
  });

  it('ends for somebody who was switched off, and for a role without reports', async () => {
    world.clock.now = new Date(MONDAY.getTime() + 24 * HOUR);
    await world.core.db.query('DELETE FROM crm_not_sent');
    await world.core.db.query('DELETE FROM crm_subscriptions');
    for (const who of ['a1', 'b1', 'ma'] as const) expect((await world.as(who).call('PUT', REPORT, NOON)).status, who).toBe(200);
    await world.set('b1', { state: 'off' });
    await world.core.db.query(`INSERT INTO team_roles (id, label, description, admin, rights, place)
      VALUES ('reader', 'Reader', 'Made up for this test.', false, '{"objects": {}, "others": {"see": true}, "program": {"reports": false}}', 9)`);
    await world.set('a1', { role: 'reader' });
    expect((await world.as('a1').call('GET', '/subscriptions')).status).toBe(403);
    expect((await world.as('a1').call('POST', '/reports/run', { body: { name: 'Leads', reportType: 'Lead', format: 'Tabular', columns: [{ field: 'LastName' }] } })).status).toBe(403);
    wait(HOUR + 60_000);
    expect(await runJob(world.core, 'subscriptions')).toBe('done');
    const all = await written('ada');
    expect(all.map((mail) => mail.to)).toEqual([['ma@example.com']]);
    await world.set('b1', { state: 'active' });
    await world.set('a1', { role: 'rep' });
  });
});
