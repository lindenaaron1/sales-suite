import type { RunContext } from '@sales-suite/platform';
import { columnName } from '@sales-suite/platform/db';
import type { Records } from '@sales-suite/platform/records';
import type { Core } from '../core/core.js';
import { NotAllowedError } from '../core/not-allowed.js';
import { writeDown } from '../core/not-sent.js';
import { keepEmail } from '../records/keep-email.js';

const OPTED_OUT = 'Someone with this e-mail address opted out of e-mail (Email Opt Out is ticked on a lead or contact), so no e-mail can be written.';

export interface FlowMail { readonly to: readonly string[]; readonly subject: string; readonly text: string; readonly relatedTo: string | null }

/** Writes down an e-mail that an automation would send, and keeps it on the record it is about. This program sends none. */
export async function writeMail(core: Core, ctx: RunContext, { to, text, relatedTo, ...mail }: FlowMail): Promise<void> {
  const { records } = core.platform;
  const subject = mail.subject.replace(/[\r\n]+/g, ' ').slice(0, 500);
  const object = relatedTo && await objectOf(ctx, records, relatedTo);
  if (relatedTo && !(object && await records.get(ctx, object, relatedTo, ['Id']))) throw new NotAllowedError('There is no record with this Related Record ID.');
  await checkAddresses(core, ctx, to, relatedTo);
  await writeDown(ctx.db, ctx, { origin: 'automation', source: null, recordId: relatedTo, to, subject, text });
  if (object && relatedTo && await canHold(ctx, records, object)) await keepEmail(core.platform.context(ctx.user, 'job', ctx.db), records, { object, id: relatedTo, from: String(ctx.user.values['Email'] ?? ''), to, subject, text });
}

/** Refuses when somebody with one of these addresses, or the lead or contact it is about, opted out of e-mail. */
export async function checkAddresses({ platform }: Pick<Core, 'platform'>, ctx: RunContext, to: readonly string[], about: string | null): Promise<void> {
  const [ofLead, ofContact] = [await hasAddress(platform, ctx, 'Lead'), await hasAddress(platform, ctx, 'Contact')];
  const { rows } = await ctx.db.query(
    `SELECT id FROM o_lead WHERE hasoptedoutofemail AND NOT isdeleted AND (id = $2 OR ${ofLead})
     UNION ALL SELECT id FROM o_contact WHERE hasoptedoutofemail AND NOT isdeleted AND (id = $2 OR ${ofContact}) LIMIT 1`, [to.map((a) => a.toLowerCase()), about]);
  if (rows.length > 0) throw new NotAllowedError(OPTED_OUT);
}

/** Every e-mail field counts, also one made in the App Builder. Read from the designs, because this runs inside an automation's transaction too. */
async function hasAddress(platform: Core['platform'], ctx: RunContext, object: string): Promise<string> {
  const fields = await platform.designs.list<{ type?: string }>(ctx, { kind: 'field', object });
  const columns = fields.filter((f) => /^email$/i.test(f.body.type ?? '')).map((f) => `"${columnName(f.name.slice(f.name.indexOf('.') + 1))}"`);
  return columns.map((column) => `lower(${column}) = ANY ($1::text[])`).join(' OR ') || 'false';
}

export const objectOf = async (ctx: RunContext, records: Records, id: string): Promise<string | null> => (await records.objects(ctx)).find((o) => id.startsWith(o.keyPrefix))?.name ?? null;

/** Whether an e-mail can stand on records of this object: not on one without activities. */
async function canHold(ctx: RunContext, records: Records, object: string): Promise<boolean> {
  return ['Lead', 'Contact'].includes(object) || (await records.describe('EmailMessage', ctx)).fields.some((f) => f.name === 'RelatedToId' && f.referenceTo?.includes(object) === true);
}
