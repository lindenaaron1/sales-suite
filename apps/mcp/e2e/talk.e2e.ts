// The talk of get_started with short, vague answers, in two chats of two different AI programs.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { connectAi, type Ai } from './support/ai.ts';
import { buildJobs, buildProperties, phoneToTheTop, PLAN, planAfter } from './support/landscaping.ts';
import { startProgram, type Program } from './support/program.ts';

let program: Program;
let first: Ai;
let property: string;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  first = await connectAi(program.url, 'claude-ai');
});
afterAll(async () => { await first?.close(); await program?.stop(); });

const strip = async (): Promise<unknown> => (await first.ok('describe_object', { object: property })).data.at_the_top_of_the_page;

test('the first talk: the plan is agreed and kept before anything is built', async () => {
  expect((await first.ok('get_started')).text).toContain('None. This is the first talk');
  await first.ok('save_plan', { plan: PLAN });
  expect((await first.ok('read_plan')).text).toContain(PLAN.split('\n').map((line) => `> ${line}`).join('\n'));
  expect((await first.ok('list_apps')).data.apps).toHaveLength(1);
});

test('the first part is built, read back and has a link', async () => {
  property = await buildProperties(first);
  const about = (await first.ok('describe_object', { object: property })).data;
  expect(about.fields.map((f: { label: string }) => f.label)).toEqual(expect.arrayContaining(['Customer', 'Address', 'Gate Code', 'Phone']));
  expect(about.record_pages[0].state).toBe('in use');
  const link = (await first.ok('open_link', { to: 'app', name: 'Landscaping' })).text;
  expect(link).toBe(`${program.url}/apps/Landscaping`);
  await first.ok('save_plan', { plan: planAfter('properties and the app', 'jobs, the reminder, the numbers') });
});

test('"Put the phone number at the top", and then "Undo that"', async () => {
  const before = JSON.stringify(await strip());
  await phoneToTheTop(first, property);
  const about = (await first.ok('describe_object', { object: property })).data;
  expect(about.at_the_top_of_the_page).toEqual({ compactLayout: `${property}.Highlights`, fields: ['Name', 'Phone__c', 'Address__c'] });
  const layout = (await first.ok('get_design', { kind: 'layout', name: about.layout })).data;
  expect(layout.body.layoutSections[0].layoutColumns[0].layoutItems[0].field).toBe('Phone__c');

  // "Undo that": the history shows what belonged to the last wish.
  const { changes } = (await first.ok('list_history', { object: property, limit: 3 })).data;
  expect(changes.map((c: { kind: string }) => c.kind)).toEqual(['layout', 'object', 'compactLayout']);
  await first.ok('restore_version', { kind: 'layout', name: about.layout });
  await first.ok('restore_version', { kind: 'object', name: property });
  await first.ok('move_to_recycle_bin', { kind: 'compactLayout', name: `${property}.Highlights` });
  expect(JSON.stringify(await strip())).toBe(before);
  // "No, I liked it. Put it back."
  await first.ok('restore_version', { kind: 'compactLayout', name: `${property}.Highlights` });
  await first.ok('restore_version', { kind: 'object', name: property });
  await first.ok('restore_version', { kind: 'layout', name: about.layout });
  expect((await first.ok('describe_object', { object: property })).data.at_the_top_of_the_page.fields).toContain('Phone__c');
});

test('a second chat, with another AI, reads the plan and goes on', async () => {
  const second = await connectAi(program.url, 'codex-mcp-client');
  const started = await second.ok('get_started');
  expect(started.text).toContain('Still to do: jobs, the reminder, the numbers.');
  expect(started.text).toContain('Landscaping (Landscaping): Properties, Contacts, Tasks.');
  const job = await buildJobs(second, property);
  await second.ok('save_plan', { plan: planAfter('properties, jobs, the app, the reminder, the numbers', 'nothing') });

  expect((await second.ok('list_apps')).data.apps.find((a: { name: string }) => a.name === 'Landscaping').tabs).toEqual(['Properties', 'Jobs', 'Contacts', 'Tasks', 'Reports']);
  const about = (await second.ok('describe_object', { object: job })).data;
  expect(about.automations).toEqual([{ name: 'Estimate_Reminder', label: 'Estimate reminder', state: 'in use' }]);
  expect(about.reports.map((r: { label: string }) => r.label)).toEqual(['Money per step']);
  const [path] = (await second.ok('get_design', { kind: 'flow', name: 'Estimate_Reminder' })).data.body.start.scheduledPaths;
  const tried = await second.ok('test_automation', { name: 'Estimate_Reminder', path: path.name, record: { Name: 'Front yard', Step__c: 'Estimate' } });
  expect(JSON.stringify(tried.data)).toContain('Ask about the estimate');
  expect((await program.call('GET', '/ai')).body.lastUsed.client).toBe('ChatGPT (Codex)');
  await second.close();
});

test('"Call these Projects": the words change, the records and the reminder stay', async () => {
  const job = (await first.ok('get_design', { kind: 'object', name: 'Job__c' })).data;
  await first.ok('save_design', { kind: 'object', name: 'Job__c', label: 'Project', version: job.version, body: { ...job.body, label: 'Project', pluralLabel: 'Projects' } });
  const tab = (await first.ok('get_design', { kind: 'tab', name: 'Job__c' })).data;
  await first.ok('save_design', { kind: 'tab', name: 'Job__c', label: 'Projects', version: tab.version, body: { ...tab.body, ...('label' in tab.body && { label: 'Projects' }) } });
  expect((await first.ok('list_apps')).data.apps.find((a: { name: string }) => a.name === 'Landscaping').tabs).toContain('Projects');
  expect((await first.ok('describe_object', { object: 'Job__c' })).data).toMatchObject({ label: 'Project', several: 'Projects', automations: [{ state: 'in use' }] });
});
