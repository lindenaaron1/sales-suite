import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamWorld, type Person, type TeamWorld } from './world.js';

/** Converting a lead: what was on a private lead must not be read by more people afterwards than before. */
let world: TeamWorld;

beforeAll(async () => {
  world = await teamWorld({ wide: true });
}, 180_000);
afterAll(() => world.close());

interface OnLead { readonly lead: string; readonly task: string; readonly note: string; readonly file: string; readonly mail: string }

/** A private lead of a1 with a task, a note, a file and a kept e-mail. */
async function leadWithAll(name: string): Promise<OnLead> {
  const a1 = world.as('a1');
  const lead = await world.make('Lead', { LastName: name, Company: `${name} Works` }, 'a1');
  const task = (await a1.good('POST', '/records/Task', { values: { Subject: `Call ${name}`, WhoId: lead } })).id;
  const note = (await a1.good('POST', '/records/Note', { values: { Title: `About ${name}`, Body: `<p>${name} pays late</p>`, ParentId: lead } })).id;
  const file = (await a1.upload('/files', `${name}.txt`, Buffer.from(`${name} pays late`), { recordId: lead })).body.id;
  const mail = await world.make('EmailMessage', { Subject: `Offer for ${name}`, WhoId: lead, FromAddress: 'a1@example.com', ToAddress: 'buyer@example.com', TextBody: `${name} pays late`, MessageDate: world.clock.now.toISOString(), Status: 'Sent' });
  return { lead, task, note, file, mail };
}

const pathsOf = ({ task, note, file, mail }: OnLead): readonly string[] => [`/records/Task/${task}`, `/records/Note/${note}`, `/notes/${note}`, `/files/${file}/content`, `/records/EmailMessage/${mail}`];

async function statuses(who: Person, on: OnLead): Promise<number[]> {
  return Promise.all(pathsOf(on).map(async (path) => (await world.as(who).call('GET', path)).status));
}

const body = (more: object = {}): object => ({ account: { create: {} }, contact: { create: {} }, opportunity: null, convertedStatus: 'Converted', ...more });

describe('converting a private lead', () => {
  it('leaves its task, note, file and e-mail closed to the other team, without an opportunity', async () => {
    const on = await leadWithAll('Marlowe');
    expect(await statuses('b2', on)).toEqual([404, 404, 404, 404, 404]);
    const made = await world.as('a1').good('POST', `/leads/${on.lead}/convert`, body());
    // Accounts and contacts are read by everybody.
    expect((await world.as('b2').call('GET', `/records/Contact/${made.contactId}`)).status).toBe(200);
    expect(await statuses('b2', on)).toEqual([404, 404, 404, 404, 404]);
    expect(await statuses('a1', on)).toEqual([200, 200, 200, 200, 200]);
    expect(await statuses('ma', on)).toEqual([200, 200, 200, 200, 200]);
    // They stay on the lead.
    expect((await world.as('a1').good('GET', `/records/Task/${on.task}`)).values['WhoId']).toBe(on.lead);
  });

  it('takes them to the opportunity alone, which is as private as the lead was', async () => {
    const on = await leadWithAll('Nettlebed');
    const made = await world.as('a1').good('POST', `/leads/${on.lead}/convert`, body({ opportunity: { create: { Name: 'Nettlebed deal' } } }));
    expect(await statuses('b2', on)).toEqual([404, 404, 404, 404, 404]);
    expect(await statuses('a1', on)).toEqual([200, 200, 200, 200, 200]);
    const task = (await world.as('a1').good('GET', `/records/Task/${on.task}`)).values;
    expect([task['WhatId'], task['WhoId']]).toEqual([made.opportunityId, on.lead]);
    expect((await world.as('a1').good('GET', `/records/EmailMessage/${on.mail}`)).values['RelatedToId']).toBe(made.opportunityId);
    const files = await world.as('a1').good('GET', `/files?recordId=${made.opportunityId}`);
    expect(JSON.stringify(files)).toContain('Nettlebed.txt');
    expect(JSON.stringify(await world.as('a1').good('GET', `/files?recordId=${made.contactId}`))).not.toContain('Nettlebed.txt');
    const noteOn = JSON.stringify((await world.as('a1').good('GET', `/notes/${on.note}`)).records);
    expect(noteOn).toContain(made.opportunityId);
    expect(noteOn).not.toContain(made.contactId);
  });

  it('shows them to everybody who sees the account when the person says so', async () => {
    const on = await leadWithAll('Oxlip');
    const made = await world.as('a1').good('POST', `/leads/${on.lead}/convert`, body({ showToAll: true }));
    expect(await statuses('b2', on)).toEqual([200, 200, 200, 200, 200]);
    expect((await world.as('b2').good('GET', `/records/Task/${on.task}`)).values['WhoId']).toBe(made.contactId);
  });

  it('goes by the sharing: where leads are read by everybody, nothing stays behind', async () => {
    await world.as('ada').good('PUT', '/team/sharing/Lead', { sharing: 'read' });
    try {
      const on = await leadWithAll('Pennywort');
      expect(await statuses('b2', on)).toEqual([200, 200, 200, 200, 200]);
      const made = await world.as('a1').good('POST', `/leads/${on.lead}/convert`, body());
      expect((await world.as('b2').good('GET', `/records/Task/${on.task}`)).values['WhoId']).toBe(made.contactId);
    } finally {
      await world.as('ada').good('PUT', '/team/sharing/Lead', { sharing: 'private' });
    }
  });

  it('says in its settings what stays behind, so that the window can tell it before the button', async () => {
    expect((await world.as('a1').good('GET', '/leads/convert-settings')).takes).toEqual(['Opportunity']);
    expect((await world.as('ada').good('GET', '/leads/convert-settings')).takes).toEqual(['Opportunity']);
  });
});

describe('converting onto a record that is there already', () => {
  it('needs the right to change it', async () => {
    const on = await leadWithAll('Quillon');
    const account = await world.make('Account', { Name: 'Quillon Works' }, 'b1');
    const contact = await world.make('Contact', { LastName: 'Quillon', AccountId: account }, 'b1');
    const a1 = world.as('a1');
    // a1 reads both and may change neither.
    expect((await a1.call('GET', `/records/Account/${account}`)).status).toBe(200);
    expect(await a1.call('POST', `/leads/${on.lead}/convert`, body({ account: { id: account } }))).toMatchObject({ status: 403, body: { message: "You can't change this record." } });
    expect(await a1.call('POST', `/leads/${on.lead}/convert`, body({ account: { id: account }, contact: { id: contact }, showToAll: true }))).toMatchObject({ status: 403 });
    expect((await a1.good('GET', `/records/Lead/${on.lead}`)).values['IsConverted']).toBe(false);
    // An opportunity out of reach is not there at all.
    const deal = await world.make('Opportunity', { Name: 'Quillon deal', StageName: 'Prospecting', CloseDate: '2027-03-31' }, 'b1');
    expect((await a1.call('POST', `/leads/${on.lead}/convert`, body({ opportunity: { id: deal } }))).status).toBe(404);
    // One's own account takes it.
    const mine = await world.make('Account', { Name: 'Quillon Own' }, 'a1');
    expect((await a1.good('POST', `/leads/${on.lead}/convert`, body({ account: { id: mine } }))).accountId).toBe(mine);
  });
});

describe('a role without opportunities', () => {
  it('converts a lead without one, and is refused with one', async () => {
    await world.set('a2', { role: 'lean' });
    try {
      const a2 = world.as('a2');
      expect((await a2.call('GET', '/records/Opportunity')).status).toBe(404);
      const settings = await a2.good('GET', '/leads/convert-settings');
      expect(settings.mapping.some((m: { mapsTo: string }) => m.mapsTo.startsWith('Opportunity.'))).toBe(false);
      expect(settings.mapping.some((m: { mapsTo: string }) => m.mapsTo.startsWith('Account.'))).toBe(true);
      const lead = await world.make('Lead', { LastName: 'Ragwort', Company: 'Ragwort Works' }, 'a2');
      const made = await a2.good('POST', `/leads/${lead}/convert`, body());
      expect(made.opportunityId).toBeNull();
      const other = await world.make('Lead', { LastName: 'Samphire', Company: 'Samphire Works' }, 'a2');
      expect((await a2.call('POST', `/leads/${other}/convert`, body({ opportunity: { create: { Name: 'Samphire deal' } } }))).status).toBe(404);
    } finally {
      await world.set('a2', { role: 'rep' });
    }
  });
});
