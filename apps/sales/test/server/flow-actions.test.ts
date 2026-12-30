import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RecordValues, RunContext } from '@sales-suite/platform';
import type { ActionResult, FlowValue } from '@sales-suite/platform/automation';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
let me: RunContext;
let [first, , third]: string[] = [];
beforeAll(async () => {
  world = await serverWorld({ leads: 3 });
  [first, , third] = [await world.lead(), await world.lead(1), await world.lead(2)];
  me = world.core.platform.context(await world.core.users.owner(world.core.db), 'automation');
}, 180_000);
afterAll(() => world.close());

async function act(name: string, inputs: Readonly<Record<string, FlowValue>>, ctx = me): Promise<ActionResult> {
  const action = world.core.automation.actions.find((a) => a.name === name)!;
  return (await action.run(ctx, [inputs]))[0]!;
}
const change = (id: string, values: RecordValues): Promise<unknown> => world.core.platform.records.update(world.core.systemContext(), 'Lead', id, values);
const written = async (): Promise<{ to: string[]; subject: string; text: string }[]> => (await world.call('GET', '/not-sent')).body.items;

it('offers its actions to the Builder', async () => {
  const { body } = await world.call<{ name: string; objects?: string[] }[]>('GET', '/builder/flows/actions');
  expect(body.map((a) => a.name)).toEqual(['customNotificationAction', 'chatterPost', 'NewTask', 'NewEvent', 'EmailUser', 'emailSimple']);
  expect(body.flatMap((a) => a.objects ?? [])).toEqual([]);
});

describe('Send Email', () => {
  const mail = { emailAddresses: 'tester@example.com', emailSubject: 'A made-up subject\r\nBcc: x@example.com', emailBody: 'Hello' };

  it('is written down with all it would have sent, and kept on the lead', async () => {
    expect(await act('emailSimple', { ...mail, relatedRecordId: first! })).toEqual({ outputs: { skipped: false } });
    expect(await written()).toMatchObject([{ to: ['tester@example.com'], subject: 'A made-up subject Bcc: x@example.com', text: 'Hello' }]);
    expect(JSON.stringify((await world.call('GET', `/activities/${first}`)).body)).toContain('A made-up subject');
  });

  it('is kept on whatever record it is about', async () => {
    const contact = await world.core.platform.records.create(world.core.systemContext(), 'Contact', { LastName: 'Mailbox', Email: 'mailbox@example.com' });
    expect(await act('emailSimple', { ...mail, emailSubject: 'About a contact', relatedRecordId: contact.id })).toEqual({ outputs: { skipped: false } });
    expect(JSON.stringify((await world.call('GET', `/activities/${contact.id}`)).body)).toContain('About a contact');
    expect((await act('emailSimple', { ...mail, relatedRecordId: '00Q000000000000AAA' })).error).toContain('no record');
  });

  it('is refused with an address that is none, and with too many', async () => {
    const before = (await written()).length;
    expect((await act('emailSimple', { ...mail, emailAddresses: 'not an address' })).error).toContain('not a complete');
    expect((await act('emailSimple', { ...mail, emailAddresses: ' , ' })).error).toContain('no address');
    expect((await act('emailSimple', { ...mail, emailAddresses: Array.from({ length: 6 }, (_, i) => `a${i}@example.com`).join(',') })).error).toContain('at most 5');
    expect(await written()).toHaveLength(before);
  });

  it('is never written to somebody who opted out, by the record or by the address', async () => {
    await change(third!, { HasOptedOutOfEmail: true });
    expect((await act('emailSimple', { ...mail, relatedRecordId: third! })).error).toContain('opted out');
    await change(third!, { Email: 'Tester@Example.com' });
    expect((await act('emailSimple', mail)).error).toContain('opted out');
    await change(third!, { Email: 'lead3@example.com' });
  });

  it('counts an e-mail field that was made in the Builder', async () => {
    const made = await world.call('POST', '/builder/fields/Lead', { name: 'Second_Email__c', label: 'Second Email', body: { label: 'Second Email', type: 'Email' }, addToLayouts: [] });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(await act('emailSimple', mail)).toEqual({ outputs: { skipped: false } });
    await change(third!, { Second_Email__c: 'Tester@Example.com' });
    expect((await act('emailSimple', mail)).error).toContain('opted out');
    await change(third!, { Second_Email__c: null });
  });
});

it('says when it did nothing because of an import or its undo', async () => {
  const skipped = { outputs: { skipped: true } };
  const inputs = {
    emailSimple: { emailAddresses: 'tester@example.com', emailSubject: 'A subject', emailBody: 'Hello' }, EmailUser: { userId: me.user.id, emailSubject: 'A subject', emailBody: 'Hello' },
  };
  const before = (await written()).length;
  for (const within of ['import', 'undo'] as const) {
    for (const [name, given] of Object.entries(inputs)) expect(await act(name, given, { ...me, within }), `${name} in an ${within}`).toEqual(skipped);
  }
  expect(await written()).toHaveLength(before);
});

