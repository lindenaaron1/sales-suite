import { expect, test, type Page } from '@playwright/test';
import { open } from './gallery';

// Things that are only there after a press: drawn, inside the screen, and with SHOTS=<folder> kept as pictures.
const shot = async (page: Page, name: string): Promise<void> => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/open-${name}.png` }); };
async function onScreen(page: Page, selector: string): Promise<void> {
  const at = page.locator(selector).first();
  await expect(at).toBeVisible();
  const box = (await at.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
}

test('windows', async ({ page }) => {
  await open(page, 'surfaces');
  for (const [button, name] of [['Modal medium', 'modal'], ['Modal large', 'modal-large'], ['Modal full', 'modal-full'], ['Log a Call', 'log-a-call'], ['Delete it', 'confirm']] as const) {
    await page.getByRole('button', { name: button }).click();
    await onScreen(page, '.sf-modal-box');
    await onScreen(page, '.sf-modal-close');
    await shot(page, name);
    await page.keyboard.press('Escape');
    await expect(page.locator('.sf-modal-box')).toHaveCount(0);
  }
});

test('composers, the utility panel, a popover and messages', async ({ page }) => {
  await open(page, 'surfaces');
  await page.getByRole('button', { name: 'Compose', exact: true }).click();
  await page.getByRole('button', { name: 'Compose task' }).click();
  await onScreen(page, '.sf-composer');
  await page.getByRole('button', { name: 'Phone' }).click();
  await onScreen(page, '.sf-utility-panel');
  await page.getByRole('button', { name: 'Popover' }).click();
  await onScreen(page, '.sf-popover');
  await page.getByRole('button', { name: 'Toast success' }).click();
  await page.getByRole('button', { name: 'Toast warning' }).click();
  await onScreen(page, '.slds-notify_toast');
  const [first, second] = await page.locator('.slds-notify_toast').evaluateAll((all) => all.map((t) => t.getBoundingClientRect().toJSON() as DOMRect));
  expect(second!.top).toBeGreaterThanOrEqual(first!.bottom);
  expect(second!.left).toBe(first!.left);
  await shot(page, 'layers');
});

test('menus, lists and the calendar', async ({ page }) => {
  await open(page, 'parts');
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await shot(page, 'menu');
  await page.keyboard.press('Escape');
  await page.locator('#with-tip').hover();
  await expect(page.getByRole('tooltip')).toHaveText('A short note');
  await open(page, 'fields');
  await page.getByRole('button', { name: /Select a date for Close Date/i }).click();
  await onScreen(page, '.sf-calendar');
  await shot(page, 'calendar');
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Contact', exact: true }).click();
  await shot(page, 'lookup');
  await page.keyboard.press('Escape');
  await page.getByRole('combobox', { name: 'Color', exact: true }).click();
  await shot(page, 'picklist');
});

test('a table cell being changed, and a header menu', async ({ page }) => {
  await open(page, 'data');
  const cell = page.locator('tr[aria-rowindex="4"] [data-cell="4"]');
  await cell.focus();
  await page.keyboard.press('Enter');
  await shot(page, 'cell');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Show Company column actions' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Clip text' })).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'header-menu');
});

test('a tab menu and the search box', async ({ page }) => {
  await open(page, 'record');
  await page.getByRole('button', { name: /Leads List|Leads.*menu/i }).first().click();
  await expect(page.getByRole('menuitem', { name: 'New Lead' })).toBeVisible();
  await shot(page, 'tab-menu');
  await page.keyboard.press('Escape');
  await page.locator('.sf-global-search > input').fill('ca');
  await onScreen(page, '.sf-search-results');
  await shot(page, 'search');
});
