/**
 * Subscribe on a report or a dashboard: an e-mail with the numbers, on a schedule, to the person who asked for it and
 * nobody else. The address is never sent by the browser: the server takes it from the person's User record.
 *
 * GET /subscriptions -> Subscription[] : the person's own
 * GET, PUT { ...SubscriptionSchedule }, DELETE /subscriptions/:kind/:name -> SubscriptionAnswer
 */
export type SubscribedKind = 'report' | 'dashboard';

export interface SubscriptionSchedule {
  readonly frequency: 'daily' | 'weekly' | 'monthly';
  /** Weekly: 0 is Sunday. */
  readonly weekdays: readonly number[];
  /** Monthly: 1 to 31. A shorter month uses its last day. */
  readonly monthDay: number;
  /** 0 to 23, on the person's own clock. */
  readonly hour: number;
  /** Off: a dashboard is only refreshed. A report always sends. */
  readonly email: boolean;
}

export interface Subscription extends SubscriptionSchedule {
  readonly kind: SubscribedKind;
  readonly name: string;
  readonly nextAt: string;
  /** When it last came due, and why nothing went out then; null when it did. */
  readonly lastAt: string | null;
  readonly lastProblem: string | null;
}

export interface SubscriptionAnswer {
  readonly subscription: Subscription | null;
  readonly address: string;
  /** Why e-mails do not go out for now, in a sentence for the person; null when they do. */
  readonly waits: string | null;
}
