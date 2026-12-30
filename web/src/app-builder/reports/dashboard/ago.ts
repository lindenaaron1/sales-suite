import { formatClock, formatDateInput, toIsoDate, wallClock } from '../../../ui';

/** "Dec 31, 2026, 2:30 PM": dashboards write their dates this way, other pages "12/31/2026, 2:30 PM". */
export function asOfWords(at: string, timeZone: string): string {
  const wall = wallClock(at, timeZone);
  return wall ? `${formatDateInput(toIsoDate(wall.date))}, ${formatClock(wall.time)}` : '';
}

/** Older numbers are worked out again when a dashboard is opened. */
export const FRESH_MS = 60_000;
export const isOld = (asOf: string, now: number = Date.now()): boolean => now - Date.parse(asOf) > FRESH_MS;

/** "3 days ago" */
export function agoWords(then: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(then)) / 60_000));
  const say = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'} ago`;
  if (minutes < 1) return 'just now';
  if (minutes < 60) return say(minutes, 'minute');
  return minutes < 1440 ? say(Math.floor(minutes / 60), 'hour') : say(Math.floor(minutes / 1440), 'day');
}
