import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FieldValue } from '@sales-suite/platform';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 12 }); }, 180_000);
afterAll(() => world.close());

const value = async (object: string, id: string, field: string): Promise<FieldValue | undefined> => (await world.core.platform.records.get(world.core.systemContext(), object, id))?.values[field];

describe('the start of the screens', () => {
  it('says who is there, what they may do and what the app looks like', async () => {
    const { status, body, headers } = await world.call('GET', '/session', );
    expect(status).toBe(200);
    expect(body).toMatchObject({ user: { id: world.me, name: 'Owner' }, app: { name: 'Sales' } });
    expect(body.tabs.length).toBeGreaterThan(2);
    expect(Number(headers['x-design-generation'])).toBe(body.generation);
  });

  it('gives an object, its layout and the pages', async () => {
    expect((await world.call('GET', '/objects/Lead/describe')).body.fields.some((f: { name: string }) => f.name === 'Company')).toBe(true);
    expect((await world.call('GET', '/objects/Lead/layout')).body.layout).toMatchObject({ kind: 'layout' });
    expect((await world.call('GET', '/objects/Made_Up__c/describe')).status).toBe(404);
    expect((await world.call('GET', '/pages/home')).status).toBe(200);
    const page = await world.call('GET', `/pages/record/Lead/${await world.lead()}`);
    expect(page.status, JSON.stringify(page.body).slice(0, 300)).toBe(200);
    expect(page.body.page ?? page.body.design).toBeTruthy();
  });
});

describe('records', () => {
  it('makes, reads, changes, deletes and brings back a record', async () => {
    const made = await world.call('POST', '/records/Account', { values: { Name: 'Made-up Holdings', Phone: '(555) 555-0111' } });
    expect(made).toMatchObject({ status: 200, body: { object: 'Account', values: { Name: 'Made-up Holdings' } } });
    const path = `/records/Account/${made.body.id}`;
    expect((await world.call('PATCH', path, { values: { Name: 'Made-up Group' } })).body.values.Name).toBe('Made-up Group');
    expect((await world.call('DELETE', path)).body).toEqual({ ok: true });
    expect((await world.call('GET', path)).status).toBe(404);
    expect((await world.call('POST', `${path}/undelete`)).body.values.Name).toBe('Made-up Group');
  });

  it('lists what was deleted, and by whom', async () => {
    const { body: { id } } = await world.call('POST', '/records/Account', { values: { Name: 'Bin of the owner' } });
    await world.call('DELETE', `/records/Account/${id}`);
    const found = async () => (await world.call('GET', '/recycle-bin')).body.items.filter((i: { id: string }) => i.id === id);
    expect(await found()).toMatchObject([{ object: 'Account', name: 'Bin of the owner', deletedBy: 'Owner' }]);
    await world.call('POST', `/records/Account/${id}/undelete`);
    expect(await found()).toEqual([]);
  });

  it('counts and adds up every record of a list by a field, for its charts', async () => {
    for (const [Name, Type, revenue] of [['Groupable One', 'Customer', 10], ['Groupable Two', 'Customer', 5], ['Groupable Three', null, null]] as const) {
      await world.call('POST', '/records/Account', { values: { Name, Type, AnnualRevenue: revenue } });
    }
    const spec = { object: 'Account', filters: [{ field: 'Name', operator: 'startsWith', value: 'Groupable' }], groupBy: 'Type' };
    const counted = await world.call('POST', '/query/groups', spec);
    expect(counted.body, JSON.stringify(counted.body)).toEqual({
      groups: [{ value: 'Customer', label: 'Customer', count: 2, sum: 0, numbers: 0 }, { value: '', label: '', count: 1, sum: 0, numbers: 0 }], rest: { count: 0, sum: 0, numbers: 0 },
    });
    expect((await world.call('POST', '/query/groups', { ...spec, sumOf: 'AnnualRevenue' })).body.groups[0]).toMatchObject({ value: 'Customer', sum: 15, numbers: 2 });
    // One text in several spellings is one group with the most frequent one.
    for (const [BillingCity, n] of [['Ulm', 1], ['ulm', 2], ['ulm', 3]] as const) await world.call('POST', '/records/Account', { values: { Name: `Spelled ${n}`, BillingCity, AnnualRevenue: n } });
    const cities = await world.call('POST', '/query/groups', { object: 'Account', filters: [{ field: 'Name', operator: 'startsWith', value: 'Spelled' }], groupBy: 'BillingCity', sumOf: 'AnnualRevenue' });
    expect(cities.body.groups).toEqual([{ value: 'ulm', label: 'ulm', count: 3, sum: 6, numbers: 3 }]);
    const owners = (await world.call('POST', '/query/groups', { ...spec, groupBy: 'OwnerId' })).body.groups;
    expect(owners).toHaveLength(1);
    expect(owners[0].label).not.toBe(owners[0].value);
    expect((await world.call('POST', '/query/groups', { ...spec, groupBy: 'Made_Up__c' })).status).toBe(404);
    expect((await world.call('POST', '/query/groups', { ...spec, sumOf: 'Name' })).status).toBe(404);
  });

  it('counts and adds up by formulas too, also when the list filters on one', async () => {
    const field = async (name: string, type: string, formula: string): Promise<void> => {
      const made = await world.call('POST', '/builder/fields/Contact', { name, label: name, body: { type, label: name, formula } });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
    };
    await field('In_December__c', 'Checkbox', 'MONTH(Birthdate) = 12');
    await field('Name_Length__c', 'Number', 'LEN(LastName)');
    for (const Birthdate of ['1970-12-15', '1970-05-15']) {
      const made = await world.call('POST', '/records/Contact', { values: { LastName: 'Birthdaycake', Birthdate }, allowDuplicate: true });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
    }
    const filters = [{ field: 'In_December__c', operator: 'equals', value: true }, { field: 'LastName', operator: 'equals', value: 'Birthdaycake' }];
    const contacts = await world.call('POST', '/query/groups', { object: 'Contact', filters, groupBy: 'In_December__c', sumOf: 'Name_Length__c' });
    expect(contacts.body, JSON.stringify(contacts.body)).toMatchObject({ groups: [{ value: 'true', count: 1, sum: 12 }] });
  });

  it('says that the record was changed in between', async () => {
    const id = await world.lead(2);
    const opened = (await world.call('GET', `/records/Lead/${id}?fields=LastModifiedDate`)).body.values.LastModifiedDate;
    world.clock.now = new Date(world.clock.now.getTime() + 60_000);
    expect((await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Owner' }, lastModified: opened })).status).toBe(200);
    const late = await world.call('PATCH', `/records/Lead/${id}`, { values: { Title: 'Clerk' }, lastModified: opened });
    expect(late).toMatchObject({ status: 409, body: { message: expect.stringContaining('Someone else changed') } });
    expect(await value('Lead', id, 'Title')).toBe('Owner');
  });

  it('keeps the history of the fields that say so, and of no other', async () => {
    const path = `/records/Lead/${await world.lead(4)}`;
    expect((await world.call('PATCH', path, { values: { Status: 'Contacted', Rating: 'Hot', City: 'Elton' } })).status).toBe(200);
    const { entries } = (await world.call('GET', `${path}/history`)).body as { entries: { field: string; by: string; from: string | null; to: string | null }[] };
    expect(entries.find((e) => e.field === 'Status')).toMatchObject({ by: 'Owner', from: 'New', to: 'Contacted' });
    expect(entries.map((e) => e.field)).not.toContain('City');
  });

  it('refuses what it can not read, in plain words and without SQL', async () => {
    const wrong: [string, string, unknown][] = [
      ['POST', '/query', { object: 'Lead' }], ['POST', '/query', { object: 'Lead', fields: ['Company; DROP TABLE o_lead'] }], ['POST', '/query', { object: 'Lead', fields: ['Company'], limit: 1e9 }],
      ['POST', '/query', { object: 'Lead', fields: ['Company'], filters: [{ field: 'Company', operator: 'sql', value: 'x' }] }], ['GET', "/records/Lead/'%20OR%201=1", undefined], ['POST', '/records/Lead', { values: 'x' }],
      ['POST', '/records/Lead', { values: { Made_Up_Field__c: 1 } }],
    ];
    for (const [method, path, body] of wrong) {
      const answer = await world.call(method, path, body);
      expect(answer.status, `${path} ${JSON.stringify(body)}`).toBe(400);
      expect(answer.body.message, path).not.toMatch(/select|syntax|relation|postgres/i);
    }
    expect((await world.call('POST', '/records/FeedItem', { values: { Body: 'x' } })).status).toBe(403);
    expect((await world.call('DELETE', `/records/User/${await world.lead()}`)).status).toBe(403);
  });
});

describe('quick actions', () => {
  beforeAll(async () => {
    const body = {
      type: 'Update', label: 'Set a follow-up', targetObject: 'Lead', successMessage: 'Follow-up saved.', fieldOverrides: [{ field: 'Status', literalValue: 'Contacted' }],
      quickActionLayout: { layoutSectionStyle: 'TwoColumnsLeftToRight', quickActionLayoutColumns: [{ quickActionLayoutItems: ['Title', 'Status'].map((field) => ({ field, uiBehavior: 'Edit', emptySpace: false })) }] },
    };
    for (const [path, sent] of [['/builder/designs', { kind: 'quickAction', name: 'Lead.Follow_Up', label: 'Set a follow-up', body }], ['/builder/designs/quickAction/Lead.Follow_Up/activate', { version: 1 }]] as const) {
      const { status, body: answer } = await world.call('POST', path, sent);
      expect(status, JSON.stringify(answer)).toBe(200);
    }
  });

  it('starts with its presets, which the person may change on the window', async () => {
    const id = await world.lead(5);
    expect((await world.call('GET', `/records/Lead/new-defaults?parent=${id}&action=Lead.Follow_Up`)).body).toEqual({ Status: 'Contacted' });
    expect((await world.call('POST', '/actions/Lead.Follow_Up', { recordId: id, values: { Title: 'Baker' } })).body.toast.title).toBe('Follow-up saved.');
    expect(await value('Lead', id, 'Status')).toBe('Contacted');
    const other = await world.call('POST', '/actions/Lead.Follow_Up', { recordId: id, values: { Status: 'Qualified' } });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    expect(await value('Lead', id, 'Status')).toBe('Qualified');
  });

  it('takes nothing that is not on its window', async () => {
    const answer = await world.call('POST', '/actions/Lead.Follow_Up', { recordId: await world.lead(), values: { AnnualRevenue: 1 } });
    expect(answer).toMatchObject({ status: 400, body: { message: 'AnnualRevenue is not on this window.' } });
  });
});

describe('converting a lead', () => {
  const request = (contact: object, account: object = { create: { Name: 'Converted Holdings' } }) => ({ account, contact, opportunity: null, ownerId: '', convertedStatus: 'Converted' });

  it('makes the records, and the lead leaves lists, search and lookups', async () => {
    const id = await world.lead(3);
    const company = String(await value('Lead', id, 'Company'));
    const seen = async () => {
      const found = (await world.call('GET', `/search?object=Lead&q=${encodeURIComponent(company)}`)).body.groups[0].records as { id: string }[];
      const suggested = (await world.call('GET', `/search/suggest?q=${encodeURIComponent(company)}`)).body.results as { id: string }[];
      return [found, suggested].map((list) => list.some((r) => r.id === id));
    };
    expect(await seen()).toEqual([true, true]);
    const ownerId = String(await value('Lead', id, 'OwnerId'));
    const made = await world.call('POST', `/leads/${id}/convert`, { ...request({ create: {} }), ownerId });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(await value('Contact', made.body.contactId, 'AccountId')).toBe(made.body.accountId);
    expect(await seen()).toEqual([false, false]);
    expect((await world.call('GET', `/records/Lead/${id}`)).status).toBe(200);
  });

  it('takes a contact without an account, and refuses one of another account', async () => {
    const { records } = world.core.platform;
    const ctx = world.core.systemContext();
    const [one, other] = [await records.create(ctx, 'Account', { Name: 'First Example Co' }), await records.create(ctx, 'Account', { Name: 'Second Example Co' })];
    const taken = await records.create(ctx, 'Contact', { LastName: 'Taken', AccountId: other.id });
    const free = await records.create(ctx, 'Contact', { LastName: 'Free' });
    const id = await world.lead(3);
    const ownerId = String(await value('Lead', id, 'OwnerId'));
    const refused = await world.call('POST', `/leads/${id}/convert`, { ...request({ id: taken.id }, { id: one.id }), ownerId });
    expect([refused.status, refused.body.message]).toEqual([400, 'This contact belongs to another account.']);
    expect(await value('Lead', id, 'IsConverted')).toBe(false);
    expect((await world.call('POST', `/leads/${id}/convert`, { ...request({ id: free.id }, { id: one.id }), ownerId })).status).toBe(200);
    expect(await value('Contact', free.id, 'AccountId')).toBe(one.id);
  });
});

describe('what records do together', () => {
  const make = async (object: string, values: object) => {
    const made = await world.call('POST', `/records/${object}`, { values, allowDuplicate: true });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    return made.body;
  };

  it('warns of a duplicate on an edit by the whole record, but only when a field of the rule changed', async () => {
    await make('Lead', { FirstName: 'Robin', LastName: 'Twice', Company: 'Twice Example Co' });
    const other = await make('Lead', { FirstName: 'Robin', LastName: 'Twice', Company: 'Another Example Co' });
    const save = (values: object) => world.call('PATCH', `/records/Lead/${other.id}`, { values, allowDuplicate: false });
    expect((await save({ Company: 'Twice Example Co' })).body.errors[0].code).toBe('DUPLICATES_DETECTED');
    expect((await world.call('PATCH', `/records/Lead/${other.id}`, { values: { Company: 'Twice Example Co' } })).status).toBe(200);
    expect((await save({ Title: 'Baker' })).status).toBe(200);
  });

  it('shows on an account what happened with its contacts and opportunities, by the day it was done', async () => {
    const account = await make('Account', { Name: 'Rolled Up Example Co' });
    const contact = await make('Contact', { LastName: 'Roller', AccountId: account.id });
    const opportunity = await make('Opportunity', { Name: 'Rolled Up', AccountId: account.id, StageName: 'Qualification', CloseDate: '2027-03-01' });
    const late = await make('Task', { Subject: 'Due long ago', WhoId: contact.id, ActivityDate: '2026-12-01' });
    await make('Task', { Subject: 'About the deal', WhatId: opportunity.id });
    await make('Task', { Subject: 'Of nobody here' });
    await world.call('PATCH', `/records/Task/${late.id}`, { values: { Status: 'Completed' } });
    const { upcoming, past } = (await world.call('GET', `/activities/${account.id}`)).body;
    expect(upcoming.map((i: { subject: string }) => i.subject)).toEqual(['About the deal']);
    expect(past).toMatchObject([{ month: '2026-12', items: [{ subject: 'Due long ago', at: expect.stringMatching(/^2026-12-21T/) }] }]);
  });

  it('brings a reminder up once, when its time has come', async () => {
    const reminders = async () => (await world.call('GET', '/notices')).body.filter((n: { title: string }) => n.title === 'Reminder').map((n: { text: string }) => n.text);
    const at = (minutes: number) => new Date(world.clock.now.getTime() + minutes * 60_000).toISOString();
    await make('Task', { Subject: 'Ring the bell', IsReminderSet: true, ReminderDateTime: at(-1) });
    await make('Task', { Subject: 'Not yet', IsReminderSet: true, ReminderDateTime: at(60) });
    expect(await reminders()).toEqual(['Ring the bell']);
    expect(await reminders()).toEqual(['Ring the bell']);
  });
});

describe('list views', () => {
  it('takes the API name a person typed, refuses a taken or a bad one, and lists what was opened last first', async () => {
    const save = (name: string) => world.call('POST', '/lists/Contact', { label: 'Named list', name, body: { columns: ['Name'] } });
    expect((await save('My_Own_Name')).body.name).toBe('Contact.My_Own_Name');
    expect((await save('My_Own_Name')).body.message).toContain('is taken');
    for (const bad of ['1st', 'a b', 'a__b', 'a_']) expect((await save(bad)).status, bad).toBe(400);
    const [first] = (await world.call('GET', '/lists/Contact')).body.lists.filter((l: { name: string }) => l.name !== 'My_Own_Name');
    for (const name of ['My_Own_Name', first.name]) await world.call('POST', `/lists/Contact/${name}/query`, { limit: 1 });
    expect((await world.call('GET', '/lists/Contact')).body.recent).toEqual([first.name, 'My_Own_Name']);
  });

  it('heads a column of another record with the name of that record', async () => {
    const heads = async (object: string, columns: readonly string[]) => {
      const made = await world.call('POST', `/lists/${object}`, { label: 'Headings', body: { columns } });
      const result = await world.call('POST', `/lists/${object}/${made.body.name.split('.')[1]}/query`, { limit: 1 });
      return result.body.columns.map((c: { label: string }) => c.label);
    };
    expect(await heads('Opportunity', ['Name', 'Account.Name', 'Owner.Alias', 'Owner.FirstName'])).toEqual(['Opportunity Name', 'Account Name', 'Opportunity Owner Alias', 'Owner First Name']);
    expect(await heads('Task', ['Who.Name', 'What.Name', 'Owner.Alias'])).toEqual(['Name', 'Related To', 'Assigned Alias']);
  });

  it('saves a list, opens, pins and deletes it', async () => {
    const body = { columns: ['Name', 'Company', 'Owner.Alias'], filters: [{ field: 'City', operation: 'equals', value: 'Springfield' }], sortField: 'Company', sortOrder: 'Asc' };
    const made = await world.call('POST', '/lists/Lead', { label: 'My Springfield leads', body });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const name = made.body.name.split('.')[1];
    const found = await world.call('POST', `/lists/Lead/${name}/query`, { limit: 5 });
    expect(found.body.total).toBeGreaterThan(0);
    expect(found.body.columns.map((c: { label: string }) => c.label)).toEqual(['Name', 'Company', 'Owner Alias']);
    const pin = (sent: unknown) => world.call('POST', `/lists/Lead/${name}/pin`, sent);
    for (let twice = 0; twice < 2; twice += 1) expect((await pin({ pinned: true })).body).toEqual({ pinned: name });
    expect((await world.call('GET', '/lists/Lead')).body).toMatchObject({ pinned: name });
    expect((await pin({ pinned: false })).body).toEqual({ pinned: null });
    expect((await pin({})).status).toBe(400);
    expect((await world.call('DELETE', `/lists/Lead/${name}`)).body).toEqual({ ok: true });
  });

  it('does not write an older list over what somebody else saved meanwhile', async () => {
    const { body: made } = await world.call('POST', '/lists/Lead', { label: 'Two windows', body: { columns: ['Name'], filters: [] } });
    const path = `/lists/Lead/${made.name.split('.')[1]}`;
    const save = (label: string, version?: number) => world.call('PUT', path, { label, body: { columns: ['Name', 'Company'] }, shared: true, ...(version !== undefined && { version }) });
    const first = await save('First', made.version);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect((await save('Second', made.version)).status).toBe(409);
    expect((await world.call('POST', `${path}/query`, { limit: 1 })).body.list.label).toBe('First');
    expect((await save('Second', first.body.version)).status).toBe(200);
    // Programs that name no version save as before.
    expect((await save('Third')).status).toBe(200);
  });

  it('opens every list of the seed', async () => {
    for (const { name } of (await world.call('GET', '/lists/Lead')).body.lists) {
      const answer = await world.call('POST', `/lists/Lead/${name}/query`, { limit: 3 });
      expect(answer.status, `${name}: ${JSON.stringify(answer.body).slice(0, 200)}`).toBe(200);
    }
  });
});

describe('labels', () => {
  const labelsOf = async (id: string): Promise<string[]> => {
    const { body } = await world.call('POST', '/query', { object: 'UserDefinedLabelAssignment', fields: ['Label.Name'], filters: [{ field: 'RecordId', operator: 'equals', value: id }] });
    return body.records.map((r: { values: Record<string, string> }) => r.values['Label.Name']).sort();
  };

  it('are changed in one request, all or none', async () => {
    const [a, b] = [await world.lead(), await world.lead(1)];
    const put = (body: object) => world.call('PUT', '/labels', { labelIds: [], newLabels: [], replace: false, ...body });
    expect(await put({ recordIds: [a, b], newLabels: ['Warm', 'Later'] })).toMatchObject({ status: 200, body: { ok: true } });
    expect(await put({ recordIds: [a], newLabels: ['warm', 'New'], replace: true })).toMatchObject({ status: 200 });
    expect(await labelsOf(a)).toEqual(['New', 'Warm']);
    expect(await labelsOf(b)).toEqual(['Later', 'Warm']);

    expect((await put({ recordIds: [a, `${a.slice(0, 3)}000000000000`], newLabels: ['Half'] })).status).toBe(404);
    expect((await world.call('POST', '/query', { object: 'UserDefinedLabel', fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: 'Half' }] })).body.records).toEqual([]);
  });
});

describe('today', () => {
  it('is the date in the time zone of the person', async () => {
    const before = world.clock.now;
    world.clock.now = new Date('2026-12-22T05:30:00Z');
    try {
      expect((await world.call('POST', '/query', { object: 'Task', fields: ['Subject'], limit: 1 })).body.today).toBe('2026-12-21');
    } finally {
      world.clock.now = before;
    }
  });
});

describe('what the designs say about a page and the search', () => {
  it("gives the usual buttons to a layout without a list of them", async () => {
    const path = `/builder/designs/layout/${encodeURIComponent('Account.Account Layout')}`;
    const { body: design } = await world.call('GET', path);
    const { platformActionList: _, ...body } = design.body;
    expect((await world.call('PUT', path, { label: design.label, body, baseVersion: design.version })).status).toBe(200);
    const { body: { id } } = await world.call('POST', '/records/Account', { values: { Name: 'Made-up Buttons' } });
    const { layout, actions } = (await world.call('GET', `/pages/record/Account/${id}`)).body;
    const names = layout.body.platformActionList.platformActionListItems.map((a: { actionName: string }) => a.actionName);
    expect(names).toEqual(['NewContact', 'NewOpportunity', 'Edit', 'Delete', 'AddToActionableList', 'AssignLabel', 'FindDup', 'PrintableView']);
    expect(names.filter((n: string) => !actions.some((a: { name: string }) => a.name === n))).toEqual([]);
  });

  it('takes the columns of the search results from the search layout', async () => {
    const { groups: [accounts] } = (await world.call('GET', '/search?q=made&object=Account')).body;
    expect(accounts.columns).toEqual(['Name', 'BillingCity', 'Phone', 'Type', 'Owner.Alias']);
  });
});

describe('"Replace" of a picklist value', () => {
  const replace = (field: string, body: object) => world.call('POST', `/builder/fields/Lead/${field}/replace-value`, body);

  it('changes it on every record, or empties the field', async () => {
    const [a, b] = [await world.lead(), await world.lead(1)];
    for (const id of [a, b]) expect((await world.call('PATCH', `/records/Lead/${id}`, { values: { LeadSource: 'Trade Show' } })).status).toBe(200);
    expect(await replace('LeadSource', { from: 'Trade Show', to: 'Partner' })).toMatchObject({ status: 200, body: { count: 2 } });
    expect([await value('Lead', a, 'LeadSource'), await value('Lead', b, 'LeadSource')]).toEqual(['Partner', 'Partner']);
    expect((await replace('LeadSource', { from: 'Partner' })).status, 'without "to"').toBe(400);
    expect((await replace('LeadSource', { from: 'Partner', to: null })).body).toEqual({ count: 2 });
    expect(await value('Lead', a, 'LeadSource')).toBeNull();
  });

  it('is refused for a field that is not there', async () => {
    expect((await replace('Not_A_Field__c', { from: 'New', to: null })).status).toBe(400);
  });
});

it('writes no name, number or address into the log', () => {
  const text = JSON.stringify(world.log);
  expect(world.log.length).toBeGreaterThan(20);
  expect(text).not.toMatch(/example\.com|555-01|Made-up Holdings|Ashdown|Birchwood/);
  expect(world.log.filter((l) => l['level'] === 'error')).toEqual([]);
});
