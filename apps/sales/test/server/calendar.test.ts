import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues } from '@sales-suite/platform';
import { CALENDAR_COLORS, type CalendarItem } from '@sales-suite/platform/calendar-api';
import { daysOf } from '../../src/server/calendar/items.js';
import { serverWorld, type ServerWorld } from './world.js';

const [BLUE, PURPLE, TEAL] = CALENDAR_COLORS.map((c) => c.value) as [string, string, string];
let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld({ leads: 1 });
}, 180_000);
afterAll(() => world.close());

const good = async (method: string, path: string, body?: unknown) => {
  const answer = await world.call(method, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return answer.body;
};
const event = async (values: RecordValues): Promise<string> => (await good('POST', '/records/Event', { values })).id;
const items = async (from = '2026-12-20', to = '2026-12-27'): Promise<CalendarItem[]> => (await good('GET', `/calendars/items?from=${from}&to=${to}`)).items;
const titles = (found: readonly CalendarItem[]): (string | null)[] => found.map((i) => i.record?.title ?? null);

describe('my events', () => {
  const at = (hour: number) => ({ StartDateTime: `2026-12-22T${hour}:00:00.000Z`, EndDateTime: `2026-12-22T${hour + 1}:00:00.000Z` });

  it('are all there, with whom and where, and can be changed', async () => {
    await event({ Subject: 'Open talk', ...at(15), WhoId: await world.lead(), Location: 'Room 5' });
    await event({ Subject: 'Doctor', ...at(17) });
    const found = await items();
    expect(titles(found)).toEqual(['Open talk', 'Doctor']);
    expect(found[0]!.record).toMatchObject({ object: 'Event', location: 'Room 5', who: { name: expect.any(String) }, mayEdit: true, mayDelete: true });
  });

  it('are not there when they are switched off', async () => {
    expect(await good('PUT', '/calendars/settings', { hidden: ['events'] })).toEqual({ own: [], hidden: ['events'] });
    expect(await items()).toEqual([]);
    await good('PUT', '/calendars/settings', { hidden: [] });
    expect(await items()).toHaveLength(2);
  });
});

describe('the days that are asked for', () => {
  it('hold what touches them, on the clock of the person', async () => {
    const days = async (from: string, to: string) => titles((await items(from, to)).filter((i) => i.calendar === 'events'));
    // 11 pm on March 2 to 1 am on March 3 in Clifton.
    await event({ Subject: 'Over midnight', StartDateTime: '2027-03-03T05:00:00.000Z', EndDateTime: '2027-03-03T07:00:00.000Z' });
    await event({ Subject: 'Trip', StartDateTime: '2027-03-05T00:00:00.000Z', EndDateTime: '2027-03-06T00:00:00.000Z', IsAllDayEvent: true });
    expect(await days('2027-03-02', '2027-03-03')).toEqual(['Over midnight']);
    expect(await days('2027-03-03', '2027-03-04')).toEqual(['Over midnight']);
    expect(await days('2027-03-04', '2027-03-05')).toEqual([]);
    expect(await days('2027-03-06', '2027-03-07')).toEqual(['Trip']);
    expect(await days('2027-03-07', '2027-03-08')).toEqual([]);
    expect((await items('2027-03-05', '2027-03-06'))[0]).toMatchObject({ allDay: true, start: '2027-03-05', end: '2027-03-06' });
  });

  it('are at most 45', async () => {
    for (const range of ['from=2026-12-01&to=2027-01-16', 'from=2026-12-02&to=2026-12-02', 'from=2026-12-01']) expect((await world.call('GET', `/calendars/items?${range}`)).status).toBe(400);
  });

  it('are the right ones for an all-day event that was saved here and for one that came from elsewhere', () => {
    expect(daysOf('2026-12-22T00:00:00.000Z', '2026-12-23T00:00:00.000Z', 'America/Chicago')).toEqual({ from: '2026-12-22', to: '2026-12-23' });
    expect(daysOf('2026-12-22T06:00:00.000Z', '2026-12-22T06:00:00.000Z', 'America/Chicago')).toEqual({ from: '2026-12-22', to: '2026-12-22' });
  });
});

describe("a calendar of an object's dates", () => {
  const closing = { name: 'Closings', object: 'Opportunity', startField: 'CloseDate', endField: null, list: null, nameField: 'Name' };
  const make = async (values: RecordValues): Promise<string> => (await good('POST', '/records/Opportunity', { values })).id;

  it('is made, changed and deleted, and has a color that was free', async () => {
    const [mine] = (await good('POST', '/calendars', closing)).own;
    expect(mine).toMatchObject({ ...closing, color: PURPLE });
    expect((await good('POST', '/calendars', { ...closing, name: 'Again' })).own[1].color).toBe(TEAL);
    expect((await good('PUT', `/calendars/${mine.id}`, { ...closing, name: 'Deals', color: BLUE })).own[0]).toMatchObject({ id: mine.id, name: 'Deals', color: BLUE });
    expect((await good('DELETE', `/calendars/${mine.id}`)).own).toHaveLength(1);
  });

  it('shows its records on their days', async () => {
    const id = await make({ Name: 'Harbor Mills', StageName: 'Prospecting', CloseDate: '2027-05-04' });
    const [item] = await items('2027-05-01', '2027-05-08');
    expect(item).toMatchObject({ allDay: true, start: '2027-05-04', end: '2027-05-04', record: { id, object: 'Opportunity', title: 'Harbor Mills' } });
    expect(await items('2027-05-05', '2027-05-08')).toEqual([]);
  });

  it('gives an hour to a time without an end', async () => {
    const { own } = await good('POST', '/calendars', { ...closing, name: 'New deals', startField: 'CreatedDate' });
    await make({ Name: 'Quarry Tools', StageName: 'Prospecting', CloseDate: '2027-07-30' });
    expect((await items()).filter((i) => i.calendar === own.at(-1).id && i.record?.title === 'Quarry Tools')).toMatchObject([{ allDay: false, start: '2026-12-21T17:00:00.000Z', end: '2026-12-21T18:00:00.000Z' }]);
  });

  it('is refused when it could not be read, and never shows events past the rules above', async () => {
    const wrong = [{ object: 'Event', startField: 'StartDateTime', nameField: 'Subject' }, { object: 'Nothing__c' }, { startField: 'Name' }, { endField: 'CreatedDate' }, { nameField: 'Nope__c' }, { name: ' ' }, { object: 'Lead', startField: 'CreatedDate', nameField: 'Phone' }];
    for (const change of wrong) expect((await world.call('POST', '/calendars', { ...closing, ...change })).status, JSON.stringify(change)).toBe(400);
    expect((await world.call('POST', '/calendars', { ...closing, list: 'Not_there' })).status).toBe(404);
  });
});

it('heads the list of events with the names of its columns', async () => {
  const { columns } = await good('POST', '/lists/Event/AllEvents/query', { limit: 1 });
  expect(columns.map((c: { label: string }) => c.label)).toEqual(['Subject', 'Name', 'Related To', 'Start Date & Time', 'End Date & Time', 'Location', 'Assigned Alias']);
});
