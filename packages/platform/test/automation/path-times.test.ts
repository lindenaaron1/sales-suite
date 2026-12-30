import { describe, expect, it } from 'vitest';
import { pathTime } from '../../src/automation/schedule.js';

describe('days and months of a scheduled path follow the calendar', () => {
  const now = new Date('2026-12-21T17:00:00Z');
  const cases: [string, number, string, string, string][] = [
    ['2026-11-01', 1, 'Days', 'America/Chicago', '2026-11-02T06:00:00.000Z'],
    ['2026-03-09', -1, 'Days', 'America/Chicago', '2026-03-08T06:00:00.000Z'],
    ['2026-03-01', 1, 'Months', 'Europe/Berlin', '2026-03-31T22:00:00.000Z'],
    ['2026-03-31', -1, 'Months', 'America/Chicago', '2026-02-28T06:00:00.000Z'],
    ['2028-01-31', 1, 'Months', 'America/Chicago', '2028-02-29T06:00:00.000Z'],
    ['2026-01-15', 6, 'Months', 'America/Chicago', '2026-07-15T05:00:00.000Z'],
    ['2026-03-08', 24, 'Hours', 'America/Chicago', '2026-03-09T06:00:00.000Z'],
  ];
  it.each(cases)('%s %i %s in %s', (from, offsetNumber, offsetUnit, zone, expected) => {
    expect(pathTime({ timeSource: 'RecordField', offsetNumber, offsetUnit } as never, from, now, zone)?.toISOString()).toBe(expected);
  });
});
