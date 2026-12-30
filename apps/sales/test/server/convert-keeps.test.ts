import { afterAll, beforeAll, expect, it } from 'vitest';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 2 }); }, 180_000);
afterAll(() => world.close());

it('takes the last day of the quarter by the clock of the person, also late on its last evening', async () => {
  const before = world.clock.now;
  world.clock.now = new Date('2027-01-01T03:30:00.000Z');
  try {
    const lead = await world.lead();
    const { id: ownerId, timeZone } = await world.core.users.owner(world.core.pageDb);
    expect(timeZone).toBe('America/Chicago');
    const made = await world.call('POST', `/leads/${lead}/convert`, { account: { create: { Name: 'Late Bakery' } }, contact: { create: {} }, opportunity: { create: { Name: 'Late deal' } }, ownerId, convertedStatus: 'Converted' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect((await world.call('GET', `/records/Opportunity/${made.body.opportunityId}`)).body.values.CloseDate).toBe('2026-12-31');
  } finally {
    world.clock.now = before;
  }
}, 60_000);

it('shows the notes and files of a converted lead on the contact and the account', async () => {
  const lead = await world.lead();
  const note = (await world.call('POST', '/records/Note', { values: { Title: 'Wants the blue one', ParentId: lead } })).body.id;
  expect((await world.upload('/files', 'contract.txt', Buffer.from('x'), { recordId: lead })).status).toBe(200);
  const ownerId = (await world.call('GET', `/records/Lead/${lead}`)).body.values.OwnerId;
  const made = await world.call('POST', `/leads/${lead}/convert`, { account: { create: { Name: 'Sample Orchard' } }, contact: { create: {} }, opportunity: null, ownerId, convertedStatus: 'Converted' });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const on = async (id: string) => [
    (await world.call('POST', '/query', { object: 'Note', fields: ['Title'], filters: [{ field: 'ParentId', operator: 'equals', value: id }] })).body.records.map((r: { id: string }) => r.id),
    (await world.call('GET', `/files?recordId=${id}`)).body.map((f: { name: string }) => f.name),
  ];
  const all = [[note], ['contract.txt']];
  expect({ contact: await on(made.body.contactId), account: await on(made.body.accountId), lead: await on(lead) }).toEqual({ contact: all, account: all, lead: all });
}, 60_000);
