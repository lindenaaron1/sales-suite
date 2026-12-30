import type { Subscription, SubscriptionSchedule } from '../../../../../packages/platform/src/subscriptions-api';

export const FREQUENCIES = [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }] as const;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, day) => ({ value: String(day), label }));
export const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
/** 12:00 AM to 11:00 PM */
export const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}` }));

/** What the window starts with. A weekly schedule starts on the working days. */
export function startOf(before: Subscription | null): SubscriptionSchedule {
  const { frequency, weekdays, monthDay, hour, email } = before ?? { frequency: 'daily', weekdays: [], monthDay: 1, hour: 8, email: true };
  return { frequency, weekdays: weekdays.length > 0 ? weekdays : [1, 2, 3, 4, 5], monthDay, hour, email };
}
/** What a person is told after subscribing. `at`: the next time, in words. */
export const subscribedWords = (email: boolean, at: string): string => (email
  ? `You are subscribed. The next e-mail is written down ${at}. This program sends no e-mail.`
  : `The next refresh is due ${at}.`);
export const problemOf = ({ frequency, weekdays }: SubscriptionSchedule): string | null => (frequency === 'weekly' && weekdays.length === 0 ? 'Choose at least one day.' : null);
