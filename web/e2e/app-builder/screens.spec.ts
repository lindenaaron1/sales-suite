import path from 'node:path';
import { expect, settled, shot, test, type Page } from '../support/test';
import { choose, open, openPage, palette, properties, toolbar } from './helpers';

test.use({ own: true });

// Every screen opens without an error in the browser. The pictures are for the eye; nothing compares them.
const picture = async (page: Page, name: string): Promise<void> => { await settled(page); await shot(page, name); };

for (const [name, at] of [['home', ''], ['pages', '/pages'], ['apps', '/apps'], ['history', '/history'], ['bin', '/bin'], ['home-page', '/pages/Sales_Home'], ['opportunity-page', '/pages/Opportunity_Record_Page']] as const) {
  test(`${name} opens`, async ({ page }) => {
    await open(page, at);
    await expect(page.locator('.lb-frame, .lb-builder')).toBeVisible();
    await picture(page, name);
  });
}

test.describe('a new installation', () => {
  test.use({ start: 'empty' });
  test('the first page lists no change nobody made', async ({ page }) => {
    await open(page, '');
    await expect(page.getByText('Nothing has been changed yet.')).toBeVisible();
  });
});

test('the editor and its panels', async ({ page }) => {
  await openPage(page);
  await picture(page, 'editor');
  await palette(page, 'Tabs').focus();
  await page.keyboard.press('Enter');
  await picture(page, 'editor-tabs');
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await properties(page).getByRole('button', { name: 'Add Filter' }).click();
  await picture(page, 'editor-filter');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Analyze/ }).click();
  await picture(page, 'editor-analyze');
  await page.getByRole('dialog', { name: 'Page Analysis' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Fields', exact: true }).first().click();
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await picture(page, 'editor-fields-menu');
});

test('the windows of the editor', async ({ page }) => {
  await openPage(page);
  await toolbar(page, 'Activation...').click();
  await page.getByRole('tab', { name: 'APP' }).click();
  await picture(page, 'activation');
  await page.keyboard.press('Escape');
  await properties(page).getByRole('button', { name: 'Change' }).click();
  await picture(page, 'templates');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open Page' }).click();
  await picture(page, 'open-page');
});

test('the steps of the page wizard, the versions and the related lists', async ({ page }) => {
  await open(page, '/pages');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: 'Create a new page' });
  await picture(page, 'wizard-1');
  const height = async (): Promise<number> => (await wizard.boundingBox())!.height;
  const first = await height();
  await wizard.getByText('Record Page', { exact: true }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await picture(page, 'wizard-2');
  expect(Math.abs((await height()) - first)).toBeLessThan(40);
  await wizard.getByRole('textbox', { name: 'Label' }).fill('Steps');
  await choose(wizard, 'Object', 'Lead');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await picture(page, 'wizard-3');
  expect(Math.abs((await height()) - first)).toBeLessThan(40);

  await openPage(page);
  await palette(page, 'Dynamic Related List - Single').focus();
  await page.keyboard.press('Enter');
  await properties(page).getByRole('combobox', { name: /Related List$/ }).first().click();
  await page.getByRole('listbox').last().getByRole('option').first().click();
  await picture(page, 'editor-related-list');
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Versions and Restore' }).click();
  await expect(page.getByRole('dialog', { name: /Versions/ })).toContainText('Added Dynamic Related List - Single');
  await picture(page, 'versions');
});

test('the settings of an app', async ({ page }) => {
  await open(page, '/apps/Sales');
  await page.getByRole('textbox', { name: 'App Name' }).waitFor();
  await picture(page, 'app-details');
  for (const panel of ['App Options', 'Utility Items', 'Navigation Items', 'Global Actions', 'Page Assignments']) {
    await page.getByRole('navigation', { name: 'App Settings' }).getByText(panel, { exact: true }).click();
    await expect(page.getByRole('heading', { name: panel, level: 2 })).toBeVisible();
    await picture(page, `app-${panel.toLowerCase().replace(/\W+/g, '-')}`);
  }
});
