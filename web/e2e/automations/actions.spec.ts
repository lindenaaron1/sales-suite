import { expect, test } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { add, card, choose, combo, newFlow, onServer, panel, saveFirst, setLabel, tick, type } from './helpers';

test('Create Records checks for matching records, and an automation about tasks has only the actions that suit it', async ({ page }) => {
  test.setTimeout(60_000);
  await newFlow(page, 'Record-Triggered Automation');
  await choose(panel(page), 'Object', /^Task/);

  await add(page, 'Create Records');
  await setLabel(panel(page), 'Keep Account');
  await choose(panel(page), 'Object', /^Account/);
  await panel(page).getByRole('button', { name: 'Add Field' }).click();
  const value = panel(page).getByRole('group', { name: /^Field \d/ }).last();
  await combo(value, 'Field').fill('Account Name');
  await page.getByRole('option', { name: /^Account Name/ }).first().click();
  await type(value, 'Value', 'Example Tool Co');
  await expect(panel(page).getByText('If One Matching Record Is Found')).toHaveCount(0);
  await tick(panel(page), 'Check for Matching Records');
  await expect(panel(page).getByText('A condition whose value is blank finds no matching record')).toBeVisible();
  await expect(card(page, 'Keep_Account')).toHaveClass(/fb-card_error/);
  const condition = panel(page).getByRole('group', { name: 'Condition 1', exact: true });
  if (await condition.count() === 0) await panel(page).getByRole('button', { name: 'Add Condition' }).click();
  await combo(condition, 'Field').fill('Account Name');
  await page.getByRole('option', { name: /^Account Name/ }).first().click();
  await type(condition, 'Value', 'Example Tool Co');
  await panel(page).getByText('Skip all matching records', { exact: true }).click();
  await expect(card(page, 'Keep_Account')).not.toHaveClass(/fb-card_error/);

  await add(page, 'Action', 1);
  await setLabel(panel(page), 'Ask Somebody');
  await combo(panel(page), 'Action').click();
  for (const name of ['Send Custom Notification', 'Post to Feed', 'New Task', 'New Event', 'Send Email to User']) await expect(page.getByRole('option', { name: new RegExp(`^${name}`) })).toBeVisible();
  await page.getByRole('option', { name: /^New Task/ }).click();
  await type(panel(page), 'Subject', 'Have a look');
  await expect(card(page, 'Ask_Somebody')).not.toHaveClass(/fb-card_error/);

  await saveFirst(page, 'Keep An Account');
  const { body } = (await onServer(page, 'Keep_An_Account'))!;
  expect((body['recordCreates'] as JsonObject[])[0]).toMatchObject({
    object: 'Account', operationOneMatchingRecord: 'UpdateMatchingRecord', operationMultipleMatchingRecords: 'SkipAllRecords', filterLogic: 'and',
    filters: [{ field: 'Name', operator: 'EqualTo', value: { stringValue: 'Example Tool Co' } }],
  });
  expect((body['actionCalls'] as JsonObject[])[0]).toMatchObject({ actionType: 'quickAction', actionName: 'NewTask', inputParameters: [{ name: 'Subject', value: { stringValue: 'Have a look' } }] });
});
