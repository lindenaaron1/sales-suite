import type { Db, RunContext } from '@sales-suite/platform';
import type { NotSentMail, NotSentView } from '@sales-suite/platform/api';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from '../records/defaults.js';

export type NewMail = Omit<NotSentMail, 'id' | 'at' | 'cc' | 'bcc' | 'html' | 'attachments' | 'record'> & Partial<Pick<NotSentMail, 'cc' | 'bcc' | 'html' | 'attachments'>> & {
  readonly recordId?: string | null;
  /** One e-mail of a key is written down, however often it is asked for. */
  readonly key?: string;
};

const PAGE = 50;
/** The oldest go when there are more. */
const KEPT = 5000;

/** Writes down an e-mail that a sending program would have sent. False when one with its key is there already. */
export async function writeDown(db: Db, { now, user }: Pick<RunContext, 'now' | 'user'>, mail: NewMail): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO crm_not_sent (at, user_id, origin, source, record_id, to_addresses, cc_addresses, bcc_addresses, subject, text, html, attachments, key)
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7::text[], $8::text[], $9, $10, $11, $12::text[], $13) ON CONFLICT (key) DO NOTHING RETURNING id`,
    [now.toISOString(), user.id, mail.origin, mail.source, mail.recordId ?? null, mail.to, mail.cc ?? [], mail.bcc ?? [], mail.subject, mail.text, mail.html ?? null, mail.attachments ?? [], mail.key ?? null]);
  if (rows[0]) await db.query('DELETE FROM crm_not_sent WHERE id <= $1::bigint - $2::int', [rows[0].id, KEPT]);
  return rows.length > 0;
}

interface Row {
  readonly id: string; readonly at: string | Date; readonly origin: NotSentMail['origin']; readonly source: string | null; readonly record_id: string | null; readonly to_addresses: readonly string[];
  readonly cc_addresses: readonly string[]; readonly bcc_addresses: readonly string[]; readonly subject: string; readonly text: string; readonly html: string | null; readonly attachments: readonly string[];
}

export async function notSent(call: SalesCall): Promise<NotSentView> {
  const { ctx, query, views } = call;
  const [before, record] = [query.has('before') ? query.int('before', { min: 1, max: Number.MAX_SAFE_INTEGER }) : null, query.has('record') ? query.id('record') : null];
  const { rows } = await ctx.db.query<Row>(
    'SELECT * FROM crm_not_sent WHERE ($1::bigint IS NULL OR id < $1) AND ($2::text IS NULL OR record_id = $2) AND ($4::text IS NULL OR user_id = $4) ORDER BY id DESC LIMIT $3::int', [before, record, PAGE + 1, onlyOf(call)]);
  const recordOf = async (id: string | null): Promise<NotSentMail['record']> => {
    const object = id === null ? null : await objectOfId(call, id);
    if (!object || id === null) return null;
    const { nameField } = await views.schemas.describe(object);
    const found = await views.find(object, id, [nameField]);
    return found && { object, id, name: found.display[nameField] ?? '' };
  };
  const items = await Promise.all(rows.slice(0, PAGE).map(async (r): Promise<NotSentMail> => ({
    id: String(r.id), at: new Date(r.at).toISOString(), origin: r.origin, source: r.source, to: r.to_addresses, cc: r.cc_addresses, bcc: r.bcc_addresses, subject: r.subject, text: r.text, html: r.html,
    attachments: r.attachments, record: await recordOf(r.record_id),
  })));
  return { items, more: rows.length > PAGE ? items.at(-1)!.id : null };
}

export async function forgetNotSent(call: SalesCall): Promise<{ readonly ok: true }> {
  await call.ctx.db.query('DELETE FROM crm_not_sent WHERE ($1::text IS NULL OR user_id = $1)', [onlyOf(call)]);
  return { ok: true };
}

/** In a team everybody has the e-mails they wrote themselves; an admin has all, also those an automation wrote. Null: all. */
const onlyOf = ({ user }: SalesCall): string | null => (user.rights.all ? null : user.id);
