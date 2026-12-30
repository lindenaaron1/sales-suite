import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type TeamWorld } from './world.js';

/** A report type about an object that a role doesn't see is not there for its people. `a2` works without opportunities. */
let world: TeamWorld;

const JOINED = {
  name: 'Leads and deals', format: 'MultiBlock', reportType: 'Lead', showDetails: true,
  block: [{ name: 'Leads', reportType: 'Lead', columns: [{ field: 'Company' }] }, { name: 'Deals', reportType: 'Opportunity', columns: [{ field: 'Name' }] }],
};
const CLOSED = ['Opportunity', 'Account$Opportunity.AccountId'] as const;

beforeAll(async () => {
  world = await teamWorld({ wide: true });
  await world.set('a2', { role: 'lean' });
  await world.make('Opportunity', { Name: 'Larkspur deal', StageName: 'Prospecting', CloseDate: '2027-02-28', Amount: 4242 }, 'a2');
  await world.as('ada').good('POST', '/builder/designs', { kind: 'report', name: 'Leads_And_Deals', label: 'Leads and deals', body: JOINED });
}, 180_000);
afterAll(() => world.close());

describe('a report type about an object the role doesn\'t see', () => {
  it('is answered like one that never was, and is there for everybody else', async () => {
    const never = await world.as('a2').call('GET', '/report-types/Nothing_Here');
    expect(never.status).toBe(400);
    for (const type of CLOSED) {
      const answer = await world.as('a2').call('GET', `/report-types/${encodeURIComponent(type)}`);
      expect(answer.status, type).toBe(never.status);
      expect(JSON.stringify(answer.body), type).toBe(JSON.stringify(never.body).replace('Nothing_Here', type));
      for (const who of ['a1', 'ada'] as const) expect((await world.as(who).call('GET', `/report-types/${encodeURIComponent(type)}`)).status, `${who} ${type}`).toBe(200);
    }
  });

  it('names no field of it in a type that is open: nothing is offered through a lookup to it', async () => {
    const labels = async (who: 'a1' | 'a2'): Promise<string[]> => (await world.as(who).good('GET', '/report-types/OpportunityContactRole')).sections.map((s: { label: string }) => s.label);
    expect((await labels('a1')).filter((label) => label.endsWith(': Opportunity'))).toHaveLength(1);
    expect((await labels('a2')).filter((label) => label.endsWith(': Opportunity'))).toEqual([]);
  });

  it('has no reports in the list, and none of them opens or runs', async () => {
    const listed = async (who: 'a1' | 'a2'): Promise<string[]> => (await world.as(who).good('GET', '/reports')).map((r: { name: string }) => r.name);
    expect(await listed('a1')).toEqual(expect.arrayContaining(['Pipeline_by_Stage', 'Closed_Won_This_Quarter', 'Leads_And_Deals', 'Open_Leads_by_Status']));
    const theirs = await listed('a2');
    expect(theirs).toContain('Open_Leads_by_Status');
    for (const name of ['Pipeline_by_Stage', 'Closed_Won_This_Quarter', 'Leads_And_Deals']) expect(theirs, name).not.toContain(name);

    for (const name of ['Pipeline_by_Stage', 'Leads_And_Deals']) {
      const opened = await world.as('a2').call('GET', `/reports/${name}`);
      expect(opened.status, name).toBe(400);
      expect(JSON.stringify(opened.body), name).toContain('There is no report type named \\"Opportunity\\".');
      expect(JSON.stringify(opened.body), name).not.toMatch(/Larkspur|Amount|Stage/);
    }
    const run = await world.as('a2').call('POST', '/reports/run', { body: { name: 'x', format: 'Tabular', reportType: 'Opportunity', showDetails: true, columns: [{ field: 'Name' }] } });
    expect(run.status).toBe(400);
    expect(JSON.stringify(run.body)).toContain('There is no report type named \\"Opportunity\\".');
    expect((await world.as('a1').call('GET', '/reports/Pipeline_by_Stage')).status).toBe(200);
  });
});
