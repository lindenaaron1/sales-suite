import { expect, it } from 'vitest';
import { serverWorld } from './world.js';

it('an event that ends at midnight is not on the day that begins then, and one without a length is on its own day', async () => {
  const world = await serverWorld();
  try {
    // 10 pm to midnight on March 2, and midnight on March 5, on the clock of the person (Chicago).
    for (const [Subject, StartDateTime, EndDateTime] of [['Late talk', '2027-03-03T04:00:00.000Z', '2027-03-03T06:00:00.000Z'], ['A moment', '2027-03-05T06:00:00.000Z', '2027-03-05T06:00:00.000Z']] as const) {
      expect((await world.call('POST', '/records/Event', { values: { Subject, StartDateTime, EndDateTime } })).status).toBe(200);
    }
    const on = async (from: string, to: string) => (await world.call('GET', `/calendars/items?from=${from}&to=${to}`)).body.items.map((i: { record: { title: string } }) => i.record.title);
    expect(await on('2027-03-02', '2027-03-03')).toEqual(['Late talk']);
    expect(await on('2027-03-03', '2027-03-04')).toEqual([]);
    expect(await on('2027-03-04', '2027-03-05')).toEqual([]);
    expect(await on('2027-03-05', '2027-03-06')).toEqual(['A moment']);
  } finally {
    await world.close();
  }
}, 180_000);
