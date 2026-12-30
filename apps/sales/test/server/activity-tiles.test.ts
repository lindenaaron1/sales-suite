import { afterAll, beforeAll, expect, it } from 'vitest';
import { serverWorld, type ServerWorld } from './world.js';

// Monday, December 21, 2026, 11 in the morning in Chicago.
let world: ServerWorld;
beforeAll(async () => { world = await serverWorld(); }, 180_000);
afterAll(() => world.close());

it('counts an all-day event as due until its day is over, on the day it was given', async () => {
  const good = async (method: string, path: string, body?: unknown) => {
    const answer = await world.call(method, path, body);
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer.body;
  };
  const tiles = async (StartDateTime: string, IsAllDayEvent: boolean) => {
    const { id } = await good('POST', '/records/Account', { values: { Name: `Example ${StartDateTime} ${IsAllDayEvent}` } });
    await good('POST', '/records/Event', { values: { Subject: 'Visit', WhatId: id, StartDateTime, EndDateTime: StartDateTime, IsAllDayEvent } });
    const { counts } = await good('POST', '/intelligence/Account/query', { filters: [{ field: 'Id', operator: 'equals', value: id }], limit: 1 });
    return Object.entries(counts).filter(([name, count]) => name !== 'total' && count === 1).map(([name]) => name);
  };
  expect(await tiles('2026-12-21T06:00:00.000Z', true)).toEqual(['noActivity', 'dueToday']);
  expect(await tiles('2026-12-20T06:00:00.000Z', true)).toEqual(['noUpcoming']);
  // Imported ones are kept as midnight in UTC.
  expect(await tiles('2026-12-21T00:00:00.000Z', true)).toEqual(['noActivity', 'dueToday']);
  expect(await tiles('2026-12-22T00:00:00.000Z', true)).toEqual(['noActivity', 'upcoming']);
  expect(await tiles('2026-12-21T14:00:00.000Z', false)).toEqual(['noUpcoming']);
  expect(await tiles('2026-12-21T20:00:00.000Z', false)).toEqual(['noActivity', 'dueToday']);
});
