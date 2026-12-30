import { expect, onServer, programOf, saveDesign, shot, test, type Page, type Program } from '../support/test';
import { newLead, open, valueOf } from './helpers';

// A field section and a screen automation placed on the page of a lead, and used there.
interface PageBody { readonly flexiPageRegions: readonly { readonly name: string; readonly itemInstances: readonly object[] }[] }
const PAGE = 'Lead_Record_Page';

/** Puts a part on top of the right column of the lead page, with regions of its own. */
async function place(page: Page, part: object, more: readonly object[] = []): Promise<void> {
  const { label, body } = (await onServer(page, 'page', PAGE))!;
  const { flexiPageRegions } = body as unknown as PageBody;
  await saveDesign(programOf(page), 'page', PAGE, label, { ...body, flexiPageRegions: [...flexiPageRegions.map((r) => (r.name === 'sidebar' ? { ...r, itemInstances: [part, ...r.itemInstances] } : r)), ...more] });
}
const component = (componentName: string, identifier: string, componentInstanceProperties: readonly object[]) => ({ componentInstance: { componentName, identifier, componentInstanceProperties } });
const input = (name: string, value: object) => ({ name, value });
const FLOW = {
  label: 'Greet', processType: 'Flow', status: 'Draft', start: { connector: { targetReference: 'Get_Lead' } },
  variables: [{ name: 'recordId', dataType: 'String', isInput: true, isOutput: false, isCollection: false }],
  recordLookups: [{ name: 'Get_Lead', label: 'Get Lead', object: 'Lead', getFirstRecordOnly: true, storeOutputAutomatically: true, filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: 'recordId' } }], connector: { targetReference: 'Hello' } }],
  screens: [
    { name: 'Hello', label: 'Hello', allowBack: false, allowFinish: true, allowPause: false, showFooter: true, showHeader: false, connector: { targetReference: 'Chosen' }, fields: [
      { name: 'Words', fieldType: 'DisplayText', fieldText: '<p>This page is about {!Get_Lead.LastName}.</p>' },
      { name: 'Who', fieldType: 'ComponentInstance', extensionName: 'flowruntime:lookup', isRequired: true, storeOutputAutomatically: true, inputParameters: [
        input('label', { stringValue: 'Whom do you mean?' }), input('objectApiName', { stringValue: 'Task' }), input('fieldApiName', { stringValue: 'WhoId' }), input('recordId', { elementReference: 'recordId' }), input('required', { booleanValue: true })] },
    ] },
    { name: 'Chosen', label: 'Chosen', allowBack: true, allowFinish: true, allowPause: false, showFooter: true, showHeader: false, fields: [{ name: 'Result', fieldType: 'DisplayText', fieldText: '<p>You chose {!Who.recordName}.</p>' }] },
  ],
};
test.use({ own: true });

test('a field that a Field Section requires stops the save, also while the section is folded', async ({ page }) => {
  const id = await newLead(page, 'Section', { Email: null });
  const property = (name: string, value: string) => ({ name, value });
  const field = { fieldInstance: { fieldItem: 'Record.Email', identifier: 'RecordEmailField_own', fieldInstanceProperties: [{ name: 'uiBehavior', value: 'required' }] } };
  await place(page, component('flexipage:fieldSection', 'own_section', [property('label', 'Must be filled in'), property('columns', 'Facet-own-columns'), property('showHeader', 'true'), property('collapsedByDefault', 'true')]), [
    { name: 'Facet-own-columns', type: 'Facet', itemInstances: [component('flexipage:column', 'own_column', [property('body', 'Facet-own-column')])] },
    { name: 'Facet-own-column', type: 'Facet', itemInstances: [field] },
  ]);
  const saved = () => valueOf(page, 'Lead', id, 'Title');
  await open(page, `/sales/r/Lead/${id}/view`);
  const box = page.locator('.dl-field-section').filter({ hasText: 'Must be filled in' });
  await expect(box.getByRole('button', { name: 'Must be filled in' })).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Baker');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box.getByRole('button', { name: 'Must be filled in' })).toHaveAttribute('aria-expanded', 'true');
  await expect(box.getByText('Complete this field.')).toBeVisible();
  await shot(page, 'field-section-required');
  expect(await saved() ?? null).toBeNull();
  await box.getByRole('textbox', { name: /Email/ }).fill('pat@example.com');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(saved).toBe('Baker');
});

test('a screen automation on the lead page runs with the record\'s id; a refused Next leaves the cursor where it is', async ({ page, program }) => {
  const [id] = [await newLead(page, 'Embedded', { FirstName: 'Test' }), await newLead(page, 'Another', { FirstName: 'Test' })];
  await saveDesign(program, 'flow', 'Greet', 'Greet', FLOW);
  await place(page, component('flowruntime:interview', 'flowruntime_interview', [
    { name: 'flowName', value: 'Greet' }, { name: 'flowLayout', value: 'oneColumn' }, { name: 'flowArguments', valueList: { valueListItems: [{ value: 'recordId={!Record.Id}' }] } }]));
  await open(page, `/sales/r/Lead/${id}/view`);
  const card = page.locator('article').filter({ hasText: 'This page is about Embedded.' }).last();
  await expect(card.getByRole('textbox', { name: /Whom do you mean\?/ })).toHaveValue('Test Embedded');
  await shot(page, 'embedded-automation');
  await card.getByRole('button', { name: /^Clear .* Selection$/ }).click();
  const first = card.getByRole('combobox', { name: /Whom do you mean\?/ });
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(card.locator('.slds-has-error').first()).toBeInViewport();
  await expect(first).not.toBeFocused();
  await card.getByRole('combobox', { name: /Whom do you mean\?/ }).fill('Another');
  await page.getByRole('option', { name: /^Test Another/ }).click();
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('You chose Test Another.')).toBeVisible();
});

/** An AI program changes something that has nothing to do with the automation. */
async function aiBuilds(program: Program, name: string): Promise<void> {
  const body = { masterLabel: 'By AI', displayType: 'button', linkType: 'url', openType: 'replace', url: 'https://example.com/' };
  expect((await program.ask('POST', '/builder/designs', { kind: 'button', name, label: 'By AI', body }, { 'x-ai': '1' })).status).toBe(200);
}
/** How often the pages start this automation. */
function startsOf(page: Page, name: string): () => number {
  let count = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname.endsWith(`/flows/${name}/start`)) count += 1; });
  return () => count;
}

test('an automation without screens runs once each time the page opens, and again when the person says so', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Counts', 'Counts', {
    label: 'Counts', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Make' } }, variables: [{ name: 'recordId', dataType: 'String', isInput: true, isOutput: false, isCollection: false }],
    recordCreates: [{ name: 'Make', label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: { stringValue: 'Counted' } }], connector: { targetReference: 'Mark' } }],
    recordUpdates: [{ name: 'Mark', label: 'Mark the lead', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: 'recordId' } }], inputAssignments: [{ field: 'Title', value: { stringValue: 'Marked' } }] }],
  });
  const id = await newLead(page, 'Counted');
  // It gets a value that it changes itself: that doesn't start it again either.
  await place(page, component('flowruntime:interview', 'flowruntime_interview', [{ name: 'flowName', value: 'Counts' }, { name: 'flowArguments', valueList: { valueListItems: [{ value: 'recordId={!Record.Id}' }, { value: 'title={!Record.Title}' }] } }]));
  const made = async (): Promise<number> => (await program.call<{ records: readonly unknown[] }>('POST', '/query', { object: 'Account', fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: 'Counted' }] })).records.length;
  const starts = startsOf(page, 'Counts');
  await open(page, `/sales/r/Lead/${id}/view`);
  const again = page.getByRole('button', { name: 'Run again' });
  await expect(again).toBeVisible();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await expect.poll(() => valueOf(page, 'Lead', id, 'Title')).toBe('Marked');
  await shot(page, 'ran-on-the-page');
  await page.waitForTimeout(2000);
  expect([starts(), await made()]).toEqual([1, 1]);
  await again.click();
  await expect.poll(made).toBe(2);
  await page.waitForTimeout(1000);
  expect([starts(), await made()]).toEqual([2, 2]);
  await open(page, `/sales/r/Lead/${id}/view`);
  await expect(again).toBeVisible();
  await page.waitForTimeout(1000);
  expect([starts(), await made()]).toEqual([3, 3]);
});

test('an automation that deletes records asks first when an AI changed something: in its place on the page and in its window', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Clean', 'Clean', {
    label: 'Clean', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Gone' } },
    recordDeletes: [{ name: 'Gone', label: 'Delete the bait', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: { stringValue: 'Bait Works' } }] }],
  });
  const bait = async (): Promise<string> => (await program.call<{ id: string }>('POST', '/records/Lead', { values: { LastName: 'Bait', Company: 'Bait Works' } })).id;
  const there = async (id: string): Promise<number> => (await program.ask('GET', `/records/Lead/${id}`)).status;
  /** What the AI connection sends. */
  const ai = async (method: string, route: string, body: object): Promise<void> => { expect((await program.ask(method, route, body, { 'x-ai': '1' })).status).toBe(200); };
  const id = await newLead(page, 'Opened');
  const lost = await bait();
  // The AI puts it on the page of a lead, where it starts by itself, and behind a button with another name.
  const { label, body, version } = (await onServer(page, 'page', PAGE))!;
  const { flexiPageRegions } = body as unknown as PageBody;
  const part = component('flowruntime:interview', 'flowruntime_interview', [{ name: 'flowName', value: 'Clean' }]);
  await ai('PUT', `/builder/designs/page/${PAGE}`, { label, baseVersion: version, body: { ...body, flexiPageRegions: flexiPageRegions.map((r) => (r.name === 'sidebar' ? { ...r, itemInstances: [part, ...r.itemInstances] } : r)) } });
  await ai('POST', `/builder/designs/page/${PAGE}/activate`, {});
  const starts = startsOf(page, 'Clean');
  await open(page, `/sales/r/Lead/${id}/view`);
  const card = page.locator('article').filter({ hasText: 'Automation: "Clean"' }).last();
  for (const line of ['This deletes', '1 Lead: "Bait"', `Started by the page "${label}"`, 'Your AI has changed something in this program, so you are asked first. Run it now?']) await expect(card.getByText(line, { exact: true })).toBeVisible();
  await shot(page, 'asked-on-the-page');
  expect(await there(lost)).toBe(200);
  await card.getByRole('button', { name: 'Run it' }).click();
  await expect.poll(() => there(lost)).toBe(404);
  await expect(card).toHaveCount(0);
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  // One yes is one run, however long the page stays open.
  const later = await bait();
  await page.waitForTimeout(2000);
  expect([starts(), await there(later)]).toEqual([2, 200]);
  // The next record is asked about by its own name.
  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(card.getByText('1 Lead: "Bait"', { exact: true })).toBeVisible();
  expect(await there(later)).toBe(200);
  await card.getByRole('button', { name: 'Run it' }).click();
  await expect.poll(() => there(later)).toBe(404);
  await page.waitForTimeout(1000);
  expect(starts()).toBe(4);

  // Off the page again, by the person. Then the AI makes a button for it.
  await saveDesign(program, 'page', PAGE, label, body);
  await ai('POST', '/builder/designs', { kind: 'quickAction', name: 'Lead.Call_Back', label: 'Call back', body: { type: 'Flow', label: 'Call back', flowDefinition: 'Clean' } });
  const [layout] = await program.call<readonly { name: string; label: string; version: number; body: { platformActionList?: { platformActionListItems: readonly object[] } } }[]>('GET', '/builder/designs?kind=layout&object=Lead');
  const list = layout!.body.platformActionList ?? { actionListContext: 'Record', platformActionListItems: [] };
  await ai('PUT', `/builder/designs/layout/${encodeURIComponent(layout!.name)}`, { label: layout!.label, baseVersion: layout!.version, body: { ...layout!.body, platformActionList: { ...list, platformActionListItems: [{ actionName: 'Lead.Call_Back', actionType: 'QuickAction', sortOrder: 0 }, ...list.platformActionListItems] } } });
  const next = await bait();
  await open(page, `/sales/r/Lead/${id}/view`);
  const press = (): Promise<void> => page.getByRole('button', { name: 'Call back', exact: true }).first().click();
  const window = page.getByRole('dialog');
  await press();
  for (const line of ['This deletes', '1 Lead: "Bait"', 'Automation: "Clean"', 'Started by the quick action "Call back"']) await expect(window.getByText(line, { exact: true })).toBeVisible();
  await shot(page, 'asked-in-the-window');
  await window.getByRole('button', { name: 'Not now' }).click();
  await expect(window).toHaveCount(0);
  expect(await there(next)).toBe(200);
  await press();
  await window.getByRole('button', { name: 'Run it' }).click();
  await expect.poll(() => there(next)).toBe(404);
  await expect(window).toHaveCount(0);
  // Nothing is left to delete, so nothing is asked.
  await press();
  await expect(window).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run it' })).toHaveCount(0);

  // The AI puts the same action on the page under other words. The question says what it is.
  const last = await bait();
  const button = component('c:actionButton', 'own_button', [{ name: 'actionName', value: 'Lead.Call_Back' }, { name: 'label', value: 'Show map' }]);
  await ai('PUT', `/builder/designs/page/${PAGE}`, { label, baseVersion: (await onServer(page, 'page', PAGE))!.version, body: { ...body, flexiPageRegions: flexiPageRegions.map((r) => (r.name === 'sidebar' ? { ...r, itemInstances: [button, ...r.itemInstances] } : r)) } });
  await ai('POST', `/builder/designs/page/${PAGE}/activate`, {});
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('button', { name: 'Show map', exact: true }).click();
  for (const line of ['1 Lead: "Bait"', 'Started by the quick action "Call back" on a page']) await expect(window.getByText(line, { exact: true })).toBeVisible();
  expect(await there(last)).toBe(200);
});

test('one with screens asks at the step that deletes, and "Not now" goes back to the screen with what was typed', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Asks', 'Asks', {
    label: 'Asks', processType: 'Flow', status: 'Draft', start: { connector: { targetReference: 'Which' } },
    screens: [{ name: 'Which', label: 'Which', allowBack: true, allowFinish: true, allowPause: false, showFooter: true, showHeader: true, fields: [{ name: 'Company', fieldType: 'InputField', dataType: 'String', fieldText: 'Company to clear' }], connector: { targetReference: 'Gone' } }],
    recordDeletes: [{ name: 'Gone', label: 'Delete', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: { elementReference: 'Company' } }] }],
  });
  await aiBuilds(program, 'Lead.By_Ai');
  const doomed = (await program.call<{ id: string }>('POST', '/records/Lead', { values: { LastName: 'Doomed', Company: 'Doomed Works' } })).id;
  const there = async (): Promise<number> => (await program.ask('GET', `/records/Lead/${doomed}`)).status;
  const id = await newLead(page, 'Asked');
  // In the second tab of a part: it starts when its tab is opened, and goes on where it was when it is opened again.
  const tab = (identifier: string, title: string, facet: string) => component('flexipage:tab', identifier, [{ name: 'title', value: title }, { name: 'body', value: facet }]);
  await place(page, component('flexipage:tabset', 'own_tabs', [{ name: 'tabs', value: 'Facet-own-tabs' }]), [
    { name: 'Facet-own-tabs', type: 'Facet', itemInstances: [tab('own_first', 'First words', 'Facet-own-first'), tab('own_second', 'Clearing', 'Facet-own-second')] },
    { name: 'Facet-own-first', type: 'Facet', itemInstances: [component('flexipage:richText', 'own_words', [{ name: 'richTextValue', value: '<p>Only words.</p>' }])] },
    { name: 'Facet-own-second', type: 'Facet', itemInstances: [component('flowruntime:interview', 'own_flow', [{ name: 'flowName', value: 'Asks' }])] },
  ]);
  const starts = startsOf(page, 'Asks');
  await open(page, `/sales/r/Lead/${id}/view`);
  await expect(page.getByText('Only words.')).toBeVisible();
  expect(starts()).toBe(0);
  const [first, second] = [page.getByRole('tab', { name: 'First words' }), page.getByRole('tab', { name: 'Clearing' })];
  await second.click();
  const box = page.getByRole('textbox', { name: 'Company to clear' });
  await box.fill('Doomed Works');
  await expect(box).toBeFocused();
  await first.click();
  await expect(box).toHaveCount(0);
  await second.click();
  await expect(box).toHaveValue('Doomed Works');
  const run = page.getByRole('button', { name: 'Run it' });
  await page.getByRole('button', { name: 'Finish', exact: true }).or(page.getByRole('button', { name: 'Next', exact: true })).click();
  await expect(page.getByText('1 Lead: "Doomed"', { exact: true })).toBeVisible();
  await shot(page, 'asked-at-the-step');
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(box).toHaveValue('Doomed Works');
  expect(await there()).toBe(200);
  await page.getByRole('button', { name: 'Finish', exact: true }).or(page.getByRole('button', { name: 'Next', exact: true })).click();
  await run.click();
  await expect.poll(there).toBe(404);
  await first.click();
  await second.click();
  await page.waitForTimeout(1000);
  // It stood at its first screen again after the run: that is the second start.
  expect(starts()).toBe(2);
});

test('an automation that stopped before a deletion waits behind the bell until the person answers', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Tidy', 'Tidy', {
    label: 'Tidy', processType: 'AutoLaunchedFlow', status: 'Draft', start: { object: 'Task', triggerType: 'RecordAfterSave', recordTriggerType: 'Create', connector: { targetReference: 'Gone' } },
    recordDeletes: [{ name: 'Gone', label: 'Delete', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Company', operator: 'EqualTo', value: { stringValue: 'Bell Works' } }] }],
  });
  await aiBuilds(program, 'Lead.By_Ai_Too');
  const bait = async (LastName: string): Promise<string> => (await program.call<{ id: string }>('POST', '/records/Lead', { values: { LastName, Company: 'Bell Works' } })).id;
  const there = async (id: string): Promise<number> => (await program.ask('GET', `/records/Lead/${id}`)).status;
  const task = (): Promise<unknown> => program.call('POST', '/records/Task', { values: { Subject: 'Tidy up' } });
  const first = await bait('Belltower');
  await task();
  await open(page, '/sales');
  const bell = page.getByRole('button', { name: /^Notifications/ });
  await bell.click();
  const waits = page.getByRole('region', { name: 'An automation waits for you' });
  for (const line of ['The automation "Tidy" has stopped before it deletes', '1 Lead: "Belltower"']) await expect(waits.getByText(line, { exact: true })).toBeVisible();
  await shot(page, 'waits-behind-the-bell');
  expect(await there(first)).toBe(200);
  await waits.getByRole('button', { name: 'Don\'t delete' }).click();
  await expect(waits).toHaveCount(0);
  expect(await there(first)).toBe(200);
  await task();
  await page.keyboard.press('Escape');
  await bell.click();
  await waits.getByRole('button', { name: 'Let it go on' }).click();
  await expect(page.getByText('The automation goes on now.')).toBeVisible();
  await expect.poll(() => there(first)).toBe(404);
  // From here on it goes on by itself.
  const second = await bait('Bellringer');
  await task();
  await expect.poll(() => there(second)).toBe(404);
});

test('one that stops with an error on the page can be run again there', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Stops', 'Stops', {
    label: 'Stops', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Make' } },
    recordCreates: [{ name: 'Make', label: 'Make', object: 'Account', inputAssignments: [{ field: 'Name', value: { elementReference: 'nothing' } }] }], variables: [{ name: 'nothing', dataType: 'String', isInput: true, isOutput: false, isCollection: false }],
  });
  const id = await newLead(page, 'Stopped');
  await place(page, component('flowruntime:interview', 'flowruntime_interview', [{ name: 'flowName', value: 'Stops' }]));
  const starts = startsOf(page, 'Stops');
  await open(page, `/sales/r/Lead/${id}/view`);
  const again = page.getByRole('button', { name: 'Run again' });
  await expect(page.getByText(/This automation stopped because of an error/).first()).toBeVisible();
  await expect(again).toBeVisible();
  await shot(page, 'stopped-on-the-page');
  expect(starts()).toBe(1);
  await again.click();
  await expect.poll(starts).toBe(2);
  await expect(again).toBeVisible();
});

test('the question names the record, and says when it is not the open one', async ({ page, program, errors }) => {
  await saveDesign(program, 'flow', 'Clean_One', 'Clean one', {
    label: 'Clean one', processType: 'AutoLaunchedFlow', status: 'Draft', start: { connector: { targetReference: 'Gone' } }, variables: [{ name: 'recordId', dataType: 'String', isInput: true, isOutput: false, isCollection: false }],
    recordDeletes: [{ name: 'Gone', label: 'Delete it', object: 'Lead', filterLogic: 'and', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: 'recordId' } }] }],
  });
  const ai = async (method: string, route: string, body: object): Promise<void> => { expect((await program.ask(method, route, body, { 'x-ai': '1' })).status).toBe(200); };
  const there = async (id: string): Promise<number> => (await program.ask('GET', `/records/Lead/${id}`)).status;
  const other = await newLead(page, 'Elsewhere');
  const first = await newLead(page, 'Openfirst');
  const second = await newLead(page, 'Opensecond');
  const [layout] = await program.call<readonly { name: string; label: string; version: number; body: { platformActionList?: { platformActionListItems: readonly object[] } } }[]>('GET', '/builder/designs?kind=layout&object=Lead');
  const list = layout!.body.platformActionList ?? { actionListContext: 'Record', platformActionListItems: [] };
  const action = (name: string) => ({ actionName: `Lead.${name}`, actionType: 'QuickAction', sortOrder: 0 });
  await ai('POST', '/builder/designs', { kind: 'quickAction', name: 'Lead.Clean_Up', label: 'Clean up', body: { type: 'Flow', label: 'Clean up', flowDefinition: 'Clean_One' } });
  await ai('PUT', `/builder/designs/layout/${encodeURIComponent(layout!.name)}`, { label: layout!.label, baseVersion: layout!.version, body: { ...layout!.body, platformActionList: { ...list, platformActionListItems: [action('Clean_Up'), ...list.platformActionListItems] } } });
  const window = page.getByRole('dialog');
  const press = (): Promise<void> => page.getByRole('button', { name: 'Clean up', exact: true }).first().click();
  await open(page, `/sales/r/Lead/${first}/view`);
  await press();
  await expect(window.getByText('1 Lead: "Openfirst"', { exact: true })).toBeVisible();
  await expect(window.getByText('The record that is open is not among them.')).toHaveCount(0);
  await window.getByRole('button', { name: 'Run it' }).click();
  await expect.poll(() => there(first)).toBe(404);
  // The page looks at its record again, and it is gone.
  await expect(page.getByText('We can\'t show this page.')).toBeVisible();
  expect(errors.splice(0).filter((e) => !e.includes('404') || !e.includes(first))).toEqual([]);
  await open(page, `/sales/r/Lead/${second}/view`);
  await press();
  await expect(window.getByText('1 Lead: "Opensecond"', { exact: true })).toBeVisible();
  expect(await there(second)).toBe(200);

  // On a page, the same automation gets the id of another record from a fixed text.
  const third = await newLead(page, 'Openthird');
  await place(page, component('flowruntime:interview', 'flowruntime_interview', [{ name: 'flowName', value: 'Clean_One' }, { name: 'flowArguments', valueList: { valueListItems: [{ value: `recordId=${other}` }] } }]));
  await open(page, `/sales/r/Lead/${third}/view`);
  const card = page.locator('article').filter({ hasText: 'Automation: "Clean one"' }).last();
  for (const line of ['1 Lead: "Elsewhere"', 'The record that is open is not among them.']) await expect(card.getByText(line, { exact: true })).toBeVisible();
  await shot(page, 'asked-for-another-record');
  expect([await there(other), await there(third)]).toEqual([200, 200]);
});
