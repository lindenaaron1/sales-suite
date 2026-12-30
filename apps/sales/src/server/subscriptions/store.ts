import type { Db } from '@sales-suite/platform';
import type { SubscribedKind, Subscription, SubscriptionSchedule } from '@sales-suite/platform/subscriptions-api';

/** How a due time ended. */
export type Outcome = 'written' | 'refreshed' | 'gone' | 'failed';

/** For the person, in the window. */
const PROBLEMS: Readonly<Record<Exclude<Outcome, 'written' | 'refreshed'>, string>> = {
  gone: 'The report or dashboard was not there.',
  failed: 'It failed three times.',
};

export interface DueRow extends SubscriptionSchedule {
  readonly id: string;
  readonly userId: string;
  readonly designId: string;
  readonly nextAt: string;
  readonly tries: number;
}

interface Row {
  readonly id: string | number; readonly user_id: string; readonly design_id: string; readonly frequency: SubscriptionSchedule['frequency']; readonly weekdays: readonly number[];
  readonly month_day: number; readonly hour: number; readonly email: boolean; readonly next_at: string; readonly tries: number;
  readonly last_at: string | null; readonly last_outcome: Outcome | null;
}

const iso = (at: string): string => new Date(at).toISOString();
const isoOrNull = (at: string | null): string | null => (at === null ? null : iso(at));
const scheduleOf = (r: Row): SubscriptionSchedule => ({ frequency: r.frequency, weekdays: r.weekdays, monthDay: r.month_day, hour: r.hour, email: r.email });

/** The person's subscriptions to what is not deleted. */
export async function subscriptionsOf(db: Db, userId: string, designId: string | null = null): Promise<readonly Subscription[]> {
  const { rows } = await db.query<Row & { kind: SubscribedKind; name: string }>(
    `SELECT s.*, d.kind, d.name FROM crm_subscriptions s JOIN crm_designs d ON d.id = s.design_id
     WHERE s.user_id = $1 AND d.deleted_at IS NULL AND ($2::text IS NULL OR s.design_id = $2) ORDER BY d.kind, d.name`, [userId, designId]);
  return rows.map((r) => ({
    ...scheduleOf(r), kind: r.kind, name: r.name, nextAt: iso(r.next_at), lastAt: isoOrNull(r.last_at),
    lastProblem: r.last_outcome === null || r.last_outcome === 'written' || r.last_outcome === 'refreshed' ? null : PROBLEMS[r.last_outcome],
  }));
}

export async function subscribe(db: Db, userId: string, designId: string, { frequency, weekdays, monthDay, hour, email }: SubscriptionSchedule, nextAt: Date): Promise<void> {
  await db.query(
    `INSERT INTO crm_subscriptions (user_id, design_id, frequency, weekdays, month_day, hour, email, next_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
     ON CONFLICT (user_id, design_id) DO UPDATE SET frequency = excluded.frequency, weekdays = excluded.weekdays, month_day = excluded.month_day, hour = excluded.hour,
       email = excluded.email, next_at = excluded.next_at, tries = 0`,
    [userId, designId, frequency, JSON.stringify(weekdays), monthDay, hour, email, nextAt.toISOString()]);
}

export async function unsubscribe(db: Db, userId: string, designId: string): Promise<void> {
  await db.query('DELETE FROM crm_subscriptions WHERE user_id = $1 AND design_id = $2', [userId, designId]);
}

export async function dueNow(db: Db, now: Date, most: number): Promise<readonly DueRow[]> {
  const { rows } = await db.query<Row>('SELECT * FROM crm_subscriptions WHERE next_at <= $1 ORDER BY next_at, id LIMIT $2', [now.toISOString(), most]);
  return rows.map((r) => ({ ...scheduleOf(r), id: String(r.id), userId: r.user_id, designId: r.design_id, nextAt: iso(r.next_at), tries: r.tries }));
}

// Each of these changes the row only while it is due at the same time: the person may change or end it meanwhile.

export async function countTry(db: Db, { id, nextAt }: DueRow): Promise<boolean> {
  return (await db.query('UPDATE crm_subscriptions SET tries = tries + 1 WHERE id = $1 AND next_at = $2 RETURNING id', [id, nextAt])).rows.length > 0;
}

export async function finish(db: Db, { id, nextAt }: DueRow, outcome: Outcome, now: Date, next: Date): Promise<void> {
  await db.query('UPDATE crm_subscriptions SET next_at = $3, last_at = $4, last_outcome = $5, tries = 0 WHERE id = $1 AND next_at = $2', [id, nextAt, next.toISOString(), now.toISOString(), outcome]);
}
