import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FieldValue, RecordValues } from '@sales-suite/platform';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const made = async (object: string, values: RecordValues): Promise<string> => {
  const answer = await world.call('POST', `/records/${object}`, { values, allowDuplicate: true });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body.id;
};
const lead = (name: string): Promise<string> => made('Lead', { LastName: name, Company: `${name} Pens`, Email: `${name.toLowerCase()}@example.com` });
const read = async (object: string, id: string): Promise<RecordValues> => (await world.core.platform.records.get(world.core.systemContext(), object, id))!.values;
const members = async (field: string, id: string): Promise<{ id: string; values: Record<string, FieldValue> }[]> =>
  (await world.call('POST', '/query', { object: 'CampaignMember', fields: ['CampaignId', 'LeadId', 'ContactId', 'Status', 'HasResponded', 'FirstRespondedDate'], filters: [{ field, operator: 'equals', value: id }] })).body.records;

describe('campaign members', () => {
  it('adds leads and contacts once each, and tells what happened to the others', async () => {
    const campaign = await made('Campaign', { Name: 'Spring Mailing' });
    const [a, b] = [await lead('Quill'), await lead('Nib')];
    const path = `/campaigns/${campaign}/members`;
    expect((await world.call('POST', path, { object: 'Lead', ids: [a], status: 'Sent' })).body).toEqual({ added: 1, already: 0, changed: 0, refused: [] });
    expect((await world.call('POST', path, { object: 'Lead', ids: [a, b, b], status: 'Responded' })).body).toEqual({ added: 1, already: 1, changed: 0, refused: [] });
    expect((await members('LeadId', a))[0]!.values).toMatchObject({ Status: 'Sent', HasResponded: false, FirstRespondedDate: null });
    expect((await members('LeadId', b))[0]!.values).toMatchObject({ Status: 'Responded', HasResponded: true, FirstRespondedDate: '2026-12-21' });

    expect((await world.call('POST', path, { object: 'Lead', ids: [a, b], status: 'Responded', overwrite: true })).body).toEqual({ added: 0, already: 1, changed: 1, refused: [] });
    const contact = await made('Contact', { LastName: 'Inkwell' });
    expect((await world.call('POST', path, { object: 'Contact', ids: [contact], status: 'Sent' })).body.added).toBe(1);
    expect((await world.call('GET', `/records/Campaign/${campaign}`)).body.values).toMatchObject({ NumberOfLeads: 2, NumberOfContacts: 1, NumberOfResponses: 2 });
  });

  it('refuses the same person twice, a member without one, and a status that does not exist', async () => {
    const [campaign, who] = [await made('Campaign', { Name: 'Autumn Mailing' }), await lead('Blotter')];
    await made('CampaignMember', { CampaignId: campaign, LeadId: who });
    const again = await world.call('POST', '/records/CampaignMember', { values: { CampaignId: campaign, LeadId: who } });
    expect(again).toMatchObject({ status: 400, body: { message: expect.stringContaining('Already a campaign member.') } });
    expect((await world.call('POST', '/records/CampaignMember', { values: { CampaignId: campaign } })).body.message).toContain('Choose a lead or a contact.');
    expect((await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: [who], status: 'Sold' })).status).toBe(400);
    expect((await world.call('POST', `/campaigns/${who}/members`, { object: 'Lead', ids: [who], status: 'Sent' })).status).toBe(404);
  });

  it('changes the status of several and takes them out, only in their own campaign', async () => {
    const [campaign, other] = [await made('Campaign', { Name: 'Phone Week' }), await made('Campaign', { Name: 'Other Week' })];
    const leads = [await lead('Vellum'), await lead('Ream')];
    await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: leads, status: 'Responded' });
    const memberIds = (await members('CampaignId', campaign)).map((m) => m.id);
    expect((await world.call('POST', `/campaigns/${other}/members/remove`, { memberIds })).status).toBe(404);
    expect((await world.call('POST', `/campaigns/${campaign}/members/status`, { memberIds, status: 'Sent' })).body).toEqual({ changed: 2 });
    expect((await members('CampaignId', campaign)).map((m) => m.values['HasResponded'])).toEqual([false, false]);
    expect((await world.call('POST', `/campaigns/${campaign}/members/remove`, { memberIds: memberIds.slice(0, 1) })).body).toEqual({ removed: 1 });
    expect(await members('CampaignId', campaign)).toHaveLength(1);
    expect((await world.call('GET', `/records/Lead/${leads[0]}`)).status).toBe(200);
  });
});

describe('the buttons of a related list', () => {
  it('follow the page layout: some switched off, some of our own with the record filled in', async () => {
    const campaign = await made('Campaign', { Name: 'Button Week' });
    const list = async () => (await world.call('GET', `/pages/record/Campaign/${campaign}`)).body.relatedLists.find((l: { name: string }) => l.name === 'CampaignMember.CampaignId');
    expect(await list()).not.toHaveProperty('excludeButtons');

    const saved = async (method: string, path: string, body: object) => { const answer = await world.call(method, path, body); expect(answer.status, JSON.stringify(answer.body)).toBe(200); return answer.body.design; };
    await saved('POST', '/builder/designs', { kind: 'button', name: 'CampaignMember.Report', label: 'Report', body: { displayType: 'massActionButton', openType: 'newWindow', url: 'https://example.com/{!Campaign.Name}' } });
    const { body: layout } = await world.call('GET', `/builder/designs/layout/${encodeURIComponent('Campaign.Campaign Layout')}`);
    const relatedLists = layout.body.relatedLists.map((l: { relatedList: string }) => (l.relatedList === 'CampaignMember.CampaignId' ? { ...l, excludeButtons: ['AddContacts'], customButtons: ['CampaignMember.Report', 'CampaignMember.Gone'] } : l));
    await saved('PUT', `/builder/designs/layout/${encodeURIComponent('Campaign.Campaign Layout')}`, { label: layout.label, body: { ...layout.body, relatedLists }, baseVersion: layout.version });

    expect(await list()).toMatchObject({ excludeButtons: ['AddContacts'], customButtons: [{ name: 'CampaignMember.Report', label: 'Report', type: 'url', target: 'https://example.com/Button%20Week' }] });
  });
});

describe('converting a lead', () => {
  it("gives the contact the lead's campaigns and the opportunity its newest one", async () => {
    const [first, last, who] = [await made('Campaign', { Name: 'First' }), await made('Campaign', { Name: 'Last' }), await lead('Parchment')];
    for (const campaign of [first, last]) {
      world.clock.now = new Date(world.clock.now.getTime() + 60_000);
      await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: [who], status: 'Responded' });
    }
    const owner = (await world.call('GET', '/session')).body.user.id;
    const answer = await world.call('POST', `/leads/${who}/convert`, {
      account: { create: { Name: 'Parchment Pens' } }, contact: { create: {} }, opportunity: { create: { Name: 'Parchment Pens' } }, ownerId: owner, convertedStatus: 'Converted',
      task: { Subject: 'Send the papers', ActivityDate: '2026-12-28', Status: 'Not Started', Priority: 'High', IsReminderSet: true, ReminderDateTime: '2026-12-28T14:00:00.000Z' },
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const { accountId, contactId, opportunityId } = answer.body;
    expect((await members('ContactId', contactId)).map((m) => m.values['CampaignId']).sort()).toEqual([first, last].sort());
    expect(await read('Opportunity', opportunityId)).toMatchObject({ Name: 'Parchment Pens', AccountId: accountId, CampaignId: last });
    expect(await read('Lead', who)).toMatchObject({ Status: 'Converted', IsConverted: true, ConvertedAccountId: accountId, ConvertedContactId: contactId, ConvertedOpportunityId: opportunityId });
    const tasks = (await world.call('POST', '/query', { object: 'Task', fields: ['Subject', 'WhatId', 'Priority', 'IsReminderSet'], filters: [{ field: 'WhoId', operator: 'equals', value: contactId }] })).body.records;
    expect(tasks).toHaveLength(1);
    expect(tasks[0].values).toMatchObject({ Subject: 'Send the papers', WhatId: opportunityId, Priority: 'High', IsReminderSet: true });
    expect((await world.call('PATCH', `/records/Lead/${who}`, { values: { Title: 'Late' } })).status).toBe(400);
  });

  it('moves the tasks to the contact', async () => {
    const who = await lead('Ledger');
    const call = await made('Task', { Subject: 'Call', Status: 'Completed', WhoId: who, Description: 'A made-up call' });
    const answer = await world.call('POST', `/leads/${who}/convert`, { account: { create: {} }, contact: { create: {} }, opportunity: { create: { Name: 'Ledger Pens' } }, convertedStatus: 'Converted' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await read('Task', call)).toMatchObject({ WhoId: answer.body.contactId, Description: 'A made-up call' });
  });

  it('works without an opportunity, and with what is there already', async () => {
    const account = await made('Account', { Name: 'Folio Group' });
    const contact = await made('Contact', { LastName: 'Folio', AccountId: account });
    const [campaign, who] = [await made('Campaign', { Name: 'Both in it' }), await lead('Folio')];
    await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Contact', ids: [contact], status: 'Sent' });
    await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: [who], status: 'Sent' });
    const owner = (await world.call('GET', '/session')).body.user.id;
    const answer = await world.call('POST', `/leads/${who}/convert`, { account: { id: account }, contact: { id: contact }, opportunity: null, ownerId: owner, convertedStatus: 'Converted' });
    expect(answer.body, JSON.stringify(answer.body)).toEqual({ accountId: account, contactId: contact, opportunityId: null });
    expect(await members('ContactId', contact)).toHaveLength(1);
  });

  it('puts a chosen opportunity in the account, and refuses one of another account and an owner who is nobody', async () => {
    const [account, other] = [await made('Account', { Name: 'Bindery Group' }), await made('Account', { Name: 'Gluepot Group' })];
    const opportunity = async (AccountId: string | null): Promise<string> => made('Opportunity', { Name: 'Bindery deal', StageName: 'Proposal', CloseDate: '2027-01-15', AccountId });
    const [loose, elsewhere, who] = [await opportunity(null), await opportunity(other), await lead('Bindery')];
    const convert = (id: string, more: object = {}) => world.call('POST', `/leads/${who}/convert`, { account: { id: account }, contact: { create: {} }, opportunity: { id }, convertedStatus: 'Converted', ...more });

    expect(await convert(elsewhere)).toMatchObject({ status: 400, body: { message: 'This opportunity belongs to another account.' } });
    const { id: gone } = await world.core.platform.records.create(world.core.systemContext(), 'User', { LastName: 'Former', Username: 'former@example.com', Email: 'former@example.com', Alias: 'former', IsActive: false, TimeZoneSidKey: 'America/Chicago' });
    expect((await convert(loose, { ownerId: gone })).status).toBe(404);
    expect(await read('Lead', who)).toMatchObject({ IsConverted: false });

    const answer = await convert(loose);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await read('Opportunity', loose)).toMatchObject({ AccountId: account, StageName: 'Proposal' });
    expect(await read('Opportunity', elsewhere)).toMatchObject({ AccountId: other });
  });

});

describe('actionable lists', () => {
  it('takes each record once, and only of its own kind', async () => {
    const list = await made('ActionableList', { Name: 'Call back', ObjectName: 'Lead' });
    const [a, b, contact] = [await lead('Stamp'), await lead('Seal'), await made('Contact', { LastName: 'Wax' })];
    const path = `/actionable-lists/${list}/members`;
    expect((await world.call('POST', path, { ids: [a] })).body).toEqual({ added: 1, already: 0 });
    expect((await world.call('POST', path, { ids: [a, b] })).body).toEqual({ added: 1, already: 1 });
    expect((await world.call('POST', path, { ids: [contact] }))).toMatchObject({ status: 400, body: { message: 'This list holds only records of the type Lead.' } });
    expect((await world.call('GET', `/records/ActionableList/${list}`)).body.values.MemberCount).toBe(2);
  });
});

describe('the Intelligence View', () => {
  const view = async (body: object) => (await world.call('POST', '/intelligence/Lead/query', { created: 'TODAY', ...body })).body;

  it('sorts leads by what was done and what is planned', async () => {
    world.clock.now = new Date('2026-12-29T17:00:00Z');
    const [idle, busy, late, fresh] = [await lead('Idle'), await lead('Busy'), await lead('Late'), await lead('Fresh')];
    const task = (WhoId: string, ActivityDate: string, Status: string): Promise<string> => made('Task', { Subject: 'Call', WhoId, ActivityDate, Status, Priority: 'Normal' });
    await task(idle, '2026-10-01', 'Completed');
    await task(busy, '2026-12-28', 'Completed');
    await task(busy, '2026-12-29', 'Not Started');
    await task(busy, '2027-01-04', 'Not Started');
    await task(late, '2026-12-20', 'Not Started');

    const all = await view({});
    expect(all.counts).toEqual({ total: 4, noActivity: 2, idle: 1, noUpcoming: 3, overdue: 1, dueToday: 1, upcoming: 1 });
    expect(all.records.find((r: { id: string }) => r.id === busy)).toMatchObject({ lastActivity: '2026-12-28', important: false });
    const ids = async (metric: string): Promise<string[]> => (await view({ metric })).records.map((r: { id: string }) => r.id).sort();
    expect(await ids('noActivity')).toEqual([late, fresh].sort());
    expect(await ids('idle')).toEqual([idle]);
    expect(await ids('overdue')).toEqual([late]);
  });

  it("keeps the important leads", async () => {
    const { records } = await view({});
    const { id } = records[0];
    expect((await world.call('PUT', `/intelligence/Lead/${id}/important`, { important: true })).body).toEqual({ important: true });
    expect((await view({ important: true })).records.map((r: { id: string }) => r.id)).toEqual([id]);
    expect((await world.call('POST', '/intelligence/Task/query', {})).status).toBe(404);
  });
});

it('counts "Responded" as a response when no value of the field has the box, and follows the boxes when one has', async () => {
  const path = '/builder/designs/field/CampaignMember.Status';
  type Status = { valueSet: { valueSetDefinition: { value: { valueName: string; responded?: boolean }[] } } };
  const boxes = async (to: (name: string) => { responded?: boolean }): Promise<void> => {
    const { body: design } = await world.call('GET', path);
    const { valueSet, ...rest } = design.body as Status;
    const value = valueSet.valueSetDefinition.value.map(({ responded: _, ...v }) => ({ ...v, ...to(v.valueName) }));
    const answer = await world.call('PUT', path, { kind: 'field', name: design.name, label: design.label, baseVersion: design.version, summary: '', body: { ...rest, valueSet: { ...valueSet, valueSetDefinition: { ...valueSet.valueSetDefinition, value } } } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  };
  const has = async (name: string, status: string): Promise<unknown> => {
    const [campaign, who] = [await made('Campaign', { Name: `${name} Week` }), await lead(name)];
    await world.call('POST', `/campaigns/${campaign}/members`, { object: 'Lead', ids: [who], status });
    return (await members('LeadId', who))[0]!.values['HasResponded'];
  };
  await boxes(() => ({}));
  expect(await has('Gouache', 'Responded')).toBe(true);
  expect(await has('Tempera', 'Sent')).toBe(false);
  await boxes((name) => ({ responded: name === 'Sent' }));
  expect(await has('Easel', 'Sent')).toBe(true);
});
