import type { Db, RunContext } from '@sales-suite/platform';
import type { FinishedEvent } from '@sales-suite/platform/import-export';
import type { Notice } from '@sales-suite/platform/api';
import { SYSTEM_USER } from './users.js';

const SHOWN = 50;
const KEPT = 200;
/** Reminders older than this are not brought up any more. */
const REMINDER_DAYS = 7;

const LONGEST = 500;

export interface NewNotice { readonly userId: string; readonly title: string; readonly text: string; readonly href: string | null }

export async function notify(db: Db, now: Date, { userId, title, text, href }: NewNotice): Promise<void> {
  await db.query('INSERT INTO crm_notices (user_id, title, text, href, at) VALUES ($1, $2, $3, $4, $5)', [userId, title, text.slice(0, LONGEST), href, now.toISOString()]);
  await trim(db, now, userId);
}

/** Of notices that come at the same moment each person gets the first, with how many more there are: the bell keeps only so many. */
export async function notifyOnce(db: Db, now: Date, notices: readonly NewNotice[]): Promise<void> {
  const byUser = new Map<string, NewNotice[]>();
  for (const notice of notices) byUser.set(notice.userId, [...byUser.get(notice.userId) ?? [], notice]);
  for (const [first, ...others] of byUser.values()) {
    const more = others.length > 0 ? ` ... and ${others.length} more` : '';
    await notify(db, now, { ...first!, text: `${first!.text.slice(0, LONGEST - more.length)}${more}` });
  }
}

/** A reminder that is still brought up must stay, or it would come again. */
async function trim(db: Db, now: Date, userId: string): Promise<void> {
  await db.query(
    `DELETE FROM crm_notices WHERE user_id = $1 AND id NOT IN (SELECT id FROM crm_notices WHERE user_id = $1 ORDER BY id DESC LIMIT $2::int)
       AND (title <> 'Reminder' OR at <= $3::timestamptz - make_interval(days => ${REMINDER_DAYS}))`, [userId, KEPT, now.toISOString()]);
}

export async function noticesOf({ db, user }: RunContext): Promise<readonly Notice[]> {
  const { rows } = await db.query<Omit<Notice, 'at'> & { at: Date | string }>('SELECT id::text AS id, title, text, href, at, read FROM crm_notices WHERE user_id = $1 ORDER BY crm_notices.id DESC LIMIT $2::int', [user.id, SHOWN]);
  return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}

/** Puts the reminders whose time has come in the bell, once each. A reminder set to another time comes again. */
export async function remind({ db, user, now }: RunContext): Promise<void> {
  const due = (object: 'Task' | 'Event', time: string): string => `SELECT id, subject, reminderdatetime AS at, '/sales/r/${object}/' || id || '/view' AS href FROM o_${object.toLowerCase()}
    WHERE ownerid = $1 AND isreminderset AND NOT isdeleted AND reminderdatetime <= $2::timestamptz AND reminderdatetime > $2::timestamptz - make_interval(days => ${REMINDER_DAYS}) AND ${time}`;
  const { rows } = await db.query(
    `INSERT INTO crm_notices (user_id, title, text, href, at)
     SELECT $1, 'Reminder', COALESCE(left(r.subject, 500), ''), r.href, r.at FROM (${due('Task', 'isclosed IS NOT TRUE')} UNION ALL ${due('Event', 'true')}) r
     WHERE NOT EXISTS (SELECT 1 FROM crm_notices n WHERE n.user_id = $1 AND n.title = 'Reminder' AND n.href = r.href AND n.at = r.at) ORDER BY r.at
     ON CONFLICT DO NOTHING RETURNING id`, [user.id, now.toISOString()]);
  if (rows.length > 0) await trim(db, now, user.id);
}

/** Up to the newest one the person has seen: one that came in meanwhile stays unread. */
export async function readNotices({ db, user }: RunContext, upTo: string): Promise<void> {
  await db.query('UPDATE crm_notices SET read = true WHERE user_id = $1 AND id <= $2::bigint AND NOT read', [user.id, upTo]);
}

const WORDS: Readonly<Record<FinishedEvent['what'], readonly [done: string, failed: string]>> = {
  preview: ['The preview of your import is ready', 'The preview of your import has failed'],
  import: ['Your import has completed', 'Your import has failed'],
  undo: ['Your import has been undone', 'Your import could not be undone completely'],
  export: ['Your export is ready', 'Your export has failed'],
};

/** Names no file and nothing in it. */
export async function noticeOfWork(db: Db, now: Date, { what, id, userId, ok }: FinishedEvent): Promise<void> {
  if (userId === SYSTEM_USER.id) return;
  const [text, href] = what === 'export' ? ['Open the exports to download it.', '/builder/data/export'] : ['Open the import to see its results.', `/builder/data/import/${id}`];
  await notify(db, now, { userId, title: WORDS[what][ok ? 0 : 1], text: text!, href: href! });
}

