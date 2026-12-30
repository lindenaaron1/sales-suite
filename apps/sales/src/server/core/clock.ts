import type { UserContext } from '@sales-suite/platform';
import { dayIn } from '@sales-suite/platform/records';

/** The time zone of this computer. It holds until the person picks another one. */
export const COMPUTER_ZONE: string = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function isZone(name: string): boolean {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone !== '';
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD` on the person's own clock. */
export const today = ({ user, now }: { readonly user: Pick<UserContext, 'timeZone'>; readonly now: Date }): string => dayIn(now, user.timeZone);

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 0 is Sunday. */
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
