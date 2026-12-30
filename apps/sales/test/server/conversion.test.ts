import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import type { ConvertResult } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

const good = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body as T;
};
const made = async (object: string, values: RecordValues): Promise<string> => (await good('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
const read = async (object: string, id: string): Promise<RecordValues> => (await world.core.platform.records.get(world.core.systemContext(), object, id))!.values;
const convert = (lead: string, more: object = {}): Promise<ConvertResult> => good('POST', `/leads/${lead}/convert`, { account: { create: {} }, contact: { create: {} }, opportunity: { create: {} }, convertedStatus: 'Converted', ...more });

it('the events and e-mails of a lead go to its contact and opportunity, like its tasks', async () => {
  const lead = await made('Lead', { LastName: 'Vellum', Company: 'Vellum Pens', Email: 'vellum@example.com' });
  const task = await made('Task', { Subject: 'Call', Status: 'Not Started', WhoId: lead });
  const event = await made('Event', { Subject: 'Visit', WhoId: lead, StartDateTime: '2026-12-22T15:00:00.000Z', EndDateTime: '2026-12-22T16:00:00.000Z' });
  await good('POST', '/emails', { relatedTo: lead, to: ['vellum@example.com'], subject: 'Hello', html: '<p>Hi</p>' });
  const { records: [mail] } = await world.core.platform.records.query(world.core.systemContext(), { object: 'EmailMessage', fields: ['Id'], filters: [{ field: 'WhoId', operator: 'equals', value: lead }] });

  const { contactId, opportunityId } = await convert(lead);
  for (const [object, id, what] of [['Task', task, 'WhatId'], ['Event', event, 'WhatId'], ['EmailMessage', mail!.id, 'RelatedToId']] as const) {
    expect(await read(object, id), object).toMatchObject({ WhoId: contactId, [what]: opportunityId });
  }
});

it('an opportunity without a date of its own closes on the last day of the quarter', async () => {
  for (const [now, last, time = '17:00'] of [['2026-12-21', '2026-12-31'], ['2027-01-04', '2027-03-31'], ['2027-05-11', '2027-06-30'], ['2027-09-30', '2027-09-30'], ['2027-07-01', '2027-06-30', '03:00']] as const) {
    // Three hours after midnight in London it is still the evening before in Chicago.
    world.clock.now = new Date(`${now}T${time}:00Z`);
    const { opportunityId } = await convert(await made('Lead', { LastName: 'Quarter', Company: `Quarter ${now}` }));
    expect((await read('Opportunity', opportunityId!))['CloseDate'], now).toBe(last);
  }
});
