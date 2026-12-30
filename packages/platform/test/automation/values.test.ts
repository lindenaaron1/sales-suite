import { describe, expect, it } from 'vitest';
import { NotANumber, toScalar } from '../../src/automation/values.js';

describe('a date or time written as text', () => {
  const zone = 'America/Chicago';
  it('is the day it shows, whatever the clock of the server', () => {
    for (const text of ['12/31/2026', '12/31/2026 11:30 PM', '2026-12-31', '2026-12-31T23:30:00']) expect(toScalar(text, 'date', zone), text).toBe('2026-12-31');
    expect(toScalar('2027-01-01T03:00:00Z', 'date', zone)).toBe('2026-12-31');
  });
  it('is a time in the time zone of the firm, also when the clocks have changed', () => {
    expect(toScalar('12/31/2026 9:00 AM', 'datetime', zone)).toBe('2026-12-31T15:00:00.000Z');
    expect(toScalar('7/4/2026, 12:05 AM', 'datetime', zone)).toBe('2026-07-04T05:05:00.000Z');
    expect(toScalar('7/4/2026', 'datetime', zone)).toBe('2026-07-04T05:00:00.000Z');
    expect(toScalar('2026-07-04T09:00:00', 'datetime', zone)).toBe('2026-07-04T14:00:00.000Z');
    expect(toScalar('2026-07-04T09:00:00-04:00', 'datetime', zone)).toBe('2026-07-04T13:00:00.000Z');
  });
  it('is refused when no calendar and no clock has it, and never becomes another one', () => {
    for (const type of ['date', 'datetime'] as const) {
      for (const text of ['2026-02-30', '02/30/2026', '2/29/2027', '13/1/2026', '2026-13-01', '2026-02-30T09:00', '4/31/2026 9:00 AM', '4/30/2026 9:75 AM', '4/30/2026 25:00', '2026-04-30T25:00']) expect(() => toScalar(text, type, zone), text).toThrow('is not a date');
      expect(() => toScalar('2/29/2028', type, zone)).not.toThrow();
    }
  });
  it('moves on when daylight saving skips it, as clocks do', () => {
    expect(toScalar('3/8/2026 2:30 AM', 'datetime', zone)).toBe('2026-03-08T08:30:00.000Z');
    expect(toScalar('2026-03-29T02:30:00', 'datetime', 'Europe/Vienna')).toBe('2026-03-29T01:30:00.000Z');
    // In Chile this day starts at 1:00.
    expect(toScalar('2026-09-06', 'datetime', 'America/Santiago')).toBe('2026-09-06T04:00:00.000Z');
  });
  it('is the first one when autumn shows it twice, and keeps the parts of a second', () => {
    expect(toScalar('11/1/2026 1:30 AM', 'datetime', zone)).toBe('2026-11-01T06:30:00.000Z');
    expect(toScalar('2026-10-25T02:30:00', 'datetime', 'Europe/Berlin')).toBe('2026-10-25T00:30:00.000Z');
    expect(toScalar('2026-03-08T04:30:00.500', 'datetime', zone)).toBe('2026-03-08T09:30:00.500Z');
  });
});

describe('a number written as text', () => {
  const number = (text: string) => toScalar(text, 'double', 'America/Chicago');
  it('is read with commas between thousands, and refused with one for decimals', () => {
    expect(['1,234.50', '$1,000', '12%', '-3', '', 'many', '10.0.0.1', '555.555.0100', '1.2.3'].map(number)).toEqual([1234.5, 1000, 12, -3, null, null, null, null, null]);
    for (const text of ['1,5', '1234,50', '12,34', '0,99']) {
      expect(() => number(text), text).toThrow(NotANumber);
      expect(() => number(text), text).toThrow(`is not a number. Use a point for decimals, for example ${text.replace(',', '.')}.`);
    }
  });
});
