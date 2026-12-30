import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ImportView } from '@sales-suite/platform/api';
import type { NoteView } from '@sales-suite/platform/notes-api';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/**
 * One test for each rule that nothing else holds: with the rule taken out of the program, the test beside it fails.
 * The wider team: `top` above `ma`, `des` who may build and is no admin, `look` whose role makes no records.
 */
let world: TeamWorld;
/** Of b1: an account and a contact that everybody reads, and a lead, an opportunity and a campaign that are private. */
const b1 = {} as Record<'account' | 'contact' | 'lead' | 'deal' | 'campaign', string>;
/** Of a1: a lead, and an opportunity that names the campaign of b1. */
const a1 = {} as Record<'lead' | 'deal', string>;

const never = (id: string): string => `${id.slice(0, 3)}000000000000ZZZ`;
const status = async (who: Person, method: string, path: string, body?: unknown): Promise<number> => (await world.as(who).call(method, path, body)).status;
const valueOf = async (object: string, id: string, field: string): Promise<unknown> => (await world.as('ada').good<{ values: Record<string, unknown> }>('GET', `/records/${object}/${id}?fields=${field}`)).values[field];
const found = async (who: Person, object: string, fields: readonly string[] = ['Id']): Promise<string> => JSON.stringify(await world.as(who).good('POST', '/query', { object, fields, limit: 500 }));
/** For the length of one test an object is read, or changed, by everybody. */
async function shared<T>(object: string, sharing: 'read' | 'edit', work: () => Promise<T>): Promise<T> {
  await world.as('ada').good('PUT', `/team/sharing/${object}`, { sharing });
  try {
    return await work();
  } finally {
    await world.as('ada').good('PUT', `/team/sharing/${object}`, { sharing: 'private' });
  }
}

beforeAll(async () => {
  world = await teamWorld({ wide: true });
  b1.account = await world.make('Account', { Name: 'Hollin Yard' }, 'b1');
  b1.contact = await world.make('Contact', { LastName: 'Vane', AccountId: b1.account }, 'b1');
  b1.lead = await world.make('Lead', { LastName: 'Orrin', Company: 'Orrin Mills' }, 'b1');
  b1.deal = await world.make('Opportunity', { Name: 'Hollin refit', StageName: 'Prospecting', CloseDate: '2027-02-26', Amount: 41_000, AccountId: b1.account }, 'b1');
  b1.campaign = await world.make('Campaign', { Name: 'Sedgewick Fair' }, 'b1');
  a1.lead = await world.make('Lead', { LastName: 'Pell', Company: 'Pell and Daughters' }, 'a1');
  a1.deal = await world.make('Opportunity', { Name: 'Pell order', StageName: 'Prospecting', CloseDate: '2027-02-26', Amount: 900, CampaignId: b1.campaign }, 'a1');
}, 240_000);
afterAll(() => world.close());

describe('a file', () => {
  it('is in nobody\'s list of files who can\'t open a record it is on', async () => {
    const file = (await world.as('b1').upload('/files', 'orrin-terms.txt', Buffer.from('Orrin terms'), { recordId: b1.lead })).body;
    for (const who of ['a1', 'ma', 'top', 'des'] as const) {
      expect(await found(who, 'ContentDocument', ['Title']), who).not.toContain(file.documentId);
      expect(await found(who, 'ContentVersion', ['Title']), who).not.toContain(file.id);
      expect(await found(who, 'ContentDocumentLink', ['LinkedEntityId']), who).not.toContain(b1.lead);
    }
    for (const who of ['b1', 'mb', 'ada'] as const) expect(await found(who, 'ContentDocument', ['Title']), who).toContain(file.documentId);
  });

  it('of somebody else on a record that a person only reads is not theirs to delete', async () => {
    const file = (await world.as('b1').upload('/files', 'hollin-plan.txt', Buffer.from('Hollin plan'), { recordId: b1.account })).body;
    expect(await status('a1', 'GET', `/files/${file.id}/content`)).toBe(200);
    expect(await status('a1', 'DELETE', `/files/${file.documentId}`)).toBe(403);
    expect(await status('a1', 'DELETE', `/records/ContentDocument/${file.documentId}`)).toBe(403);
    expect(await status('b1', 'GET', `/files/${file.id}/content`)).toBe(200);
  });
});

describe('what hangs on a record that a person only reads', () => {
  it('is not added and not changed by them: a campaign member, a contact role, a link of a file', async () => {
    const member = await world.make('CampaignMember', { CampaignId: b1.campaign, ContactId: b1.contact, Status: 'Sent' });
    const role = await world.make('OpportunityContactRole', { OpportunityId: b1.deal, ContactId: b1.contact, Role: 'Buyer' });
    const mine = (await world.as('a1').upload('/files', 'pell.txt', Buffer.from('Pell'), { recordId: a1.lead })).body;
    const theirs = (await world.as('b1').upload('/files', 'hollin-two.txt', Buffer.from('Hollin two'), { recordId: b1.account })).body;
    const [link] = (await world.as('ada').good<{ records: { id: string }[] }>('POST', '/query', { object: 'ContentDocumentLink', fields: ['Id'], filters: [{ field: 'ContentDocumentId', operator: 'equals', value: theirs.documentId }] })).records;

    await shared('Campaign', 'read', async () => {
      expect(await status('a1', 'GET', `/records/Campaign/${b1.campaign}`)).toBe(200);
      const added = await world.as('a1').call('POST', '/records/CampaignMember', { values: { CampaignId: b1.campaign, LeadId: a1.lead, Status: 'Sent' } });
      expect([added.status, JSON.stringify(added.body)]).toEqual([403, expect.stringContaining("You can't add this to a record that you can't change.")]);
      expect((await world.as('a1').good<{ added: number }>('POST', `/campaigns/${b1.campaign}/members`, { object: 'Lead', ids: [a1.lead], status: 'Sent' })).added).toBe(0);
      expect(await status('a1', 'PATCH', `/records/CampaignMember/${member}`, { values: { Status: 'Responded' } })).toBe(403);
      expect(await status('a1', 'DELETE', `/records/CampaignMember/${member}`)).toBe(403);
    });
    expect(await valueOf('CampaignMember', member, 'Status')).toBe('Sent');
    expect(await found('ada', 'CampaignMember', ['LeadId'])).not.toContain(a1.lead);

    await shared('Opportunity', 'read', async () => {
      expect(await status('a1', 'GET', `/records/Opportunity/${b1.deal}`)).toBe(200);
      expect(await status('a1', 'POST', '/records/OpportunityContactRole', { values: { OpportunityId: b1.deal, ContactId: b1.contact, Role: 'Other' } })).toBe(403);
      expect(await status('a1', 'PATCH', `/records/OpportunityContactRole/${role}`, { values: { Role: 'Other' } })).toBe(403);
      expect(await status('a1', 'DELETE', `/records/OpportunityContactRole/${role}`)).toBe(403);
    });
    expect(await valueOf('OpportunityContactRole', role, 'Role')).toBe('Buyer');

    // Their own file doesn't go onto the account of somebody else, and the link of the other file stays.
    expect(await status('a1', 'POST', '/records/ContentDocumentLink', { values: { ContentDocumentId: mine.documentId, LinkedEntityId: b1.account } })).toBe(403);
    expect(await status('a1', 'DELETE', `/records/ContentDocumentLink/${link!.id}`)).toBe(403);
    expect(await status('b1', 'GET', `/files/${theirs.id}/content`)).toBe(200);
  });
});

describe('a post', () => {
  it('is changed and deleted by its writer alone, whoever sees it', async () => {
    const post = (await world.as('b1').good<{ id: string }>('POST', `/feed/${b1.account}`, { html: '<p>Hollin asked for a second quote</p>' })).id;
    expect(await found('a1', 'FeedItem', ['Body'])).toContain(post);
    expect(await status('a1', 'PATCH', `/records/FeedItem/${post}`, { values: { Body: '<p>Taken over</p>' } })).toBe(403);
    expect(await status('a1', 'DELETE', `/records/FeedItem/${post}`)).toBe(403);
    expect(await status('a1', 'DELETE', `/feed/posts/${post}`)).toBe(403);
    // Not the manager above the writer either: it is the writer's word.
    expect(await status('mb', 'DELETE', `/feed/posts/${post}`)).toBe(403);
    expect(String(await valueOf('FeedItem', post, 'Body'))).toContain('second quote');
    expect(await status('b1', 'DELETE', `/feed/posts/${post}`)).toBe(200);
  });
});

describe('what is a person\'s own', () => {
  it('labels: nobody finds those of somebody else', async () => {
    await world.as('b1').good('PUT', '/labels', { recordIds: [b1.lead], labelIds: [], newLabels: ['Sedgewick warm'], replace: false });
    expect(await found('b1', 'UserDefinedLabel', ['Name'])).toContain('Sedgewick warm');
    for (const who of ['a1', 'mb', 'des'] as const) {
      expect(await found(who, 'UserDefinedLabel', ['Name']), who).not.toContain('Sedgewick warm');
      expect(await found(who, 'UserDefinedLabelAssignment', ['RecordId']), who).not.toContain(b1.lead);
    }
  });

  it('a label goes on no record that is closed to the person: the answer is that of an id that never was', async () => {
    const put = (id: string) => world.as('a1').call('PUT', '/labels', { recordIds: [id], labelIds: [], newLabels: ['Pell cold'], replace: false });
    const [closed, none] = [await put(b1.lead), await put(never(b1.lead))];
    expect([closed.status, closed.body]).toEqual([404, none.body]);
    expect((await put(a1.lead)).status).toBe(200);
    const theirs = await world.as('ada').good<{ records: { values: { OwnerId?: string } }[] }>('POST', '/query', { object: 'UserDefinedLabelAssignment', fields: ['RecordId', 'OwnerId'], filters: [{ field: 'RecordId', operator: 'equals', value: b1.lead }] });
    expect(theirs.records.map((r) => r.values.OwnerId)).toEqual([world.id.b1]);
  });

  it('the record of a person in the team: nobody changes somebody else\'s, and nobody their own name, e-mail, alias or time zone', async () => {
    const other = await world.as('a1').call('PATCH', `/records/User/${world.id.b1}`, { values: { FirstName: 'Taken' } });
    expect(other.status).toBe(403);
    for (const values of [{ FirstName: 'Ada' }, { LastName: 'Admin' }, { Email: 'ada@example.com' }, { Alias: 'ada' }, { TimeZoneSidKey: 'Europe/Berlin' }, { Username: 'ada2' }, { IsActive: false }]) {
      const own = await world.as('a1').call('PATCH', `/records/User/${world.id.a1}`, { values });
      expect([own.status, JSON.stringify(own.body)], JSON.stringify(values)).toEqual([403, expect.stringContaining('on the page People in Settings')]);
    }
    const now = (await world.as('ada').good<{ values: Record<string, unknown> }>('GET', `/records/User/${world.id.a1}?fields=FirstName,LastName,Alias,TimeZoneSidKey,IsActive`)).values;
    expect(now).toMatchObject({ FirstName: 'A1', LastName: 'Rep', Alias: 'a1', TimeZoneSidKey: 'America/Chicago', IsActive: true });
    expect(await valueOf('User', world.id.b1, 'FirstName')).toBe('B1');
    expect(await status('a1', 'DELETE', `/records/User/${world.id.b1}`)).not.toBe(200);
    expect(await status('a1', 'POST', '/records/User', { values: { LastName: 'Second', Username: 'second', Alias: 'second' } })).toBe(403);
  });
});

describe('a note on several records and an event with guests', () => {
  it('are seen by whoever sees one of the records, and by whoever was invited', async () => {
    const note = await world.make('Note', { Title: 'For both sides', Body: '<p>Shared terms</p>' }, 'ada');
    await world.as('ada').good('PUT', `/notes/${note}/records`, { recordIds: [a1.lead, b1.lead] });
    const sees = async (object: string, id: string): Promise<string> => {
      const who: string[] = [];
      for (const person of ['a1', 'a2', 'ma', 'top', 'b1', 'b2', 'mb'] as const) if (await status(person, 'GET', `/records/${object}/${id}`) === 200) who.push(person);
      return who.join(' ');
    };
    expect(await sees('Note', note)).toBe('a1 ma top b1 mb');
    expect(await found('a2', 'Note', ['Title'])).not.toContain(note);

    const event = await world.make('Event', { Subject: 'Walk the yard', StartDateTime: '2027-01-12T15:00:00.000Z', EndDateTime: '2027-01-12T16:00:00.000Z', WhoId: b1.lead }, 'b1');
    expect(await sees('Event', event)).toBe('b1 mb');
    await world.make('EventRelation', { EventId: event, RelationId: world.id.a2 });
    expect(await sees('Event', event)).toBe('a2 b1 mb');
    expect(await found('a2', 'Event', ['Subject'])).toContain(event);
    // Invited is not in charge: the guest changes nothing of it.
    expect(await status('a2', 'PATCH', `/records/Event/${event}`, { values: { Subject: 'Mine' } })).toBe(403);
  });
});

describe('a note that is also on a record the person can\'t open', () => {
  it('names only the open record, and keeps the other when its records are chosen anew', async () => {
    const note = (await world.as('a1').good<{ id: string }>('POST', '/records/Note', { values: { Title: 'For two leads', Body: '<p>Both</p>', ParentId: a1.lead } })).id;
    await world.as('ada').good('PUT', `/notes/${note}/records`, { recordIds: [a1.lead, b1.lead] });
    const on = async (who: Person): Promise<string[]> => (await world.as(who).good<NoteView>('GET', `/notes/${note}`)).records.map((r) => r.id).sort();
    expect(await on('a1')).toEqual([a1.lead]);
    expect(JSON.stringify(await world.as('a1').good('GET', `/notes/${note}`))).not.toContain('Orrin');
    // Taken off their own lead, it stays on the one they can't see; put back, it is on both.
    expect((await world.as('a1').good<NoteView>('PUT', `/notes/${note}/records`, { recordIds: [] })).records).toEqual([]);
    expect(await on('ada')).toEqual([b1.lead]);
    await world.as('a1').good('PUT', `/notes/${note}/records`, { recordIds: [a1.lead] });
    expect(await on('ada')).toEqual([a1.lead, b1.lead].sort());
    // A record they can't open is no place for it: the answer is that of an id that never was.
    const [closed, none] = [await world.as('a1').call('PUT', `/notes/${note}/records`, { recordIds: [b1.deal] }), await world.as('a1').call('PUT', `/notes/${note}/records`, { recordIds: [never(b1.deal)] })];
    expect([closed.status, closed.body]).toEqual([404, none.body]);
  });
});

describe('a manager above a manager', () => {
  it('reaches what the people two steps below own, to read, change and delete; a manager beside them reaches nothing of it', async () => {
    const lead = await world.make('Lead', { LastName: 'Two Steps', Company: 'Stairwell Co' }, 'a2');
    expect(await status('top', 'GET', `/records/Lead/${lead}`)).toBe(200);
    expect(await status('mb', 'GET', `/records/Lead/${lead}`)).toBe(404);
    expect(await status('top', 'PATCH', `/records/Lead/${lead}`, { values: { Company: 'Stairwell and Co' } })).toBe(200);
    expect(await found('top', 'Lead', ['Company'])).toContain(lead);
    // Nobody is above the person on top but the admins, and nobody below reaches upwards.
    const above = await world.make('Lead', { LastName: 'Upstairs', Company: 'Attic Co' }, 'top');
    expect([await status('ma', 'GET', `/records/Lead/${above}`), await status('a2', 'GET', `/records/Lead/${above}`)]).toEqual([404, 404]);
    expect(await status('top', 'DELETE', `/records/Lead/${lead}`)).toBe(200);
  });
});

describe('figures that a dashboard keeps', () => {
  it('are worked out again for a manager once somebody is put under them, without a press on Refresh', async () => {
    const name = 'Sales_Overview';
    expect((await world.as('mb').good<{ name: string }[]>('GET', '/dashboards')).map((d) => d.name)).toContain(name);
    // The figure of each tile and chart, as the page draws it.
    const figures = async (how: 'GET' | 'POST'): Promise<unknown[]> => {
      const { components } = await world.as('mb').good<{ components: Record<string, { chart?: { total?: { value: unknown }; series?: unknown } }> }>(how, how === 'GET' ? `/dashboards/${name}` : `/dashboards/${name}/refresh`, how === 'GET' ? undefined : {});
      return Object.values(components).map((c) => [c.chart?.total?.value ?? null, c.chart?.series ?? null]);
    };
    const before = await figures('POST');
    expect(await figures('GET')).toEqual(before);
    expect(JSON.stringify(before)).toContain('41000');
    await world.set('a1', { manager: 'mb' });
    try {
      // The opportunity of a1 is in the manager's sums now.
      const kept = await figures('GET');
      const fresh = await figures('POST');
      expect(JSON.stringify(fresh)).toContain('41900');
      expect(kept).toEqual(fresh);
    } finally {
      await world.set('a1', { manager: 'ma' });
    }
  });

  it('are worked out again once a field they add up is hidden from the person\'s role, without a press on Refresh', async () => {
    const figures = async (how: 'GET' | 'POST'): Promise<string> =>
      JSON.stringify((await world.as('b1').good<{ components: unknown }>(how, how === 'GET' ? '/dashboards/Sales_Overview' : '/dashboards/Sales_Overview/refresh', how === 'GET' ? undefined : {})).components);
    expect(await figures('POST')).toContain('41000');
    expect(await figures('GET')).toContain('41000');
    const ada = world.as('ada');
    const at = '/builder/designs/field/Opportunity.Amount';
    const amount = await ada.good<{ label: string; body: object; version: number }>('GET', at);
    await ada.good('PUT', at, { label: amount.label, body: { ...amount.body, access: { rep: 'hidden' } }, baseVersion: amount.version });
    try {
      expect(await figures('GET')).not.toContain('41000');
    } finally {
      await ada.good('PUT', at, { label: amount.label, body: amount.body, baseVersion: (await ada.good<{ version: number }>('GET', at)).version });
    }
  });
});

describe('a value that a new record starts with', () => {
  it('reads nothing through a lookup to a record that is closed to the person', async () => {
    const ada = world.as('ada');
    const action = await ada.good<{ label: string; version: number; body: Record<string, unknown> }>('GET', '/builder/designs/quickAction/Task.NewTask');
    await ada.good('PUT', '/builder/designs/quickAction/Task.NewTask', { label: action.label, baseVersion: action.version, body: { ...action.body, fieldOverrides: [{ field: 'Description', formula: 'Opportunity.Campaign.Name' }] } });
    const starts = async (who: Person): Promise<unknown> => (await world.as(who).good<Record<string, unknown>>('GET', `/records/Task/new-defaults?parent=${a1.deal}&action=Task.NewTask`))['Description'];
    expect(await starts('ada')).toBe('Sedgewick Fair');
    expect(await starts('a1') ?? null).toBeNull();
    expect(await starts('ma') ?? null).toBeNull();
  });
});

describe('the recycle bin, where everybody reads the records', () => {
  it('shows a deleted record only to who could delete it, and nobody else brings it back', async () => {
    const account = await world.make('Account', { Name: 'Thornby Glass' }, 'b1');
    expect(await status('a1', 'GET', `/records/Account/${account}`)).toBe(200);
    await world.as('b1').good('DELETE', `/records/Account/${account}`);
    for (const who of ['a1', 'ma', 'des'] as const) {
      expect(JSON.stringify(await world.as(who).good('GET', '/recycle-bin')), who).not.toContain(account);
      expect(JSON.stringify(await world.as(who).good('GET', '/recycle-bin?search=Thornby')), who).not.toContain('Thornby');
      expect(await status(who, 'POST', `/records/Account/${account}/undelete`), who).not.toBe(200);
    }
    expect(await valueOf('User', world.id.b1, 'FirstName')).toBe('B1');
    for (const who of ['b1', 'mb', 'ada'] as const) expect(JSON.stringify(await world.as(who).good('GET', '/recycle-bin')), who).toContain(account);
    expect(await status('a1', 'GET', `/records/Account/${account}`)).toBe(404);
    expect(await status('mb', 'POST', `/records/Account/${account}/undelete`)).toBe(200);
    expect(await status('a1', 'GET', `/records/Account/${account}`)).toBe(200);
  });
});

describe('a role that makes no records', () => {
  it('makes none by another way either: not by converting a lead, not by a quick action, not behind an address for something else', async () => {
    const lead = await world.make('Lead', { LastName: 'Lookman', Company: 'Lookman Stores' }, 'look');
    expect(await status('look', 'PATCH', `/records/Lead/${lead}`, { values: { City: 'Wells' } })).toBe(200);
    expect(await status('look', 'POST', '/records/Lead', { values: { LastName: 'New', Company: 'New Co' } })).toBe(403);

    const tasks = async (): Promise<number> => (await world.as('ada').good<{ records: unknown[] }>('POST', '/query', { object: 'Task', fields: ['Id'], filters: [{ field: 'WhoId', operator: 'equals', value: lead }] })).records.length;
    const called = await world.as('look').call('POST', '/actions/Task.LogACall', { recordId: lead, values: { Subject: 'Called Lookman', WhoId: lead } });
    expect([called.status, JSON.stringify(called.body)]).toEqual([403, expect.stringContaining("You can't add records of this kind.")]);
    expect(await tasks()).toBe(0);

    const converted = await world.as('look').call('POST', `/leads/${lead}/convert`, { account: { create: {} }, contact: { create: {} }, opportunity: null, convertedStatus: 'Converted' });
    expect([converted.status, JSON.stringify(converted.body)]).toEqual([403, expect.stringContaining("You can't add records of this kind.")]);
    expect(await valueOf('Lead', lead, 'IsConverted')).toBe(false);
    expect(await found('ada', 'Account', ['Name'])).not.toContain('Lookman Stores');

    // The same person with a role that makes records does all of it.
    await world.set('look', { role: 'rep' });
    try {
      expect(await status('look', 'POST', '/actions/Task.LogACall', { recordId: lead, values: { Subject: 'Called Lookman', WhoId: lead } })).toBe(200);
      expect(await tasks()).toBe(1);
    } finally {
      await world.set('look', { role: 'reader' });
    }
  });
});

describe('an AI program of somebody who may build and is no admin', () => {
  const flow = {
    label: 'Try it', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Get_It' } },
    recordLookups: [{ name: 'Get_It', label: 'Get It', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: { stringValue: 'Designer and Sons' } }], getFirstRecordOnly: true, storeOutputAutomatically: true, connector: { targetReference: 'Keep' } }],
    variables: [{ name: 'found', dataType: 'String', isCollection: false, isInput: false, isOutput: true }],
    assignments: [{ name: 'Keep', label: 'Keep', assignmentItems: [{ assignToReference: 'found', operator: 'Assign', value: { elementReference: 'Get_It.LastName' } }] }],
  };

  it('tries an automation only on what the try itself makes up: it finds no record that is there, not even its person\'s own', async () => {
    await world.make('Lead', { LastName: 'Drawer', Company: 'Designer and Sons' }, 'des');
    await world.as('des').good('PUT', '/ai', { mode: 'build' });
    const body = { name: 'Try_It', body: flow, inputs: {} };
    // The person at the page finds their own record with it.
    expect((await world.as('des').good<{ result: { outputs: Record<string, unknown> } }>('POST', '/builder/flows/debug', body)).result.outputs).toEqual({ found: 'Drawer' });
    const tried = await world.as('des').ai('POST', '/builder/flows/debug', body);
    expect(tried.status, JSON.stringify(tried.body).slice(0, 400)).toBe(200);
    expect(tried.body.result.outputs).toEqual({ found: null });
    expect(JSON.stringify(tried.body)).not.toContain('Drawer');
  });
});

describe('somebody who may build and is no admin', () => {
  it('is no admin at any address that asks for one', async () => {
    const REP = { others: { see: true, create: true, edit: true, delete: true, import: false, export: false }, program: { builder: false, reports: true, transfer: false } };
    for (const [method, path, body] of [
      ['GET', '/team/roles', undefined], ['PUT', '/team/roles/rep', { objects: {}, ...REP, program: { ...REP.program, builder: true } }], ['PUT', '/team/sharing/Lead', { sharing: 'edit' }],
      ['PUT', '/team/turns/Lead', { on: true, people: [world.id.des] }], ['GET', '/team/log', undefined], ['GET', '/team/people', undefined], ['POST', '/data/exports/full', {}], ['GET', '/flows/waiting', undefined],
      ['GET', `/team/people/${world.id.a1}/closed-to/${world.id.b1}`, undefined],
    ] as const) expect(await status('des', method, path, body), `${method} ${path}`).toBe(403);
    expect(await status('des', 'GET', '/builder/designs/field/Lead.Company')).toBe(200);
    expect((await world.as('ada').good<{ objects: { name: string; sharing: string }[] }>('GET', '/team/roles')).objects.find((o) => o.name === 'Lead')?.sharing).toBe('private');
  });

  it('has only their own imports, also with the right to import', async () => {
    const mine = await world.as('mb').upload('/data/imports', 'leads.csv', Buffer.from('Last Name,Company\r\nQuoin,Quoin Brick\r\n'), { object: 'Lead' });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    const id = (mine.body as ImportView).id;
    // The designers get the right to import leads.
    const designer = { others: { see: true, create: true, edit: true, delete: true, import: false, export: false }, program: { builder: true, reports: true, transfer: false } };
    await world.as('ada').good('PUT', '/team/roles/designer', { objects: { Lead: { see: true, create: true, edit: true, delete: true, import: true, export: false } }, ...designer });
    expect(await world.as('des').good('GET', '/data/imports')).toEqual([]);
    const [closed, none] = [await world.as('des').call('GET', `/data/imports/${id}`), await world.as('des').call('GET', `/data/imports/${id.slice(0, -4)}${id.endsWith('0000') ? '1111' : '0000'}`)];
    expect([closed.status, closed.body]).toEqual([404, none.body]);
    expect(await status('ada', 'GET', `/data/imports/${id}`)).toBe(200);
  });
});

describe('a list for everybody', () => {
  it('is made and changed by nobody who may not build, and by somebody who may', async () => {
    const list = (shared: boolean) => ({ label: 'Every Pell', name: null, shared, body: { filterScope: 'Everything', columns: ['LastName'], filters: [], booleanFilter: null } });
    const refused = await world.as('a1').call('POST', '/lists/Lead', list(true));
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([403, expect.stringContaining('Only somebody who may use the App Builder')]);
    const own = await world.as('a1').good<{ name: string }>('POST', '/lists/Lead', list(false));
    expect(await status('a1', 'PUT', `/lists/Lead/${own.name}`, { ...list(true), name: undefined })).toBe(403);
    expect(await status('ma', 'POST', '/lists/Lead', list(true))).toBe(403);
    expect(await status('des', 'POST', '/lists/Lead', { ...list(true), label: 'Every lead there is' })).toBe(200);
  });
});

describe('what was done and what is planned on a record', () => {
  it('counts no event that the person does not see', async () => {
    const contact = await world.make('Contact', { LastName: 'Marlowe', AccountId: b1.account }, 'b1');
    await world.as('b1').good('POST', '/records/Event', { values: { Subject: 'Quiet lunch', StartDateTime: '2027-01-13T18:00:00.000Z', EndDateTime: '2027-01-13T19:00:00.000Z', WhoId: contact, IsPrivate: true } });
    const counts = async (who: Person) => (await world.as(who).good<{ counts: Record<string, number> }>('POST', '/intelligence/Contact/query', { created: 'ALL', filters: [{ field: 'LastName', operator: 'equals', value: 'Marlowe' }] })).counts;
    expect(await counts('b1')).toMatchObject({ total: 1, upcoming: 1, noUpcoming: 0 });
    expect(await counts('a1')).toMatchObject({ total: 1, upcoming: 0, noUpcoming: 1 });
    expect(await counts('mb')).toMatchObject({ total: 1, upcoming: 0, noUpcoming: 1 });
    expect(await counts('ada')).toMatchObject({ total: 1, upcoming: 1, noUpcoming: 0 });
  });
});
