import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues, RunContext } from '@sales-suite/platform';
import type { ActionResult, FlowValue } from '@sales-suite/platform/automation';
import { serverWorld, type ServerWorld } from './world.js';

/** The actions for records of any object, tried on an object somebody made in the Builder. */
let world: ServerWorld;
let me: RunContext;
let garden: string;
let lead: string;

beforeAll(async () => {
  world = await serverWorld({ leads: 2 });
  lead = await world.lead();
  me = world.core.platform.context(await world.core.users.owner(world.core.db), 'automation');
  const made = await world.call('POST', '/builder/objects', { name: 'Garden__c', label: 'Garden', pluralLabel: 'Gardens', nameField: { type: 'Text', label: 'Garden Name' }, allowActivities: true });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  garden = (await world.core.platform.records.create(me, 'Garden__c', { Name: 'Made-up garden', OwnerId: me.user.id })).id;
}, 180_000);
afterAll(() => world.close());

async function act(name: string, inputs: Readonly<Record<string, FlowValue>>, ctx = me): Promise<ActionResult> {
  const action = world.core.automation.actions.find((a) => a.name === name)!;
  return (await action.run(ctx, [inputs]))[0]!;
}
/** The id that an action gives back for what it made. */
async function made(output: string, ...call: Parameters<typeof act>): Promise<string> {
  const result = await act(...call);
  if (result.error !== undefined) throw new Error(result.error);
  return String(result.outputs![output]);
}
const read = async (object: string, id: string): Promise<RecordValues> => (await world.core.platform.records.get(world.core.systemContext(), object, id))!.values;
const bell = async () => (await world.call<{ title: string; text: string; href: string | null }[]>('GET', '/notices')).body;
const schedule = (): RunContext => world.core.systemContext('automation');

describe('Send Custom Notification', () => {
  it('goes to the bell once, with a way to the record', async () => {
    const given = { recipientIds: [me.user.id, me.user.id], title: 'Water it', body: 'The made-up garden is dry.', targetId: garden };
    expect(await act('customNotificationAction', given)).toEqual({ outputs: {} });
    expect((await bell()).filter((n) => n.title === 'Water it')).toMatchObject([{ text: 'The made-up garden is dry.', href: `/sales/r/Garden__c/${garden}/view` }]);
    expect(await act('customNotificationAction', { ...given, title: 'Reminder' })).toEqual({ outputs: {} });
    expect(await act('customNotificationAction', { ...given, title: 'Reminder' })).toEqual({ outputs: {} });
  });

  it('gives one notice when many records set it off at once', async () => {
    const action = world.core.automation.actions.find((a) => a.name === 'customNotificationAction')!;
    const calls = Array.from({ length: 13 }, (_, i) => ({ recipientIds: [me.user.id], title: 'Dry again', body: i === 0 ? 'y'.repeat(600) : `Garden ${i}`, targetId: garden }));
    const results = await action.run(me, [...calls, { ...calls[1]!, recipientIds: [lead] }]);
    expect(results.map((r) => r.error ?? 'sent')).toEqual([...Array.from({ length: 13 }, () => 'sent'), 'There is no active user with this ID.']);
    const texts = (await bell()).filter((n) => n.title === 'Dry again').map((n) => n.text);
    expect(texts).toEqual([expect.stringMatching(/^y+ \.\.\. and 12 more$/)]);
    expect(texts[0]).toHaveLength(500);
  });

  it('refuses somebody who is not a user, and a record that is not there', async () => {
    const given = { title: 'Hello', body: 'Hello', recipientIds: [me.user.id] };
    expect((await act('customNotificationAction', { ...given, recipientIds: [me.user.id, lead] })).error).toContain('no active user');
    expect((await act('customNotificationAction', { ...given, targetId: 'nowhere' })).error).toContain('no record with this Target ID');
    expect((await act('customNotificationAction', { ...given, title: 'x'.repeat(251) })).error).toContain('250');
    expect((await bell()).filter((n) => n.title === 'Hello')).toEqual([]);
  });
});

it('Post to Feed writes plain text in the feed of a record or a person', async () => {
  const post = await read('FeedItem', await made('feedItemId', 'chatterPost', { text: 'First <b>line</b>\n<a href="tel:5555550143">Call</a>', subjectNameOrId: garden }));
  expect(post).toMatchObject({ ParentId: garden, CreatedById: me.user.id });
  expect(post['Body']).toBe('<p>First &lt;b&gt;line&lt;/b&gt;</p><p>&lt;a href="tel:5555550143"&gt;Call&lt;/a&gt;</p>');
  expect((await world.call('GET', `/feed/${garden}`)).body.posts).toHaveLength(1);
  expect(await act('chatterPost', { text: 'To a person', subjectNameOrId: 'owner' })).toHaveProperty('outputs.feedItemId');
  expect((await act('chatterPost', { text: 'To nobody', subjectNameOrId: 'nobody@example.com' })).error).toContain('no record');
  expect((await act('chatterPost', { text: 'x'.repeat(10_001), subjectNameOrId: garden })).error).toContain('10,000');
});

describe('New Task and New Event', () => {
  it('make what the buttons make, on a record of any object', async () => {
    const task = await made('recordId', 'NewTask', { Subject: 'Prune the roses', ActivityDate: '2026-12-24', WhatId: garden, OwnerId: me.user.id });
    expect(await read('Task', task)).toMatchObject({ Subject: 'Prune the roses', Status: 'Not Started', Priority: 'Normal', ActivityDate: '2026-12-24', WhatId: garden, OwnerId: me.user.id });
    const event = await made('recordId', 'NewEvent', { Subject: 'Look at the garden', StartDateTime: '2026-12-24T16:00:00.000Z', WhatId: garden, Location: 'Outside' });
    expect(await read('Event', event)).toMatchObject({ StartDateTime: '2026-12-24T16:00:00.000Z', EndDateTime: '2026-12-24T17:00:00.000Z', OwnerId: me.user.id, Location: 'Outside' });
  });

  it('refuse what the buttons refuse, and take nothing they do not ask for', async () => {
    expect((await act('NewEvent', { Subject: 'Backwards', StartDateTime: '2026-12-24T16:00:00.000Z', EndDateTime: '2026-12-24T15:00:00.000Z' })).error).toContain('ends before');
    expect((await act('NewTask', { Subject: 'For nobody', OwnerId: garden })).error).toContain('no active user');
    expect((await act('NewTask', { Subject: 'On a schedule' }, schedule())).error).toContain('runs on a schedule');
    const task = await made('recordId', 'NewTask', { Subject: 'With more than it asks for', WhoId: lead, CallDisposition: 'Made up', IsClosed: true });
    expect(await read('Task', task)).toMatchObject({ IsClosed: false });
    expect((await read('Task', task))['CallDisposition'] ?? null).toBeNull();
  });
});

describe('Send Email to User', () => {
  const mail = { emailSubject: 'The garden\r\nBcc: x@example.com', emailBody: 'It is dry.' };
  const written = async () => (await world.call('GET', '/not-sent')).body.items;
  beforeAll(async () => {
    await world.core.platform.records.update(world.core.systemContext(), 'User', me.user.id, { Email: 'owner@example.com' });
    me = world.core.platform.context(await world.core.users.owner(world.core.db), 'automation');
  });

  it('only writes down what it would have sent, and keeps it on the record', async () => {
    expect(await act('EmailUser', { ...mail, userId: me.user.id, relatedRecordId: garden })).toEqual({ outputs: { skipped: false } });
    expect(await written()).toMatchObject([{ origin: 'automation', to: ['owner@example.com'], subject: 'The garden Bcc: x@example.com', text: 'It is dry.', record: { object: 'Garden__c', id: garden, name: 'Made-up garden' } }]);
    expect((await world.call('GET', `/not-sent?record=${garden}`)).body.items).toHaveLength(1);
    expect((await world.call('GET', `/not-sent?record=${lead}`)).body.items).toEqual([]);
    const { records: [kept] } = await world.core.platform.records.query(world.core.systemContext(), { object: 'EmailMessage', fields: ['Subject', 'RelatedToId'] });
    expect(kept?.values).toMatchObject({ Subject: 'The garden Bcc: x@example.com', RelatedToId: garden });
  });

  it('never takes an address, and goes to nobody who is not a user', async () => {
    for (const userId of ['someone@example.com', lead, garden]) expect((await act('EmailUser', { ...mail, userId })).error, userId).toContain('no active user');
    expect(await act('EmailUser', { ...mail, userId: me.user.id, emailAddresses: 'someone@example.com' })).toEqual({ outputs: { skipped: false } });
    expect((await written())[0].to).toEqual(['owner@example.com']);
    expect(await written()).toHaveLength(2);
  });

  it('writes nothing because of an import, or about somebody who opted out of e-mail', async () => {
    expect(await act('EmailUser', { ...mail, userId: me.user.id }, { ...me, within: 'import' })).toEqual({ outputs: { skipped: true } });
    await world.core.platform.records.update(world.core.systemContext(), 'Lead', lead, { HasOptedOutOfEmail: true });
    expect((await act('EmailUser', { ...mail, userId: me.user.id, relatedRecordId: lead })).error).toContain('opted out');
    expect(await written()).toHaveLength(2);
    expect((await world.call('DELETE', '/not-sent')).body).toEqual({ ok: true });
    expect(await written()).toEqual([]);
  });
});
