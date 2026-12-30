import { expect, test } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { add, choose, combo, left, named, newFlow, onServer, panel, setLabel, tick, tool } from './helpers';

test('a Lookup on a screen: its settings, what it gives back, and its run', async ({ page }) => {
  test.setTimeout(90_000);
  await newFlow(page, 'Screen Automation');
  await add(page, 'Screen');
  const editor = page.getByRole('dialog', { name: /Screen/ });
  await editor.getByRole('button', { name: 'Lookup', exact: true }).dblclick();
  await editor.getByRole('textbox', { name: named('Label') }).last().fill('Which lead?');
  await combo(editor, 'Object').fill('Task');
  await page.getByRole('option', { name: /^Task/ }).first().click();
  await combo(editor, 'Field').fill('Name');
  await page.getByRole('option', { name: /^Name/ }).first().click();
  await tick(editor, /^\s*Require\s*$/);
  await expect(editor.getByRole('checkbox', { name: 'Require', exact: true })).toBeChecked();
  await editor.getByRole('button', { name: 'Done', exact: true }).click();
  await setLabel(panel(page), 'Ask');

  await add(page, 'Get Records', 1);
  await combo(panel(page), 'Object').fill('Lead');
  await page.getByRole('option', { name: /^Lead/ }).first().click();
  await choose(panel(page), 'Condition Requirements', /All Conditions Are Met/);
  await combo(panel(page), 'Field').first().fill('Record ID');
  await page.getByRole('option', { name: /^Record ID/ }).first().click();
  await combo(panel(page), 'Value').first().fill('Lookup');
  await page.getByRole('option', { name: /^Lookup/ }).first().click();
  await expect(page.getByRole('option', { name: /^Record Name/ })).toBeVisible();
  await page.getByRole('option', { name: /^Record ID/ }).click();

  await tool(page, 'Save').click();
  const window_ = page.getByRole('dialog', { name: 'Save the automation' });
  await window_.getByLabel('Automation Label').fill('Pick a Lead');
  await window_.getByLabel('Automation Label').press('Tab');
  await window_.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.sf-builder-title')).toHaveText('Pick a Lead - V1');
  const { body } = (await onServer(page, 'Pick_a_Lead'))!;
  const [component] = (body['screens'] as { fields: JsonObject[] }[])[0]!.fields;
  expect(component).toMatchObject({ extensionName: 'flowruntime:lookup', fieldType: 'ComponentInstance', storeOutputAutomatically: true });
  expect(component!['inputParameters']).toEqual(expect.arrayContaining([
    { name: 'label', value: { stringValue: 'Which lead?' } }, { name: 'objectApiName', value: { stringValue: 'Task' } }, { name: 'fieldApiName', value: { stringValue: 'WhoId' } }, { name: 'required', value: { booleanValue: true } },
  ]));
  expect((body['recordLookups'] as JsonObject[])[0]!['filters']).toEqual([{ field: 'Id', operator: 'EqualTo', value: { elementReference: `${String(component!['name'])}.recordId` } }]);

  await tool(page, 'Run').click();
  await left(page).getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByRole('region', { name: 'The automation' });
  await run.getByRole('combobox', { name: /Which lead\?/ }).fill('Nora');
  await page.getByRole('option', { name: /Nora Field/ }).click();
  await expect(run.getByRole('textbox', { name: /Which lead\?/ })).toHaveValue('Nora Field');
  await run.getByRole('button', { name: /Next|Finish/ }).click();
  await expect(left(page)).toContainText('The automation finished.');
});
