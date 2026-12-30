import { afterAll, beforeAll, expect, test } from 'vitest';
import { connectAi, type Ai } from './support/ai.ts';
import { startProgram, type Program } from './support/program.ts';

let program: Program;
let ai: Ai;
beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url, 'claude-code');
  await ai.ok('create_object', { label: 'Job', plural_label: 'Jobs', icon: 'wrench' });
  await ai.ok('create_field', { object: 'Job__c', label: 'Phone', type: 'Phone' });
});
afterAll(async () => { await ai?.close(); await program?.stop(); });

test('a change of a page is undone, and both steps are in the history', async () => {
  const [page] = (await ai.ok('list_designs', { kind: 'page', object: 'Job__c' })).data.designs;
  const design = (await ai.ok('get_design', { kind: 'page', name: page.name })).data;
  const regions = design.body.flexiPageRegions as readonly { name: string; itemInstances: readonly unknown[] }[];
  const body = { ...design.body, flexiPageRegions: regions.map((r) => (r.name === 'main' ? { ...r, itemInstances: [] } : r)) };
  await ai.ok('save_design', { kind: 'page', name: page.name, version: design.version, body, summary: 'Took the details off the page' });
  expect((await ai.ok('get_design', { kind: 'page', name: page.name })).data.body).toEqual(body);

  const undone = await ai.ok('restore_version', { kind: 'page', name: page.name });
  expect(undone.text).toContain(`is again as it was in version ${design.version}.`);
  const back = (await ai.ok('get_design', { kind: 'page', name: page.name })).data;
  expect(back.body).toEqual(design.body);
  expect(back.state).toBe('in use');

  const { changes, versions } = (await ai.ok('list_history', { kind: 'page', name: page.name })).data;
  expect(versions.map((v: { version: number }) => v.version)).toEqual([design.version + 2, design.version + 1, design.version]);
  expect(changes[1].what).toBe('Took the details off the page');
  expect(changes.slice(0, 2).every((c: { by: string }) => c.by.includes('through AI'))).toBe(true);
  // The settings page of the program lists the same.
  const seen = (await program.call('GET', `/builder/history?kind=page&name=${page.name}`)).body.entries.slice(0, 2);
  expect(seen.map((e: { throughAi: boolean }) => e.throughAi)).toEqual([true, true]);
});

test('an automation that runs goes on running after an undo', async () => {
  const [example] = (await ai.ok('get_examples', { kind: 'flow' })).data.examples;
  await ai.ok('save_design', { kind: 'flow', name: 'Reminder', label: 'Reminder', body: example.body });
  await ai.ok('activate_design', { kind: 'flow', name: 'Reminder' });
  await ai.ok('save_design', { kind: 'flow', name: 'Reminder', version: 1, body: { ...example.body, description: 'Changed.' } });
  await ai.ok('activate_design', { kind: 'flow', name: 'Reminder' });
  expect((await ai.ok('restore_version', { kind: 'flow', name: 'Reminder' })).data).toMatchObject({ version: 3, state: 'in use' });
  expect((await ai.ok('get_design', { kind: 'flow', name: 'Reminder' })).data.body).toEqual(example.body);
});

test('what has one version only can\'t be undone, and a wrong version says which there are', async () => {
  await ai.ok('save_design', { kind: 'compactLayout', name: 'Job__c.Top', label: 'Top', body: { label: 'Top', fields: ['Name'] } });
  expect((await ai.call('restore_version', { kind: 'compactLayout', name: 'Job__c.Top' })).text).toContain('has one version only');
  expect((await ai.call('restore_version', { kind: 'compactLayout', name: 'Job__c.Top', version: 7 })).text).toContain('has no version 7. It has: 1.');
  expect((await ai.call('restore_version', { kind: 'compactLayout', name: 'Job__c.Nothing' })).text).toContain('There is no compactLayout "Job__c.Nothing"');
});

test('a field that one place can\'t let go of stays in every place: nothing is changed by halves', async () => {
  await ai.ok('save_design', { kind: 'listView', name: 'Job__c.Calls', label: 'Calls', body: { label: 'Calls', filterScope: 'Everything', columns: ['Name', 'Phone__c'] } });
  await ai.ok('create_field', { object: 'Job__c', label: 'Number To Call', type: 'Formula', formula: 'Phone__c', formula_result: 'Text' });
  const history = JSON.stringify((await program.call('GET', '/builder/history')).body);
  const said = await ai.call('move_to_recycle_bin', { kind: 'field', name: 'Job__c.Phone__c', take_out_first: true });
  expect(said.error).toBe(true);
  expect(said.text).toMatch(/^Nothing was changed\. "Phone" is still used in a place that has to be changed by hand first/);
  expect(said.text).toContain('Number To Call');
  expect((await ai.ok('get_design', { kind: 'listView', name: 'Job__c.Calls' })).data.body.columns).toEqual(['Name', 'Phone__c']);
  expect(JSON.stringify((await program.call('GET', '/builder/history')).body)).toBe(history);
  await ai.ok('move_to_recycle_bin', { kind: 'field', name: 'Job__c.Number_To_Call__c' });
});

test('a field that a page uses names the places, goes when they let go, and comes back', async () => {
  const said = await ai.call('move_to_recycle_bin', { kind: 'field', name: 'Job__c.Phone__c' });
  expect(said.error).toBe(true);
  expect(said.text).toContain('Calls');
  expect(said.text).toContain('take_out_first');
  await ai.ok('move_to_recycle_bin', { kind: 'field', name: 'Job__c.Phone__c', take_out_first: true });
  expect((await ai.ok('get_design', { kind: 'listView', name: 'Job__c.Calls' })).data.body.columns).toEqual(['Name']);
  expect((await ai.ok('restore_version', { kind: 'field', name: 'Job__c.Phone__c' })).text).toBe('"Phone" is back from the recycle bin.');
  expect(JSON.stringify((await ai.ok('describe_object', { object: 'Job__c' })).data)).toContain('Phone__c');
});

test('an object with records asks the person first, and comes back with them', async () => {
  const { body: job } = await program.call('POST', '/records/Job__c', { values: { Name: 'Front yard' } });
  await ai.ok('create_app', { label: 'Yard Work', icon: 'star', color: '#0B827C', tabs: ['Job__c', 'contacts'] });
  const said = await ai.call('move_to_recycle_bin', { kind: 'app', name: 'Yard_Work', with_what_only_it_uses: true });
  expect(said.text).toContain('Nothing was moved yet. With it go one record.');
  expect((await ai.ok('list_apps')).text + JSON.stringify((await ai.ok('list_apps')).data)).toContain('Yard Work');
  // The program asks the person itself, whatever the AI program says that they agreed to.
  const waits = await ai.call('move_to_recycle_bin', { kind: 'app', name: 'Yard_Work', with_what_only_it_uses: true, person_agreed: true });
  expect(waits.text).toContain('your person has to say yes first');
  const { body: [ask] } = await program.call('GET', '/ai/asks');
  expect(ask.text).toContain('1 record of "Job" (Job__c)');
  expect((await program.call('POST', '/ai/asks', { id: ask.id, yes: true })).status).toBe(200);
  const gone = await ai.ok('move_to_recycle_bin', { kind: 'app', name: 'Yard_Work', with_what_only_it_uses: true, person_agreed: true });
  expect(gone.text).toContain('"Yard Work" is in the recycle bin');
  expect((await program.call('GET', `/records/Job__c/${job.id}`)).status).toBe(404);
  await ai.ok('restore_version', { kind: 'app', name: 'Yard_Work' });
  if ((await ai.call('describe_object', { object: 'Job__c' })).error) await ai.ok('restore_version', { kind: 'object', name: 'Job__c' });
  expect((await program.call('GET', `/records/Job__c/${job.id}`)).body.values.Name).toBe('Front yard');
});
