import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serverWorld, type ServerWorld } from './world.js';

const REPORTS = ['Open_Leads_by_Status', 'Pipeline_by_Stage', 'Closed_Won_This_Quarter', 'Tasks_Due'];

describe('a new installation', () => {
  let world: ServerWorld;
  beforeAll(async () => { world = await serverWorld(); }, 120_000);
  afterAll(() => world.close());
  const count = async (object: string) => world.core.platform.records.count(world.core.systemContext(), { object, fields: ['Id'] });
  const good = async (method: string, path: string, body?: unknown) => {
    const answer = await world.call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
    return answer.body;
  };

  it('holds one made-up lead, the owner, and nothing else', async () => {
    const objects = await world.core.platform.records.objects(world.core.systemContext());
    const filled: Record<string, number> = {};
    for (const { name } of objects) { const n = await count(name); if (n > 0) filled[name] = n; }
    expect(filled).toEqual({ Lead: 1, User: 1 });
    const { records } = await good('POST', '/lists/Lead/AllOpenLeads/query', {});
    expect(records).toHaveLength(1);
    const { record } = await good('GET', `/records/Lead/${records[0].id}`).then((view) => ({ record: view.record ?? view }));
    expect(record.values).toMatchObject({ Name: 'TEST LEAD (delete me)', Company: 'Example Test Company', Email: 'test@example.com', Phone: '555-0100', Description: 'This is a made-up test lead. You can delete it.', Status: 'New' });
  });

  it('opens every tab', async () => {
    const { tabs } = await good('GET', '/session');
    expect(tabs).toHaveLength(17);
    for (const { body } of tabs) if (body.object && body.object !== 'Event' && body.object !== 'Note') expect((await good('GET', `/lists/${body.object}`)).lists.length).toBeGreaterThan(0);
    await good('GET', '/pages/home');
    await good('GET', '/notes');
    await good('GET', '/calendars');
    await good('GET', '/calendars/items?from=2026-12-01&to=2026-12-31');
  });

  it('deletes the made-up lead for good, and never makes it again', async () => {
    expect(await good('GET', '/sample-data')).toEqual({ there: true });
    expect(await good('DELETE', '/sample-data')).toEqual({ there: false });
    expect(await good('GET', '/sample-data')).toEqual({ there: false });
    expect(await count('Lead')).toBe(0);
    expect((await good('GET', '/recycle-bin')).items).toEqual([]);
    const { fillIn } = await import('../../src/server/core/core.js');
    await fillIn(world.core);
    expect(await count('Lead')).toBe(0);
  });

  it('shows its lists, reports and dashboard when there is nothing to show', async () => {
    for (const { name, lists } of await Promise.all(['Lead', 'Account', 'Contact', 'Opportunity', 'Campaign', 'Task', 'Event'].map(async (name) => ({ name, lists: (await good('GET', `/lists/${name}`)).lists })))) {
      for (const list of lists) expect((await good('POST', `/lists/${name}/${list.name}/query`, {})).records, `${name} ${list.name}`).toEqual([]);
    }
    for (const name of REPORTS) await good('GET', `/reports/${name}`);
    await good('GET', '/dashboards/Sales_Overview');
  });

  it('takes the name and the e-mail address of its owner', async () => {
    expect((await good('GET', '/session')).user).toMatchObject({ id: world.me, name: 'Owner', email: '' });
    await good('PATCH', `/records/User/${world.me}`, { values: { FirstName: 'Olive', LastName: 'Example', Title: 'Sales', Email: 'olive@example.com', Phone: '555-0101' } });
    expect((await good('GET', '/session')).user).toMatchObject({ id: world.me, name: 'Olive Example', firstName: 'Olive', email: 'olive@example.com' });
    await good('PATCH', `/records/User/${world.me}`, { values: { Email: null } });
    expect((await good('GET', '/session')).user.email).toBe('');
    expect((await world.call('PATCH', `/records/User/${world.me}`, { values: { Email: 'no address' } })).status).toBe(400);
  });

  it('goes the whole way from a lead to a won opportunity with a follow-up task', async () => {
    const lead = await good('POST', '/records/Lead', { values: { FirstName: 'Robin', LastName: 'Example', Company: 'Made-up Company', Email: 'robin@example.com' } });
    await good('PATCH', `/records/Lead/${lead.id}`, { values: { Status: 'Contacted' } });
    const settings = await good('GET', '/leads/convert-settings');
    const made = await good('POST', `/leads/${lead.id}/convert`, {
      account: { create: { Name: 'Made-up Company' } }, contact: { create: { FirstName: 'Robin', LastName: 'Example' } }, opportunity: { create: { Name: 'Made-up deal', StageName: 'Prospecting', CloseDate: '2026-12-30', Amount: 1200 } },
      ownerId: world.me, convertedStatus: 'Converted',
    });
    expect(settings).toBeTruthy();
    expect(Object.values(made).every((id) => typeof id === 'string')).toBe(true);
    const pipeline = await good('GET', '/reports/Pipeline_by_Stage');
    expect(JSON.stringify(pipeline)).toContain('Made-up deal');
    await good('PATCH', `/records/Opportunity/${made.opportunityId}`, { values: { StageName: 'Closed Won' } });
    await world.core.automation.idle();
    const { records: tasks } = await world.core.platform.records.query(world.core.systemContext(), { object: 'Task', fields: ['Subject', 'ActivityDate', 'WhatId', 'OwnerId', 'Status'] });
    expect(tasks.map((t) => t.values)).toEqual([expect.objectContaining({ Subject: 'Follow up: Made-up deal', ActivityDate: '2026-12-28', WhatId: made.opportunityId, OwnerId: world.me, Status: 'Not Started' })]);
    // Saving it once more makes no second task.
    await good('PATCH', `/records/Opportunity/${made.opportunityId}`, { values: { NextStep: 'Send thanks' } });
    await world.core.automation.idle();
    expect(await count('Task')).toBe(1);
    expect(JSON.stringify(await good('GET', '/reports/Closed_Won_This_Quarter'))).toContain('Made-up deal');
    for (const object of ['Account', 'Contact', 'Opportunity'] as const) await good('GET', `/pages/record/${object}/${made[`${object.toLowerCase()}Id`]}`);
  });
});
