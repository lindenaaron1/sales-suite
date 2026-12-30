import type { RecordValues, RunContext } from '@sales-suite/platform';
import type { ActionParameter, FlowValue, InvocableAction } from '@sales-suite/platform/automation';
import type { Core } from '../core/core.js';
import { NotAllowedError } from '../core/not-allowed.js';
import { notifyOnce, type NewNotice } from '../core/notices.js';
import { SYSTEM_USER, type SalesUser } from '../core/users.js';
import { each, SKIPPED, skipped, text, type Inputs, type Outputs } from './calls.js';
import { objectOf, writeMail } from './email.js';

const CATEGORY = 'Records and People';
const MOST_CHARACTERS = { title: 250, body: 750, post: 10_000 } as const;
const HOUR = 3_600_000;

const about: readonly ActionParameter[] = [
  { name: 'WhoId', label: 'Name ID', type: 'string', description: 'The ID of the lead or contact it is with.' },
  { name: 'WhatId', label: 'Related To ID', type: 'string', description: 'The ID of any other record it is about.' },
];
const assignedTo: ActionParameter = { name: 'OwnerId', label: 'Assigned To ID', type: 'string', description: 'A user ID. Blank: the person the automation runs for.' };

/** The actions that work with records of any object. */
export function coreActions(core: () => Core): readonly InvocableAction[] {
  const action = (about: Omit<InvocableAction, 'run' | 'category'>, work: (core: Core, ctx: RunContext, inputs: Inputs) => Promise<typeof SKIPPED | Outputs>): InvocableAction =>
    ({ ...about, category: CATEGORY, run: each(core, (ctx, inputs) => work(core(), ctx, inputs)) });
  return [
    {
      type: 'customNotificationAction', name: 'customNotificationAction', label: 'Send Custom Notification', category: CATEGORY,
      description: 'Puts a notification in the bell. When many records set it off at once, you get the first one, with how many more there are.',
      inputs: [
        { name: 'recipientIds', label: 'Recipient IDs', type: 'string', collection: true, required: true, description: 'A collection of user IDs, such as the owner of the record.' },
        { name: 'title', label: 'Notification Title', type: 'string', required: true, description: `At most ${MOST_CHARACTERS.title} characters.` },
        { name: 'body', label: 'Notification Body', type: 'textarea', required: true, description: `At most ${MOST_CHARACTERS.body} characters. The bell shows the first 500.` },
        { name: 'targetId', label: 'Target ID', type: 'string', description: 'The record that opens with a click on the notification.' },
      ],
      outputs: [],
      run: async (ctx, calls) => {
        const given: NewNotice[] = [];
        const results = await each(core, async (tx, inputs) => {
          given.push(...await noticesOfCall(core(), tx, inputs));
          return {};
        })(ctx, calls);
        await notifyOnce(ctx.db, ctx.now, given);
        return results;
      },
    },
    action({
      type: 'chatterPost', name: 'chatterPost', label: 'Post to Feed',
      description: 'Posts to the feed of a record or a user, in the name of the person the automation runs for.',
      inputs: [
        { name: 'text', label: 'Message', type: 'textarea', required: true, description: `At most ${MOST_CHARACTERS.post.toLocaleString('en-US')} characters.` },
        { name: 'subjectNameOrId', label: 'Target Name or ID', type: 'string', required: true, description: 'The ID of a record or a user, or a username.' },
      ],
      outputs: [{ name: 'feedItemId', label: 'Feed Item ID', type: 'string' }],
    }, postToFeed),
    action({
      type: 'quickAction', name: 'NewTask', label: 'New Task', description: 'Creates a task.',
      inputs: [
        { name: 'Subject', label: 'Subject', type: 'string', required: true }, { name: 'ActivityDate', label: 'Due Date', type: 'date' }, ...about, assignedTo,
        { name: 'Status', label: 'Status', type: 'string', description: 'Blank: the default status.' }, { name: 'Priority', label: 'Priority', type: 'string', description: 'Blank: the default priority.' },
        { name: 'Description', label: 'Comments', type: 'textarea' },
      ],
      outputs: [{ name: 'recordId', label: 'Task ID', type: 'string' }],
    }, (c, ctx, inputs) => newActivity(c, ctx, 'Task', given(inputs, ['Subject', 'ActivityDate', 'WhoId', 'WhatId', 'OwnerId', 'Status', 'Priority', 'Description']))),
    action({
      type: 'quickAction', name: 'NewEvent', label: 'New Event', description: 'Creates an event in the calendar. Nobody is invited.',
      inputs: [
        { name: 'Subject', label: 'Subject', type: 'string', required: true }, { name: 'StartDateTime', label: 'Start', type: 'datetime', required: true },
        { name: 'EndDateTime', label: 'End', type: 'datetime', description: 'Blank: an hour after the start.' }, ...about, assignedTo,
        { name: 'Location', label: 'Location', type: 'string' }, { name: 'Description', label: 'Description', type: 'textarea' },
      ],
      outputs: [{ name: 'recordId', label: 'Event ID', type: 'string' }],
    }, newEvent),
    action({
      type: 'apex', name: 'EmailUser', label: 'Send Email to User', importOutputs: { skipped: true },
      description: 'Writes down a plain e-mail to you, the owner. This program sends no e-mail: you find what it would have sent under Settings, Written E-Mails. Because of an import nothing is written, and Skipped is true.',
      inputs: [
        { name: 'userId', label: 'User ID', type: 'string', required: true, description: 'Such as the owner of the record. The address is the one in your user record.' },
        { name: 'emailSubject', label: 'Subject', type: 'string', required: true }, { name: 'emailBody', label: 'Body', type: 'textarea', required: true },
        { name: 'relatedRecordId', label: 'Related Record ID', type: 'string', description: 'The record it is about. The e-mail is kept there, unless that object has no activities.' },
      ],
      outputs: [skipped],
    }, emailUser),
  ];
}

async function noticesOfCall(core: Core, ctx: RunContext, inputs: Inputs): Promise<readonly NewNotice[]> {
  const title = short(inputs['title'], 'title', 'The title');
  const words = short(inputs['body'], 'body', 'The text');
  const ids = inputs['recipientIds'] ?? null;
  const to = [...new Set((Array.isArray(ids) ? ids : [ids]).map(text).filter((id) => id !== ''))];
  if (to.length === 0) throw new NotAllowedError('There is nobody to notify.');
  const targetId = text(inputs['targetId']);
  const href = targetId ? `/sales/r/${await mustBeThere(core, ctx, targetId, 'Target ID')}/${targetId}/view` : null;
  for (const id of to) await activeUser(core, ctx, id);
  // "Reminder" alone is how the bell knows the reminders of tasks and events, of which there is one per time.
  return to.map((userId) => ({ userId, title: title === 'Reminder' ? 'Reminder:' : title, text: words, href }));
}

async function postToFeed(core: Core, ctx: RunContext, inputs: Inputs): Promise<Outputs> {
  const message = short(inputs['text'], 'post', 'The message');
  const target = text(inputs['subjectNameOrId']);
  const { id: owner, values } = await core.users.owner(ctx.db);
  const on = target.toLowerCase() === String(values['Username']).toLowerCase() ? owner : target;
  await mustBeThere(core, ctx, on, 'Target Name or ID');
  const html = message.split(/\r?\n/).map((line) => `<p>${asHtml(line) || '<br>'}</p>`).join('');
  return { feedItemId: (await core.platform.records.create(ctx, 'FeedItem', { ParentId: on, Type: 'TextPost', Body: html })).id };
}

const asHtml = (words: string): string => words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function given(inputs: Inputs, names: readonly string[]): RecordValues {
  const values: RecordValues = {};
  for (const name of names) {
    const value = inputs[name];
    if (typeof value === 'string' && value.trim() !== '') values[name] = value.trim();
  }
  return values;
}

async function newActivity(core: Core, ctx: RunContext, object: 'Task' | 'Event', values: RecordValues): Promise<Outputs> {
  if (!values['OwnerId'] && ctx.user.id === SYSTEM_USER.id) throw new NotAllowedError('This automation runs on a schedule and not for a person, so Assigned To ID must say whose it is.');
  if (values['OwnerId']) await activeUser(core, ctx, String(values['OwnerId']));
  return { recordId: (await core.platform.records.create(ctx, object, { OwnerId: ctx.user.id, ...values })).id };
}

async function newEvent(core: Core, ctx: RunContext, inputs: Inputs): Promise<Outputs> {
  const values = given(inputs, ['Subject', 'StartDateTime', 'EndDateTime', 'WhoId', 'WhatId', 'OwnerId', 'Location', 'Description']);
  const start = Date.parse(String(values['StartDateTime']));
  if (Number.isNaN(start)) throw new NotAllowedError('Start is not a date and time.');
  const end = values['EndDateTime'] ? Date.parse(String(values['EndDateTime'])) : start + HOUR;
  if (Number.isNaN(end)) throw new NotAllowedError('End is not a date and time.');
  if (end < start) throw new NotAllowedError('The event ends before it starts.');
  return newActivity(core, ctx, 'Event', { ...values, StartDateTime: new Date(start).toISOString(), EndDateTime: new Date(end).toISOString() });
}

async function emailUser(core: Core, ctx: RunContext, inputs: Inputs): Promise<typeof SKIPPED | Outputs> {
  if (ctx.within) return SKIPPED;
  const user = await activeUser(core, ctx, text(inputs['userId']));
  const address = String(user.values['Email'] ?? '');
  await writeMail(core, ctx, { to: address ? [address] : [], subject: text(inputs['emailSubject']), text: text(inputs['emailBody']), relatedTo: text(inputs['relatedRecordId']) || null });
  return { [SKIPPED]: false };
}

function short(value: FlowValue | undefined, kind: keyof typeof MOST_CHARACTERS, what: string): string {
  const words = text(value);
  if (words.length > MOST_CHARACTERS[kind]) throw new NotAllowedError(`${what} is longer than ${MOST_CHARACTERS[kind].toLocaleString('en-US')} characters.`);
  return words;
}

async function activeUser(core: Core, ctx: RunContext, id: string): Promise<SalesUser> {
  const user = /^\w{18}$/.test(id) ? await core.users.byId(ctx.db, id) : null;
  if (user?.values['IsActive'] !== true) throw new NotAllowedError('There is no active user with this ID.');
  return user;
}

/** The object of a record that the person the automation runs for may see. */
async function mustBeThere(core: Core, ctx: RunContext, id: string, input: string): Promise<string> {
  const { records } = core.platform;
  const object = /^\w{18}$/.test(id) ? await objectOf(ctx, records, id) : null;
  if (!object || !(await records.get(ctx, object, id, ['Id']))) throw new NotAllowedError(`There is no record with this ${input}.`);
  return object;
}
