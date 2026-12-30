import { describe, expect, it } from 'vitest';
import type { CalendarItem } from '../../../../packages/platform/src/calendar-api.js';
import { barsOn, daysShown, endedAt, fitted, movedBy, nextHourOn, piecesOn, placeIn, stayOf, stepped, stretchedTo, stretchOf, titleOf, whenText, zoneText, type Stay } from '../calendar/dates';

const ZONE = 'America/Menominee';
const RECORD: CalendarItem['record'] = { object: 'Event', id: '00U1', title: 'Meeting', lastModified: null, who: null, what: null, location: null, mayEdit: true, mayDelete: true };
const day = (y: number, m: number, d: number) => ({ y, m, d });
const TUESDAY = day(2026, 12, 22);
const timed = (start: string, end: string): CalendarItem => ({ calendar: 'events', allDay: false, start: `${start}:00.000Z`, end: `${end}:00.000Z`, record: RECORD });
const whole = (start: string, end = start): CalendarItem => ({ calendar: 'events', allDay: true, start, end, record: RECORD });
const stay = (item: CalendarItem): Stay => stayOf(item, ZONE)!;
/** Hours of December 22 in Menominee. */
const at = (from: number, to: number): Stay => stay(timed(`2026-12-22T${String(from + 6).padStart(2, '0')}:00`, `2026-12-22T${String(to + 6).padStart(2, '0')}:00`));

describe('the address and the title', () => {
  it('opens this week when the address says nothing, or nothing that makes sense', () => {
    expect(placeIn('', TUESDAY)).toEqual({ view: 'week', date: TUESDAY });
    expect(placeIn('?startDate=2026-02-31&view=year', TUESDAY)).toEqual({ view: 'week', date: TUESDAY });
    expect(placeIn('?startDate=2027-01-05&view=month', TUESDAY)).toEqual({ view: 'month', date: day(2027, 1, 5) });
  });
  it('names the week, the day or the month', () => {
    expect((['week', 'day', 'month'] as const).map((v) => titleOf(v, TUESDAY))).toEqual([
      'December 20, 2026–December 26, 2026', 'December 22, 2026', 'December 2026',
    ]);
  });
});

describe('the days that show', () => {
  it('run from Sunday to Saturday, over the end of a year', () => {
    const days = daysShown('week', day(2027, 1, 1));
    expect([days[0], days[6]]).toEqual([day(2026, 12, 27), day(2027, 1, 2)]);
  });
  it('fill whole weeks around a month: four, five or six', () => {
    expect([day(2026, 2, 10), TUESDAY, day(2027, 5, 1)].map((d) => daysShown('month', d).length / 7)).toEqual([4, 5, 6]);
    expect(daysShown('month', TUESDAY)[0]).toEqual(day(2026, 11, 29));
  });
  it('move on by a week, a day or a month, and no month is skipped from the 31st', () => {
    expect(stepped('week', TUESDAY, 1)).toEqual(day(2026, 12, 29));
    expect(stepped('day', day(2027, 3, 1), -1)).toEqual(day(2027, 2, 28));
    expect(stepped('month', day(2027, 1, 31), 1)).toEqual(day(2027, 2, 1));
    expect(stepped('month', TUESDAY, 1)).toEqual(day(2027, 1, 1));
  });
});

describe('the clock', () => {
  it('names the time zone of that day, summer and half hours included', () => {
    expect([TUESDAY, day(2027, 7, 1), day(2027, 3, 14)].map((d) => zoneText(ZONE, d))).toEqual(['GMT −6', 'GMT −5', 'GMT −5']);
    expect([zoneText('Asia/Kolkata', TUESDAY), zoneText('Etc/UTC', TUESDAY)]).toEqual(['GMT +5:30', 'GMT +0']);
  });
  it('places an event by its clock on the days the clock changes', () => {
    // 1:30 to 3:30 am on March 14 is one hour long; the clock jumps from 2 to 3.
    expect(stay(timed('2027-03-14T07:30', '2027-03-14T08:30'))).toMatchObject({ first: day(2027, 3, 14), from: 90, to: 210 });
    expect(stay(timed('2027-11-07T15:00', '2027-11-07T16:00'))).toMatchObject({ first: day(2027, 11, 7), from: 540, to: 600 });
  });
  it('keeps an event that ends at midnight on its own day', () => {
    expect(stay(timed('2026-12-23T04:00', '2026-12-23T06:00'))).toMatchObject({ first: TUESDAY, last: TUESDAY, from: 1320, to: 1440 });
  });
  it('gives a new event of a day the next hour, and never the day after', () => {
    const now = Date.parse('2026-12-22T19:20:00Z');
    expect(nextHourOn(day(2026, 12, 24), now, ZONE)).toBe('2026-12-24T20:00:00.000Z');
    expect(nextHourOn(TUESDAY, Date.parse('2026-12-23T05:20:00Z'), ZONE)).toBe('2026-12-23T05:00:00.000Z');
  });
  it('says how long an event is where the clock is put back or forward in it', () => {
    // On November 7 the clock shows 1:30 am twice.
    expect(whenText(stay(timed('2027-11-07T06:30', '2027-11-07T07:30')), ZONE)).toBe('Sunday, November 7, 2027, 1:30 AM – 1:30 AM (1 hour)');
    expect(whenText(stay(timed('2027-11-07T06:30', '2027-11-07T08:15')), ZONE)).toBe('Sunday, November 7, 2027, 1:30 AM – 2:15 AM (1 hour 45 minutes)');
  });
  it('says when it is', () => {
    expect(whenText(at(9, 10), ZONE)).toBe('Tuesday, December 22, 2026, 9:00 AM – 10:00 AM');
    expect(whenText(stay(whole('2026-12-22')), ZONE)).toBe('Tuesday, December 22, 2026, All Day');
    expect(whenText(stay(timed('2026-12-23T05:00', '2026-12-23T07:00')), ZONE)).toBe('Tuesday, December 22, 2026, 11:00 PM – Wednesday, December 23, 2026, 1:00 AM');
  });
});

describe('events beside each other', () => {
  const places = (stays: readonly Stay[]) => piecesOn(TUESDAY, stays).map((p) => [p.top / 60, p.column, p.columns]);
  it('share the width only with those they overlap', () => {
    expect(places([at(9, 11), at(10, 12), at(11, 12), at(13, 14)])).toEqual([[9, 0, 2], [10, 1, 2], [11, 0, 2], [13, 0, 1]]);
  });
  it('do not overlap when one begins as the other ends', () => {
    expect(places([at(9, 10), at(10, 11)])).toEqual([[9, 0, 1], [10, 0, 1]]);
  });
  it('have a part on each day they touch, and room for their words', () => {
    const night = stay(timed('2026-12-23T05:00', '2026-12-23T07:00'));
    expect(piecesOn(TUESDAY, [night])).toMatchObject([{ top: 1380, bottom: 1440, isLast: false }]);
    expect(piecesOn(day(2026, 12, 23), [night])).toMatchObject([{ top: 0, bottom: 60, isLast: true }]);
    expect(piecesOn(TUESDAY, [stay(timed('2026-12-23T05:55', '2026-12-23T05:55'))])).toMatchObject([{ top: 1410, bottom: 1440 }]);
  });
});

describe('bars over several days', () => {
  const week = daysShown('week', TUESDAY);
  it('take the first lane that is free, and are cut at the edge of the week', () => {
    const bars = barsOn(week, [stay(whole('2026-12-22', '2026-12-24')), stay(whole('2026-12-10', '2026-12-21')), stay(whole('2026-12-23')), stay(whole('2026-12-27'))]);
    expect(bars.map((b) => [b.from, b.to, b.lane])).toEqual([[0, 1, 0], [2, 4, 0], [3, 3, 1]]);
  });
  it('give way to a count when they do not fit', () => {
    const bars = barsOn(week, [at(9, 10), at(10, 11), at(11, 12), at(12, 13)]);
    expect(fitted(bars, 7, 4)).toMatchObject({ shown: { length: 4 }, more: [0, 0, 0, 0, 0, 0, 0] });
    expect(fitted(bars, 7, 3)).toMatchObject({ shown: { length: 2 }, more: [0, 0, 2, 0, 0, 0, 0] });
  });
});

describe('dragging', () => {
  it('keeps the hour on the clock and the length, also over a clock change', () => {
    // Friday 9 am to 10:30 am, three days later and half an hour later.
    expect(movedBy(timed('2027-03-12T15:00', '2027-03-12T16:30'), 3, 30, ZONE)).toEqual({ start: '2027-03-15T14:30:00.000Z', end: '2027-03-15T16:00:00.000Z' });
    expect(movedBy(timed('2026-12-22T07:00', '2026-12-22T08:00'), 0, -120, ZONE).start).toBe('2026-12-22T05:00:00.000Z');
  });
  it('gives a new end that stays after the start', () => {
    const event = timed('2026-12-22T15:00', '2026-12-22T16:00');
    expect([660, 1440, 300].map((m) => endedAt(event, m, ZONE))).toEqual(['2026-12-22T17:00:00.000Z', '2026-12-23T06:00:00.000Z', '2026-12-22T15:15:00.000Z']);
  });
  it('stretches a short event from its real end, not from where it is drawn to', () => {
    const [short] = piecesOn(TUESDAY, [stay(timed('2026-12-22T15:00', '2026-12-22T15:15'))]);
    expect([short!.bottom - short!.top, ...stretchOf(short!)]).toEqual([30, 0, 14 * 60 + 45]);
    expect([0, 15, 30].map((m) => stretchedTo(short!, m) - short!.top)).toEqual([30, 30, 45]);
    expect(endedAt(short!.stay.item, short!.stay.to + 15, ZONE)).toBe('2026-12-22T15:30:00.000Z');
    expect(stretchOf(piecesOn(TUESDAY, [stay(timed('2026-12-22T15:00', '2026-12-22T16:00'))])[0]!)).toEqual([-45, 14 * 60]);
  });
});
