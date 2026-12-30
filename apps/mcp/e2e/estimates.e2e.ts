import { afterAll, beforeAll, expect, test } from 'vitest';
import { connectAi, type Ai } from './support/ai.ts';
import { buildEstimates, TASK } from './support/estimates.ts';
import { startProgram, type Program } from './support/program.ts';

let program: Program;
let ai: Ai;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url, 'claude-code');
});
afterAll(async () => { await ai?.close(); await program?.stop(); });

test('the connection says who it is, lists its tools and brings its prompt', async () => {
  expect(ai.client.getServerVersion()).toMatchObject({ name: 'sales-suite', title: 'Sales Suite' });
  expect(ai.client.getInstructions()).toContain('Use sales-suite and help me build my own CRM.');
  const { tools } = await ai.client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    'activate_design', 'check_design', 'create_app', 'create_field', 'create_object', 'create_records', 'describe_object', 'get_design', 'get_examples', 'get_record', 'get_started', 'list_apps', 'list_designs', 'list_history',
    'move_to_recycle_bin', 'open_link', 'read_plan', 'restore_version', 'run_report', 'save_design', 'save_plan', 'search_records', 'test_automation', 'update_record', 'where_used',
  ]);
  expect((await ai.client.listPrompts()).prompts.map((p) => p.name)).toEqual(['build_my_crm']);
  const { messages } = await ai.client.getPrompt({ name: 'build_my_crm' });
  expect(JSON.stringify(messages)).toContain('get_started');
});

test('get_started begins the talk, and list_apps answers Sales', async () => {
  const started = await ai.ok('get_started');
  expect(started.text).toContain('begin with your first question');
  expect(started.text).toContain('Build only');
  expect((await ai.ok('list_apps')).data.apps.map((a: { label: string }) => a.label)).toEqual(['Sales']);
});

test('the app Estimates is built with the tools alone, and runs', async () => {
  const { object, app, link, steps } = await buildEstimates(ai);
  expect(steps.saved.text).toContain('switch it on with activate_design');
  expect(steps.tried.text).toContain('Everything was undone');
  expect(JSON.stringify(steps.tried.data)).toContain(TASK);
  expect(steps.on.data.state).toBe('in use');
  expect(link).toBe(`${program.url}/apps/Estimates`);

  // Read back the way the AI is told to.
  const seen = (await ai.ok('describe_object', { object })).data;
  expect(seen.fields.filter((f: { name: string }) => f.name.endsWith('__c')).map((f: { label: string; type: string }) => [f.label, f.type]).sort()).toEqual([
    ['Customer', 'Lookup'], ['Phone', 'Phone'], ['Price', 'Currency'], ['Status', 'Picklist'], ['Visit Date', 'Date'], ['With Tax', 'Formula'],
  ]);
  expect(seen.at_the_top_of_the_page.fields).toEqual(['Name', 'Status__c', 'Price__c', 'Phone__c']);
  expect(seen.list_views.find((l: { name: string }) => l.name === `${object}.All`).columns).toEqual(['Name', 'Customer__r.Name', 'Status__c', 'Price__c']);
  expect(seen.automations).toEqual([{ name: 'Call_After_Sending', label: 'Call after sending', state: 'in use' }]);
  expect(seen.reports.map((r: { name: string }) => r.name)).toEqual(['Estimates_by_Status']);
  const apps = (await ai.ok('list_apps')).data.apps;
  expect(apps.find((a: { name: string }) => a.name === app).tabs).toEqual(['Estimates', 'Contacts', 'Tasks', 'Reports', 'Dashboards']);

  // The way a person makes one: without the mark of an AI.
  const made = await program.call('POST', `/records/${object}`, { values: { Name: 'Garden wall', Status__c: 'Draft', Price__c: 1000 } });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  expect(made.body.values['With_Tax__c']).toBe(1080);
  await program.call('PATCH', `/records/${object}/${made.body.id}`, { values: { Status__c: 'Sent' } });
  const tasks = await program.call('POST', '/query', { object: 'Task', fields: ['Subject', 'WhatId'] });
  expect(tasks.body.records.map((r: { values: unknown }) => r.values)).toEqual([{ Subject: TASK, WhatId: made.body.id }]);
  const report = await program.call('GET', '/reports/Estimates_by_Status');
  expect(report.body.rowCount).toBe(1);
  const dashboard = await program.call('GET', '/dashboards/Estimates_Overview');
  expect(dashboard.status).toBe(200);
  expect(JSON.stringify(dashboard.body)).toContain('$1,000');
});

test('the settings page sees who called, and the history marks what an AI did', async () => {
  const { body } = await program.call('GET', '/ai');
  expect(body.lastUsed.client).toBe('Claude Code');
  const history = await program.call('GET', '/builder/history?kind=app&name=Estimates');
  expect(history.body.entries.map((e: { throughAi?: boolean }) => e.throughAi)).toEqual([true]);
  expect(ai.beside()).toBe('');
});
