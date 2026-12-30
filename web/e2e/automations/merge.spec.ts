import { expect, test, type Page } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { add, card, newFlow, onServer, panel, tool } from './helpers';

const plus = (page: Page, place: string) => page.locator(`[data-place="${place}"]`);
const menu = (page: Page) => page.getByRole('dialog', { name: 'Add Element' });

test('branches come together again: one step after all of them, an End for one, and a Go To', async ({ page }) => {
  await newFlow(page, 'Automation Without a Trigger');
  await add(page, 'Decision');
  await expect(page.locator('.fb-end')).toHaveCount(1);
  await plus(page, 'Decision.rules.0+Decision.defaultConnector').click();
  await menu(page).getByRole('button', { name: 'Assignment', exact: true }).click();
  await card(page, 'Decision').locator('.fb-card-main').click();
  await panel(page).getByRole('button', { name: 'Add outcome' }).click();
  await expect(plus(page, 'Decision.rules.0+Decision.rules.1+Decision.defaultConnector')).toBeVisible();
  await expect(page.locator('.fb-end')).toHaveCount(1);

  await plus(page, 'Decision.rules.1').click();
  await menu(page).getByRole('button', { name: 'End', exact: true }).click();
  await expect(page.locator('.fb-end')).toHaveCount(2);
  await expect(plus(page, 'Decision.rules.0+Decision.defaultConnector')).toBeVisible();
  await page.getByRole('button', { name: 'Delete End' }).click();
  await expect(page.locator('.fb-end')).toHaveCount(1);
  await tool(page, 'Undo').click();
  await expect(page.locator('.fb-end')).toHaveCount(2);
  await tool(page, 'Redo').click();

  // The step after the merge can't end: what follows it would be lost.
  await plus(page, 'Decision.rules.0+Decision.rules.1+Decision.defaultConnector').click();
  await expect(menu(page).getByRole('button', { name: 'End', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await plus(page, 'Decision.rules.1').click();
  await menu(page).getByRole('combobox', { name: 'Connect to Element' }).click();
  await page.getByRole('option', { name: /^Assignment/ }).click();
  await expect(page.locator('.fb-goto')).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove the connection to Assignment' }).click();
  await expect(page.locator('.fb-goto')).toHaveCount(0);

  await tool(page, 'Save').click();
  const window_ = page.getByRole('dialog', { name: 'Save the automation' });
  await window_.getByLabel('Automation Label').fill('Three Ways');
  await window_.getByLabel('Automation Label').press('Tab');
  await window_.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.sf-builder-title')).toHaveText('Three Ways - V1');
  const { body } = (await onServer(page, 'Three_Ways'))!;
  expect(body['assignments']).toHaveLength(1);
  const [decision] = body['decisions'] as JsonObject[];
  const to = { targetReference: 'Assignment' };
  expect(decision).toMatchObject({ rules: [{ connector: to }, { connector: to }], defaultConnector: to });

  await card(page, 'Decision').getByRole('button', { name: 'Actions for Decision' }).click();
  await page.getByRole('menuitem', { name: 'Delete Element' }).click();
  await expect(card(page, 'Decision')).toHaveCount(0);
  await expect(card(page, 'Assignment')).toBeVisible();
});
