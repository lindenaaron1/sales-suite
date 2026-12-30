import { describe, expect, it } from 'vitest';
import { lastDue } from '../../src/automation/schedule.js';

const CHICAGO = 'America/Chicago';
/** The newest time an automation of 9:00 should have run, seen from an instant. December 21, 2026 is a Monday. */
const due = (frequency: 'Once' | 'Daily' | 'Weekdays' | 'Weekly', now: string, startDate = '2026-12-01'): string | undefined =>
  lastDue({ frequency, startDate, startTime: '09:00:00.000Z' }, new Date(now), CHICAGO)?.toISOString();

describe('when an automation with a schedule is due', () => {
  it('is Monday to Friday for "Weekdays", and not at the weekend', () => {
    const noon = (day: string): string | undefined => due('Weekdays', `${day}T18:00:00Z`);
    for (const day of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']) expect(noon(day), day).toBe(`${day}T15:00:00.000Z`);
    for (const day of ['2026-12-26', '2026-12-27']) expect(noon(day), day).toBe('2026-12-25T15:00:00.000Z');
    // Monday, a minute before nine.
    expect(due('Weekdays', '2026-12-28T14:59:00Z')).toBe('2026-12-25T15:00:00.000Z');
  });

  it('is every day for "Daily", and the weekday of its start for "Weekly"', () => {
    expect(due('Daily', '2026-12-27T18:00:00Z')).toBe('2026-12-27T15:00:00.000Z');
    expect(due('Weekly', '2026-12-29T18:00:00Z', '2026-12-02')).toBe('2026-12-23T15:00:00.000Z');
  });

  it('is never before its start, and once for "Once"', () => {
    expect(due('Daily', '2026-12-21T18:00:00Z', '2026-12-22')).toBeUndefined();
    expect([due('Once', '2026-12-21T14:00:00Z', '2026-12-21'), due('Once', '2026-12-30T14:00:00Z', '2026-12-21')]).toEqual([undefined, '2026-12-21T15:00:00.000Z']);
  });

  it('stays at nine on the clock of the person when the clocks change', () => {
    expect([due('Daily', '2026-03-07T18:00:00Z', '2026-03-01'), due('Daily', '2026-03-08T18:00:00Z', '2026-03-01')]).toEqual(['2026-03-07T15:00:00.000Z', '2026-03-08T14:00:00.000Z']);
    expect(due('Daily', '2026-11-01T18:00:00Z', '2026-10-01')).toBe('2026-11-01T15:00:00.000Z');
  });
});
