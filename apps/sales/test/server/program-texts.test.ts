import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Design } from '@sales-suite/platform';
import { linesIn, PROGRAM_TEXTS } from '@sales-suite/platform/page-engine';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => { world = await serverWorld({ leads: 0 }); }, 180_000);
afterAll(() => world.close());

async function change(name: string, value: string): Promise<number> {
  const { body: design } = await world.call('GET', `/builder/designs/text/${name}`) as { body: Design };
  const { status } = await world.call('PUT', `/builder/designs/text/${name}`, { kind: 'text', name, label: design.label, body: { ...design.body, value }, baseVersion: design.version, summary: '' });
  return status;
}

it('every text of the program is a design with the usual words', async () => {
  const { body } = await world.call('GET', '/builder/designs?kind=text') as { body: readonly Design[] };
  for (const text of PROGRAM_TEXTS) expect(body.find((d) => d.name === text.name)?.body['value'], text.name).toBe(text.value);
});

it('a changed button name shows on records, above lists and in the session', async () => {
  expect(await change('Button_Edit', 'Change')).toBe(200);
  expect(await change('Button_Send_Email', 'Write to them')).toBe(200);
  expect((await world.call('GET', '/actions/Edit')).body.label).toBe('Change');
  expect((await world.call('GET', '/actions/SendEmail')).body.label).toBe('Email');
  expect((await world.call('GET', '/session')).body.labels['Button_Edit']).toBe('Change');
});

it('a text can\'t be saved empty or with a place nothing fills in, and can\'t be deleted', async () => {
  expect(await change('Button_Edit', '  ')).toBe(400);
  expect(await change('Convert_Intro', 'Convert {{somebody}}.')).toBe(400);
  expect(await change('email_signature_text', '{{name}}')).toBe(200);
  expect(await change('email_signature_text', '')).toBe(200);
  expect((await world.call('DELETE', '/builder/designs/text/Button_Edit')).status).toBeGreaterThanOrEqual(400);
});

it('an action renamed in the Builder has its new name wherever it is started from', async () => {
  const design = (await world.call('GET', '/builder/designs/quickAction/Task.NewTask')).body as Design;
  await world.call('PUT', '/builder/designs/quickAction/Task.NewTask', { kind: 'quickAction', name: design.name, label: 'To-do', body: { ...design.body, label: 'To-do' }, baseVersion: design.version, summary: '' });
  expect((await world.call('GET', '/session')).body.actionNames).toEqual({ NewEvent: 'New Event', NewTask: 'To-do', NewContact: 'New Contact', LogACall: 'Log a Call', NewOpportunity: 'New Opportunity' });
  expect((await world.call('GET', '/actions/NewTask')).body.label).toBe('To-do');
});

it('the subjects offered for a task are the lines of the text, also when none are left', async () => {
  const offered = async () => linesIn((await world.call('GET', '/session')).body.labels, 'Subjects_Task');
  expect(await offered()).toEqual(['Call', 'Email', 'Send Quote', 'Other']);
  expect(await change('Subjects_Task', 'Call\n\n Visit ')).toBe(200);
  expect(await offered()).toEqual(['Call', 'Visit']);
  expect(await change('Subjects_Task', '')).toBe(200);
  expect(await offered()).toEqual([]);
});
