import type { ActionResult } from '@sales-suite/platform/api';
import { BadInput, notFound } from '@sales-suite/app-builder';
import { fillIn, namesToFill, programText } from '@sales-suite/platform/page-engine';
import { cleanHtml, textOfHtml } from '../core/clean-html.js';
import { NotAllowedError } from '../core/not-allowed.js';
import { writeDown } from '../core/not-sent.js';
import type { SalesUser } from '../core/users.js';
import { openFile } from '../files/files.js';
import { checkAddresses } from '../flows/email.js';
import type { SalesCall } from '../http/route.js';
import { objectOfId } from './defaults.js';
import { ADDRESS, keepEmail } from './keep-email.js';

const SIGNATURE = 'email_signature_text';

function addresses({ body }: SalesCall, name: string): readonly string[] {
  const list = body.texts(name, { max: 50, length: 254, fallback: [] }).map((a) => a.trim()).filter((a) => a !== '');
  const wrong = list.find((a) => !ADDRESS.test(a));
  if (wrong !== undefined) throw new BadInput(`"${wrong}" is not a complete e-mail address.`);
  return list;
}

/** The text under every e-mail, with the person's own details in it. */
function signature(template: string, { values }: SalesUser): string {
  if (!template.trim()) return '';
  const own = (field: string): string => String(values[field] ?? '').trim();
  const known: Readonly<Record<string, string>> = { name: [own('FirstName'), own('LastName')].filter(Boolean).join(' '), title: own('Title'), email: own('Email'), phone: own('Phone') };
  const missing = namesToFill(template).find((name) => !known[name]);
  if (missing === undefined) return fillIn(template, known);
  const what = programText(SIGNATURE)?.fills?.[missing];
  throw new BadInput(what ? `The signature under e-mails needs ${what}, which your user record does not have. Nothing was written.` : `The signature under e-mails names {{${missing}}}, which the program does not know. It can be changed in the App Builder under Texts. Nothing was written.`);
}

const asHtml = (words: string): string => words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\n', '<br>');

/** The Email window. This program sends no e-mail: it is written down, and kept on the record with a completed task. */
export async function writeEmail(call: SalesCall): Promise<ActionResult> {
  const { core, ctx, body, user } = call;
  const id = body.id('relatedTo');
  const object = await objectOfId(call, id);
  if (!object) throw notFound('This record');
  if (object !== 'Lead' && object !== 'Contact' && !(await call.views.schemas.field('EmailMessage', 'RelatedToId'))?.referenceTo?.includes(object)) {
    throw new BadInput('E-mails can\'t be kept on this record, so none can be written from it.');
  }
  const [to, cc, bcc] = [addresses(call, 'to'), addresses(call, 'cc'), addresses(call, 'bcc')];
  if (to.length === 0) throw new BadInput('Add at least one recipient.');
  const subject = body.text('subject', { max: 500 }).replace(/[\r\n]+/g, ' ').trim();
  if (subject === '') throw new BadInput('Write a subject first.');
  const written = cleanHtml(body.text('html', { max: 500_000, fallback: '' }));
  const fileIds = body.list('attachments', (a) => String((a as { fileId?: unknown } | null)?.fileId ?? ''), { max: 20, fallback: [] });
  const key = body.text('key', { max: 100, fallback: '' });

  const record = await core.platform.records.get(ctx, object, id);
  if (!record) throw notFound('This record');
  if (record.values['HasOptedOutOfEmail'] === true) throw new NotAllowedError('This person opted out of e-mail (Email Opt Out is ticked), so no e-mail can be written.');
  await checkAddresses(core, ctx, [...to, ...cc, ...bcc], id);
  const attachments: string[] = [];
  for (const fileId of fileIds) attachments.push((await openFile(call, fileId)).name);
  const under = signature(core.labels[SIGNATURE] ?? '', user);
  const html = under ? `${written}<br><br>${asHtml(under)}` : written;
  const text = under ? `${textOfHtml(written)}\n\n${under}` : textOfHtml(written);

  const { records } = core.platform;
  return records.transaction(core.platform.context(user, 'job', ctx.db), async (tx) => {
    const done = (more: ActionResult['changed']): ActionResult => ({ toast: { variant: 'success', title: 'E-mail written down. This program sends no e-mail.' }, changed: [{ object, id }, ...more ?? []] });
    // The same window, sent twice, is one e-mail.
    if (!await writeDown(tx.db, tx, { origin: 'window', source: null, recordId: id, to, cc, bcc, subject, text, html, attachments, ...(key && { key: `window-${key}` }) })) return done([]);
    const kept = await keepEmail(tx, records, { object, id, from: String(user.values['Email'] ?? ''), to, cc, bcc, subject, text, html });
    return done([{ object: 'EmailMessage', id: kept }]);
  });
}
