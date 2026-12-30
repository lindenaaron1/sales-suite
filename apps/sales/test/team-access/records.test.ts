import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type TeamWorld } from './world.js';

/** Who reaches which records, and what a record out of reach looks like from every side. */
let world: TeamWorld;
const lead = {} as Record<'a1' | 'a2' | 'b1' | 'ma' | 'ada', string>;
let account: string;
let neverWas: string;

beforeAll(async () => {
  world = await teamWorld();
  for (const who of ['a1', 'a2', 'b1', 'ma', 'ada'] as const) lead[who] = await world.make('Lead', { LastName: `Lead of ${who}`, Company: `Company of ${who}`, Email: `${who}@example.com`, NumberOfEmployees: 7 }, who);
  account = await world.make('Account', { Name: 'Account of b1' }, 'b1');
  neverWas = `${lead.a1.slice(0, 3)}000000000000ZZZ`;
}, 180_000);
afterAll(() => world.close());

describe('a record with an owner, where the object is private', () => {
  it('is there for its owner, the managers above them and an admin, and for nobody else', async () => {
    const sees = async (who: Parameters<TeamWorld['as']>[0]) => (await world.as(who).call('GET', `/records/Lead/${lead.a1}`)).status;
    expect(await sees('a1')).toBe(200);
    expect(await sees('ma')).toBe(200);
    expect(await sees('ada')).toBe(200);
    expect(await sees('a2')).toBe(404);
    expect(await sees('mb')).toBe(404);
    expect(await sees('b1')).toBe(404);
  });

  it('answers somebody who may not see it word for word like an id that never was', async () => {
    const asked = [
      ['GET', (id: string) => `/records/Lead/${id}`, undefined],
      ['PATCH', (id: string) => `/records/Lead/${id}`, { values: { Company: 'Taken' } }],
      ['DELETE', (id: string) => `/records/Lead/${id}`, undefined],
      ['GET', (id: string) => `/records/Lead/${id}/history`, undefined],
      ['GET', (id: string) => `/pages/record/Lead/${id}`, undefined],
      ['GET', (id: string) => `/activities/${id}`, undefined],
      ['GET', (id: string) => `/feed/${id}`, undefined],
      ['GET', (id: string) => `/following/${id}`, undefined],
    ] as const;
    for (const [method, path, body] of asked) {
      const [hidden, unknown] = [await world.as('a2').call(method, path(lead.a1), body), await world.as('a2').call(method, path(neverWas), body)];
      expect({ status: hidden.status, body: hidden.body }, `${method} ${path('<id>')}`).toEqual({ status: unknown.status, body: unknown.body });
    }
    const still = await world.as('a1').good('GET', `/records/Lead/${lead.a1}?fields=Company`);
    expect(still.values.Company).toBe('Company of a1');
  });

  it('is in no list, count, search or group of somebody who may not see it', async () => {
    const a2 = world.as('a2');
    const listed = await a2.good('POST', '/query', { object: 'Lead', fields: ['LastName'] });
    expect(listed.records.map((r: any) => r.values.LastName)).toEqual(['Lead of a2']);
    expect(listed.total ?? 1).toBe(1);
    const byNumber = await a2.good('POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field: 'Email', operator: 'equals', value: 'a1@example.com' }] });
    expect(byNumber.records).toEqual([]);
    const groups = await a2.good('POST', '/query/groups', { object: 'Lead', groupBy: 'Company' });
    expect(JSON.stringify(groups)).not.toContain('Company of a1');
    for (const path of ['/search?q=Lead%20of', '/search/suggest?q=Lead%20of', '/search?q=Company%20of%20a1']) {
      const found = JSON.stringify(await a2.good('GET', path));
      expect(found, path).not.toContain(lead.a1);
      expect(found, path).not.toContain('Lead of a1');
    }
    const forManager = await world.as('ma').good('POST', '/query', { object: 'Lead', fields: ['LastName'], sort: [{ field: 'LastName', direction: 'asc' }] });
    expect(forManager.records.map((r: any) => r.values.LastName)).toEqual(['Lead of a1', 'Lead of a2', 'Lead of ma']);
  });

  it('can be changed and deleted by its owner and those above, and tells the screens so', async () => {
    const own = await world.as('a1').good('GET', `/records/Lead/${lead.a1}`);
    expect(own.access).toEqual({ edit: true, delete: true });
    expect((await world.as('ma').call('PATCH', `/records/Lead/${lead.a1}`, { values: { Title: 'Changed by the manager' } })).status).toBe(200);
    expect((await world.as('a1').good('GET', `/records/Lead/${lead.a1}?fields=Title`)).values.Title).toBe('Changed by the manager');
  });
});

describe('an object that everybody reads', () => {
  it('shows its records to all, and only the owner and those above change or delete them', async () => {
    const seen = await world.as('a1').good('GET', `/records/Account/${account}`);
    expect(seen.access).toEqual({ edit: false, delete: false });
    const changed = await world.as('a1').call('PATCH', `/records/Account/${account}`, { values: { Name: 'Taken over' } });
    expect(changed.status).toBe(403);
    expect((await world.as('a1').call('DELETE', `/records/Account/${account}`)).status).toBe(403);
    expect((await world.as('mb').call('PATCH', `/records/Account/${account}`, { values: { Phone: '(555) 555-0100' } })).status).toBe(200);
    expect((await world.as('b1').good('GET', `/records/Account/${account}?fields=Name`)).values.Name).toBe('Account of b1');
  });

  it('lets everybody change them where the sharing says so, but not delete them or take them', async () => {
    await world.as('ada').good('PUT', '/team/sharing/Account', { sharing: 'edit' });
    expect((await world.as('a1').call('PATCH', `/records/Account/${account}`, { values: { Website: 'https://example.com' } })).status).toBe(200);
    expect((await world.as('a1').call('DELETE', `/records/Account/${account}`)).status).toBe(403);
    const taken = await world.as('a1').call('PATCH', `/records/Account/${account}`, { values: { OwnerId: world.id.a1 } });
    expect(taken.status).toBe(403);
    await world.as('ada').good('PUT', '/team/sharing/Account', { sharing: 'read' });
  });
});

describe('who a record belongs to', () => {
  it('is the person who makes it, and somebody else only with the right to give records away', async () => {
    const made = await world.as('a1').good('POST', '/records/Lead', { values: { LastName: 'Made by a1', Company: 'New Co' } });
    expect((await world.as('ada').good('GET', `/records/Lead/${made.id}?fields=OwnerId`)).values.OwnerId).toBe(world.id.a1);
    const forOther = await world.as('a1').call('POST', '/records/Lead', { values: { LastName: 'For a2', Company: 'New Co 2', OwnerId: world.id.a2 } });
    expect(forOther.status).toBe(403);
    const byManager = await world.as('ma').call('POST', '/records/Lead', { values: { LastName: 'For a2', Company: 'New Co 3', OwnerId: world.id.a2 } });
    expect(byManager.status).toBe(200);
  });

  it('can give their own record to anybody who works here, and then it is gone for them', async () => {
    const mine = await world.make('Lead', { LastName: 'Going away', Company: 'Moving Co' }, 'a1');
    const given = await world.as('a1').call('PATCH', `/records/Lead/${mine}`, { values: { OwnerId: world.id.b1 } });
    expect(given.status).toBe(200);
    expect(given.body.id).toBe(mine);
    expect(JSON.stringify(given.body)).not.toContain('Moving Co');
    expect((await world.as('a1').call('GET', `/records/Lead/${mine}`)).status).toBe(404);
    expect((await world.as('b1').call('GET', `/records/Lead/${mine}`)).status).toBe(200);
    const toNobody = await world.as('b1').call('PATCH', `/records/Lead/${mine}`, { values: { OwnerId: world.id.off } });
    expect(toNobody.status).toBe(403);
  });

  it('can not point a lookup at a record out of reach, and the answer is the one for a record that is gone', async () => {
    const hidden = await world.make('Opportunity', { Name: 'Deal of b1', StageName: 'Prospecting', CloseDate: '2027-01-31' }, 'b1');
    const unknownTarget = `${hidden.slice(0, 3)}000000000000ZZZ`;
    const [closed, gone] = [
      await world.as('a1').call('POST', '/records/Task', { values: { Subject: 'Call', WhatId: hidden } }),
      await world.as('a1').call('POST', '/records/Task', { values: { Subject: 'Call', WhatId: unknownTarget } }),
    ];
    expect(closed.status).toBe(400);
    expect(closed.body).toEqual(gone.body);
  });
});

describe('a copy of a record', () => {
  it('starts without a lookup to a record that is closed to the person, so that it can be saved', async () => {
    const campaign = await world.make('Campaign', { Name: 'Campaign of b1' }, 'b1');
    const deal = await world.make('Opportunity', { Name: 'Deal with a closed campaign', StageName: 'Prospecting', CloseDate: '2027-03-01', CampaignId: campaign, AccountId: account }, 'a1');
    const copy = await world.as('a1').good<Record<string, unknown>>('POST', `/records/Opportunity/${deal}/clone-defaults`, {});
    expect(copy).toMatchObject({ Name: 'Deal with a closed campaign', AccountId: account, OwnerId: world.id.a1 });
    expect('CampaignId' in copy).toBe(false);
    expect(JSON.stringify(copy)).not.toContain(campaign);
    expect((await world.as('a1').call('POST', '/records/Opportunity', { values: copy })).status).toBe(200);
    // Whoever sees the campaign gets it in the copy.
    expect(await world.as('ada').good('POST', `/records/Opportunity/${deal}/clone-defaults`, {})).toMatchObject({ CampaignId: campaign });
  });
});

describe('what the program made itself', () => {
  it('names nobody as its maker, and is not called a record that can\'t be opened', async () => {
    for (const who of ['a1', 'ma', 'ada'] as const) {
      const { display } = await world.as(who).good<{ display: Record<string, string> }>('GET', `/records/Lead/${lead[who]}?fields=LastName,CreatedById,OwnerId`);
      expect([who, display['CreatedById']]).toEqual([who, 'Automatic']);
      expect(display['OwnerId']).toBeTruthy();
    }
  });
});

describe('several records at once', () => {
  it('saves those in reach and refuses the others one by one, the same for hidden ones as for ids that never were', async () => {
    const answer = await world.as('a2').good('PATCH', '/records/Lead', { updates: [{ id: lead.a2, values: { Title: 'Mine' } }, { id: lead.a1, values: { Title: 'Not mine' } }, { id: neverWas, values: { Title: 'Nobody' } }] });
    const results = answer.results ?? answer;
    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(results[1].errors).toEqual(results[2].errors);
    expect((await world.as('a1').good('GET', `/records/Lead/${lead.a1}?fields=Title`)).values.Title).not.toBe('Not mine');
  });

  it('deletes from a list those that are the person\'s to delete, and leaves the others, a hidden one like one that never was', async () => {
    const { core } = world;
    const mine = [await world.make('Lead', { LastName: 'List One', Company: 'List Co' }, 'a2'), await world.make('Lead', { LastName: 'List Two', Company: 'List Co' }, 'a2')];
    const hidden = await world.make('Lead', { LastName: 'List Hidden', Company: 'List Co' }, 'b1');
    const readOnly = await world.make('Account', { Name: 'List Account' }, 'b1');
    const a2 = core.platform.context((await core.users.byId(core.db, world.id.a2))!, 'page');
    const refused = await core.platform.records.removeMany(a2, 'Lead', [mine[0]!, hidden, neverWas, mine[1]!]);
    expect([...refused.keys()]).toEqual([hidden, neverWas]);
    expect(refused.get(hidden)).toEqual(refused.get(neverWas));
    const left = await world.as('ada').good('POST', '/query', { object: 'Lead', fields: ['LastName'], filters: [{ field: 'Company', operator: 'equals', value: 'List Co' }] });
    expect(left.records.map((r: { id: string }) => r.id)).toEqual([hidden]);
    // A record that the person sees but may not delete says so.
    const seen = await core.platform.records.removeMany(a2, 'Account', [readOnly]);
    expect(seen.get(readOnly)).toMatchObject([{ code: 'INSUFFICIENT_ACCESS_OR_READONLY' }]);
    expect((await world.as('ada').call('GET', `/records/Account/${readOnly}`)).status).toBe(200);
    // The manager above deletes the list of their rep, and the server's own work deletes anything.
    const more = [await world.make('Lead', { LastName: 'List Three', Company: 'List Co' }, 'a2'), hidden];
    const ma = core.platform.context((await core.users.byId(core.db, world.id.ma))!, 'page');
    expect([...(await core.platform.records.removeMany(ma, 'Lead', more)).keys()]).toEqual([hidden]);
    expect((await core.platform.records.removeMany(core.systemContext(), 'Lead', [hidden])).size).toBe(0);
  });
});

describe('somebody who is switched off', () => {
  it('reaches nothing at all', async () => {
    for (const [method, path] of [['GET', '/session'], ['POST', '/query'], ['GET', `/records/Lead/${lead.a1}`], ['GET', '/team/names']] as const) {
      expect((await world.as('off').call(method, path, method === 'POST' ? { object: 'Lead', fields: ['LastName'] } : undefined)).status, path).toBe(401);
    }
  });
});
