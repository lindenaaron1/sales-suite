import { expect, test, type Locator, type Page } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { add, card, choose, combo, left, named, newFlow, onServer, openFlow, panel, saveFirst, setLabel, tick, tool, type } from './helpers';

const cards = (page: Page): Locator => page.locator('.fb-canvas .fb-card');
const row = (page: Page, name: string): Locator => panel(page).getByRole('group', { name, exact: true });
/** A field of a condition or a record: type a part of its name, take the first match. */
async function field(where: Locator, name: string): Promise<void> {
  await combo(where, 'Field').fill(name);
  await where.page().getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
}
async function noErrors(page: Page): Promise<void> {
  const button = tool(page, 'Show errors panel');
  await expect(button).not.toHaveClass(/fb-bad/).catch(async (e: unknown) => {
    if (!await left(page).locator('.fb-problems').count()) await button.click();
    throw new Error(`The automation still has errors:${(await left(page).locator('.fb-problems li').allInnerTexts()).join(' | ')}`, { cause: e });
  });
}

test('a record-triggered automation: phone changed, so create a task; Debug, save, activate', async ({ page }) => {
  test.setTimeout(90_000);
  await newFlow(page, 'Record-Triggered Automation');
  await combo(panel(page), 'Object').fill('Lead');
  await page.getByRole('option', { name: /^Lead/ }).first().click();
  await panel(page).getByText('A record is updated', { exact: true }).click();
  await choose(panel(page), 'Condition Requirements', /All Conditions Are Met/);
  await field(row(page, 'Condition 1'), 'Phone');
  await choose(row(page, 'Condition 1'), 'Operator', 'Is Changed');
  await expect(card(page, '$start')).toContainText('A record is updated');

  await add(page, 'Create Records');
  await setLabel(panel(page), 'Create Check Task');
  await expect(card(page, 'Create_Check_Task')).toBeVisible();
  await combo(panel(page), 'Object').fill('Task');
  await page.getByRole('option', { name: /^Task/ }).first().click();
  await panel(page).getByRole('button', { name: 'Add Field' }).click();
  const values = panel(page).getByRole('group', { name: /^Field \d/ });
  await field(values.last(), 'Subject');
  await type(values.last(), 'Value', 'Check new phone number');
  await panel(page).getByRole('button', { name: 'Add Field' }).click();
  await field(values.last(), 'Name');
  await combo(values.last(), 'Value').fill('Triggering');
  await page.getByRole('option', { name: /^Triggering Lead/ }).first().click();
  await page.getByRole('option', { name: /^Lead ID|^Record ID/ }).first().click();
  await noErrors(page);
  await tool(page, 'View Properties').click();
  const about = page.getByRole('dialog', { name: 'Automation Properties' });
  await about.getByLabel('Automation Label').fill('Check Phone Number');
  await about.getByLabel('Trigger Order').fill('2500');
  await about.getByRole('button', { name: 'Done' }).click();
  await expect(about).toContainText('The maximum is 2,000.');
  await about.getByLabel('Trigger Order').fill('20');
  await about.getByRole('button', { name: 'Done' }).click();
  await expect(about).toHaveCount(0);
  await tool(page, 'Debug').click();
  const debug = left(page);
  const rollback = debug.getByRole('checkbox', { name: /rollback mode/ });
  await expect(rollback).toBeDisabled();
  await expect(debug).toContainText('Save the automation first');
  await saveFirst(page, 'Check Phone Number');

  await tool(page, 'Debug').click();
  await expect(rollback).toBeEnabled();
  await expect(rollback).toBeChecked();
  await expect(debug).not.toContainText('changes real records');
  await tick(debug, 'rollback mode');
  await expect(rollback).not.toBeChecked();
  await expect(debug).toContainText('It changes real records, and the changes stay.');
  await tick(debug, 'rollback mode');
  await expect(debug).not.toContainText('changes real records');
  await combo(debug, 'Record').click();
  await page.getByRole('option', { name: /Nora Field/ }).click();
  await debug.getByRole('button', { name: 'Add Field' }).click();
  await field(debug, 'Phone');
  await debug.getByLabel('Value').fill('555-0199');
  await debug.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(debug.getByRole('list', { name: 'Debug details' })).toContainText('Create Check Task');

  await tool(page, 'Activate').click();
  await expect(tool(page, 'Deactivate')).toBeVisible();
  const saved = (await onServer(page, 'Check_Phone_Number'))!;
  expect(saved.activeVersion).toBe(1);
  expect(saved.body['triggerOrder']).toBe(20);
  expect(saved.body['start']).toMatchObject({ object: 'Lead', recordTriggerType: 'Update', triggerType: 'RecordAfterSave', filters: [{ field: 'Phone', operator: 'IsChanged', value: { booleanValue: true } }], connector: { targetReference: 'Create_Check_Task' } });
  expect((saved.body['recordCreates'] as JsonObject[])[0]).toMatchObject({
    object: 'Task', inputAssignments: expect.arrayContaining([{ field: 'Subject', value: { stringValue: 'Check new phone number' } }, { field: 'WhoId', value: { elementReference: '$Record.Id' } }]) as unknown,
  });
});

test('a screen automation: a screen with a question, a decision with branches, and its run', async ({ page }) => {
  test.setTimeout(90_000);
  await newFlow(page, 'Screen Automation');
  await add(page, 'Screen');
  const editor = page.getByRole('dialog', { name: /Screen/ });
  await editor.getByRole('button', { name: 'Text', exact: true }).dblclick();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await setLabel(panel(page), 'Ask');
  await add(page, 'Decision', 1);
  await setLabel(panel(page), 'Answered');
  await expect(page.locator('.fb-label', { hasText: 'New Outcome' })).toBeVisible();
  await expect(page.locator('.fb-label', { hasText: 'Default Outcome' })).toBeVisible();
  await expect(card(page, 'Answered')).toHaveClass(/fb-card_error/);
  await expect(tool(page, 'Activate')).toBeDisabled();
  await tool(page, 'Show errors panel').click();
  await expect(left(page)).toContainText('Errors');
  await left(page).locator('.fb-problems button').first().click();
  await expect(panel(page)).toContainText('Outcome');
  await combo(panel(page), 'Resource').first().fill('Text');
  await page.getByRole('option').filter({ hasText: /Text/ }).first().click();
  await type(panel(page), 'Value', 'Yes');
  await noErrors(page);
  await saveFirst(page, 'Ask Something');

  await tool(page, 'Run').click();
  await expect(left(page)).toContainText('This run is real');
  await left(page).getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByRole('region', { name: 'The automation' });
  await run.getByRole('textbox').first().fill('Yes');
  await run.getByRole('button', { name: /Next|Finish/ }).click();
  await expect(left(page)).toContainText('The automation finished.');
});

test('an action from the server\'s list: its inputs, what is still missing, and what is saved', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await add(page, 'Action');
  await setLabel(panel(page), 'Tell the Office');
  await combo(panel(page), 'Action').click();
  await page.getByRole('option', { name: /^Send Email(?! to User)/ }).click();
  await expect(card(page, 'Tell_the_Office')).toHaveClass(/fb-card_error/);
  await tool(page, 'Show errors panel').click();
  await expect(left(page)).toContainText('Recipient Address List is required.');
  await type(panel(page), 'Recipient Address List', 'office@example.com');
  await type(panel(page), 'Subject', 'A new lead');
  await panel(page).getByRole('textbox', { name: named('Body') }).fill('Please have a look.\nThank you.');
  await noErrors(page);
  await tick(panel(page), 'Manually assign variables');
  await expect(panel(page)).toContainText('Skipped');
  await tick(panel(page), 'Manually assign variables');

  await add(page, 'Create Records', 1);
  await combo(panel(page), 'Object').fill('Task');
  await page.getByRole('option', { name: /^Task/ }).first().click();
  await panel(page).getByRole('button', { name: 'Add Field' }).click();
  const value = panel(page).getByRole('group', { name: /^Field \d/ }).last();
  await field(value, 'Subject');
  await combo(value, 'Value').fill('Tell the Office');
  await page.getByRole('option', { name: /^Outputs from Tell the Office/ }).click();
  await page.getByRole('option', { name: /^Skipped/ }).click();
  await expect(combo(value, 'Value')).toHaveValue('Outputs from Tell the Office > Skipped');
  await noErrors(page);
  await saveFirst(page, 'Tell Someone');
  expect(((await onServer(page, 'Tell_Someone'))!.body['recordCreates'] as JsonObject[])[0]!['inputAssignments']).toEqual([{ field: 'Subject', value: { elementReference: 'Tell_the_Office.skipped' } }]);
  expect(((await onServer(page, 'Tell_Someone'))!.body['actionCalls'] as JsonObject[])[0]).toMatchObject({
    actionName: 'emailSimple', actionType: 'emailSimple',
    inputParameters: [{ name: 'emailAddresses', value: { stringValue: 'office@example.com' } }, { name: 'emailSubject', value: { stringValue: 'A new lead' } }, { name: 'emailBody', value: { stringValue: 'Please have a look.\nThank you.' } }],
  });
});

test('undo, redo, cut, copy, paste and Delete', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await add(page, 'Assignment');
  await add(page, 'Get Records', 1);
  await expect(cards(page)).toHaveCount(3);
  await tool(page, 'Undo').click();
  await expect(cards(page)).toHaveCount(2);
  await tool(page, 'Redo').click();
  await expect(cards(page)).toHaveCount(3);

  await card(page, 'Assignment').locator('.fb-card-main').click();
  await page.keyboard.press('Control+c');
  await page.locator('.fb-plus button').last().click();
  await page.getByRole('button', { name: 'Paste 1 Element' }).click();
  await expect(card(page, 'Copy_1_of_Assignment')).toBeVisible();
  await card(page, 'Copy_1_of_Assignment').locator('.fb-card-main').click();
  await page.keyboard.press('Control+x');
  await expect(cards(page)).toHaveCount(3);
  await page.keyboard.press('Control+v');
  await expect(cards(page)).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(card(page, 'Copy_1_of_Assignment')).toBeVisible();
  await card(page, 'Copy_1_of_Assignment').getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Cut Element' }).click();
  await expect(cards(page)).toHaveCount(3);
  await tool(page, 'Undo').click();
  await expect(cards(page)).toHaveCount(4);

  await card(page, 'Assignment').locator('.fb-card-main').click();
  await card(page, 'Get_Records').locator('.fb-card-main').click({ modifiers: ['Shift'] });
  await expect(page.locator('.fb-card_on')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(cards(page)).toHaveCount(2);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const leave = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(leave).toContainText('you\'ll lose it');
  await leave.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(cards(page)).toHaveCount(2);
});

test('branches: deleting a decision asks what stays; loops and fault paths are drawn', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await add(page, 'Decision');
  await add(page, 'Assignment', 1);
  await add(page, 'Get Records', 3);
  await card(page, 'Decision').getByRole('button', { name: 'Actions for Decision' }).click();
  await page.getByRole('menuitem', { name: 'Delete Element' }).click();
  const ask = page.getByRole('dialog', { name: 'Delete Decision?' });
  await ask.getByText(/Keep the elements of the New Outcome path/).click();
  await ask.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card(page, 'Assignment')).toBeVisible();
  await expect(card(page, 'Get_Records')).toHaveCount(0);

  await add(page, 'Create Records', 1);
  await panel(page).getByRole('button', { name: 'Add Fault Path' }).click();
  await expect(page.locator('.fb-label_fault', { hasText: 'Fault' })).toBeVisible();
  await expect(page.locator('.fb-line_fault').first()).toBeAttached();
  await add(page, 'Loop');
  await expect(page.locator('.fb-label', { hasText: 'For Each' })).toBeVisible();
  await expect(page.locator('.fb-label', { hasText: 'After Last' })).toBeVisible();
});

test('drag from the toolbox, zoom, and choosing several with the mouse', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  const from = (await left(page).getByRole('button', { name: 'Assignment', exact: true }).boundingBox())!;
  const to = (await page.locator('.fb-plus').first().boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 50, from.y + 20, { steps: 4 });
  await page.mouse.move(to.x + 12, to.y + 12, { steps: 12 });
  await page.mouse.up();
  await expect(card(page, 'Assignment')).toBeVisible();

  const width = (await card(page, 'Assignment').boundingBox())!.width;
  await page.getByRole('button', { name: 'Zoom Out' }).click();
  expect((await card(page, 'Assignment').boundingBox())!.width).toBeLessThan(width);
  await page.getByRole('button', { name: 'Zoom In' }).click();
  await page.locator('.fb-canvas').click({ position: { x: 20, y: 400 } });
  await expect(page.locator('.fb-card_on')).toHaveCount(0);
  const box = (await card(page, 'Assignment').boundingBox())!;
  await page.mouse.move(box.x - 60, box.y - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.fb-card_on')).toHaveCount(1);
});

test('changing the active version asks for a new one; versions open and compare', async ({ page }) => {
  await openFlow(page, 'Tell_Owner');
  await tool(page, 'View Properties').click();
  const about = page.getByRole('dialog', { name: 'Automation Properties' });
  await about.getByLabel('Description').fill('Writes to the owner about new leads.');
  await about.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('You can\'t save changes to the active version of an automation')).toBeVisible();
  await expect(tool(page, 'Save')).toBeDisabled();
  await tool(page, 'Save As New Version').click();
  await page.getByRole('dialog', { name: 'Save as' }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.sf-builder-title')).toContainText('V2');
  await expect(page.getByRole('toolbar')).toContainText('Draft');
  expect((await onServer(page, 'Tell_Owner'))!.activeVersion).toBe(1);

  await page.getByRole('button', { name: 'Versions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'All Versions' }).click();
  await page.getByRole('button', { name: 'Compare with version 1' }).click();
  const compare = page.getByRole('dialog', { name: /Compare version 1/ });
  await expect(compare).toContainText('Description');
  await expect(compare).toContainText('Writes to the owner about new leads.');
  await compare.getByRole('button', { name: 'All Versions' }).click();
  await page.getByRole('button', { name: 'Open version 1' }).click();
  await expect(page.locator('.sf-builder-title')).toContainText('V1');
  await expect(page.getByRole('toolbar')).toContainText('Active');
});

test('a resource made from inside a panel stays, and the first click after naming an element counts', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await add(page, 'Assignment');
  await panel(page).getByRole('textbox', { name: named('Label') }).first().fill('Set the City');
  await panel(page).getByRole('button', { name: 'Add Assignment' }).click();
  await expect(card(page, 'Set_the_City')).toBeVisible();
  const variables = combo(panel(page), 'Variable');
  await expect(variables).toHaveCount(2);
  await expect(card(page, 'Set_the_City')).toHaveClass(/fb-card_error/);

  await variables.first().click();
  await page.getByRole('option', { name: 'New Resource' }).click();
  const window_ = page.getByRole('dialog', { name: 'New Resource' });
  await choose(window_, 'Resource Type', /^Variable/);
  await window_.getByLabel('API Name').fill('vCity');
  await choose(window_, 'Data Type', 'Text');
  await window_.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(variables.first()).toHaveValue(/vCity/);
  // Enter takes the only match, and Tab takes typed words, so the next box is ready.
  await variables.last().fill('vCity');
  await variables.last().press('Enter');
  await expect(variables.last()).toHaveValue(/vCity/);
  const values = combo(panel(page), 'Value');
  await values.first().fill('Springfield');
  await values.first().press('Tab');
  await values.last().fill('{!vCity}');
  await values.last().press('Tab');
  await noErrors(page);
  await saveFirst(page, 'Set City');
  const { body } = (await onServer(page, 'Set_City'))!;
  expect((body['variables'] as JsonObject[]).map((v) => v['name'])).toEqual(['vCity']);
  expect((body['assignments'] as JsonObject[])[0]!['assignmentItems']).toMatchObject([{ assignToReference: 'vCity', value: { stringValue: 'Springfield' } }, { assignToReference: 'vCity', value: { elementReference: 'vCity' } }]);

  await tool(page, 'Save As New Version').click();
  await page.getByRole('dialog', { name: 'Save as' }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Nothing has changed since version 1, so no new version was made.')).toBeVisible();
  await expect(page.locator('.sf-builder-title')).toHaveText('Set City - V1');
});

test('the screen editor fits its window, and goes to the component that was chosen', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 588 });
  await newFlow(page, 'Screen Automation');
  await add(page, 'Screen');
  const editor = page.getByRole('dialog', { name: /Screen/ });
  for (let i = 0; i < 6; i += 1) await editor.getByRole('complementary', { name: 'Components' }).getByRole('button', { name: 'Text', exact: true }).dblclick();
  await expect(editor.locator('[data-component]')).toHaveCount(6);
  await expect(editor.locator('[data-component]').last()).toBeInViewport();
  const content = editor.locator('.slds-modal__content');
  expect(await content.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
  await expect(editor.getByRole('button', { name: 'Done', exact: true })).toBeInViewport();
});

test('a new resource with a formula, checked by the server, and used in an element', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await left(page).getByRole('tab', { name: 'Manager' }).click();
  await left(page).getByRole('button', { name: 'New Resource' }).click();
  const window_ = page.getByRole('dialog', { name: 'New Resource' });
  await choose(window_, 'Resource Type', /^Formula/);
  await window_.getByLabel('API Name').fill('fTomorrow');
  await choose(window_, 'Data Type', 'Date');
  const box = window_.locator('textarea').last();
  await box.fill('TODAY( + 1');
  await window_.getByRole('button', { name: 'Check Syntax' }).click();
  await expect(window_.locator('.fb-bad')).toBeVisible();
  await box.fill('TODAY() + 1');
  await window_.getByRole('button', { name: 'Check Syntax' }).click();
  await expect(window_).toContainText('No syntax errors in this formula.');
  await window_.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(left(page)).toContainText('fTomorrow');
});
