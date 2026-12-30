import { describe, expect, it } from 'vitest';
import { parseClock, parseDay, parseInstant, startOfDay } from '../../src/records/query/dates.js';
import { quickly } from '../support/quickly.js';

const at = (text: string, timeZone: string): string | undefined => parseInstant(text, timeZone)?.toISOString();
const [CHICAGO, BERLIN] = ['America/Chicago', 'Europe/Berlin'];

describe('a long text in the place of a date', () => {
  it.each([
    ['spaces before a letter', (n: number) => `12/25/2026 1:00 PM${' '.repeat(n)}x`], ['spaces before a name', (n: number) => `12/25/2026${' '.repeat(n)}1:00 PM CST`],
    ['digits', (n: number) => `${'1'.repeat(n)}x`], ['names', (n: number) => `1${' CST'.repeat(n / 4)}x`], ['a second with many places', (n: number) => `14:40:50.${'1'.repeat(n)}x`],
  ])('is refused at once: %s', (_, text) => {
    quickly((n) => expect([parseInstant(text(n), CHICAGO), parseDay(text(n)), parseClock(text(n))]).toEqual([null, null, null]));
  });
});

describe('a time on the clock of a time zone', () => {
  it('moves on when daylight saving skips it in spring', () => {
    expect(at('3/8/2026 2:30 AM', CHICAGO)).toBe('2026-03-08T08:30:00.000Z');
    expect(at('2026-03-29 02:30', BERLIN)).toBe('2026-03-29T01:30:00.000Z');
    // In Chile this day starts at 1:00.
    expect(startOfDay('2026-09-06', 'America/Santiago').toISOString()).toBe('2026-09-06T04:00:00.000Z');
  });

  it('is the first one when autumn shows it twice', () => {
    expect(at('11/1/2026 1:30 AM', CHICAGO)).toBe('2026-11-01T06:30:00.000Z');
    expect(at('2026-10-25 02:30', BERLIN)).toBe('2026-10-25T00:30:00.000Z');
    expect([at('2026-10-25 01:59', BERLIN), at('2026-10-25 03:00', BERLIN)]).toEqual(['2026-10-24T23:59:00.000Z', '2026-10-25T02:00:00.000Z']);
  });

  it('keeps the parts of a second, also around the change of the clocks', () => {
    expect(at('2026-03-08 04:30:00.500', CHICAGO)).toBe('2026-03-08T09:30:00.500Z');
    expect(at('2026-06-01 04:30:00.500', CHICAGO)).toBe('2026-06-01T09:30:00.500Z');
    expect(at('2026-10-25 02:30:00.250', BERLIN)).toBe('2026-10-25T00:30:00.250Z');
  });
});
