import { expect, test, type Page } from '../support/test';
import { LEAD_PAGE, open, openPage, palette } from './helpers';

const leave = (page: Page) => page.getByRole('dialog', { name: 'Leave without saving?' });
const railLink = (page: Page, name: string) => page.getByRole('navigation', { name: 'Apps', exact: true }).getByRole('link', { name, exact: true });
const LIST = '/list-views/Lead/HotLeads';

/** A list view is edited inside the frame, so the strip of apps and the header stand beside unsaved changes. */
async function changeSomethingInTheFrame(page: Page): Promise<void> {
  await page.getByRole('columnheader', { name: /Company/ }).getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
}

test('the strip shows two apps, and asks before unsaved changes are lost', async ({ page }) => {
  await open(page, LIST);
  await expect(page.getByRole('navigation', { name: 'Apps', exact: true }).getByRole('link')).toHaveText(['App Builder', 'Sales']);
  await changeSomethingInTheFrame(page);
  await railLink(page, 'Sales').click();
  await leave(page).getByRole('button', { name: 'Keep Editing' }).click();
  await expect(page).toHaveURL(new RegExp(`/builder${LIST}$`));
  await railLink(page, 'Sales').click();
  await leave(page).getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(page).toHaveURL(/\/sales/);
});

test('the browser\'s Back button asks before unsaved changes are lost', async ({ page }) => {
  await open(page, '/list-views');
  await page.getByRole('link', { name: 'Pages', exact: true }).first().click();
  await page.getByRole('link', { name: 'List Views', exact: true }).first().click();
  await page.getByRole('link', { name: 'Hot Leads', exact: true }).click();
  await changeSomethingInTheFrame(page);
  await page.goBack();
  await leave(page).getByRole('button', { name: 'Keep Editing' }).click();
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
  await expect(page.getByRole('status').filter({ hasText: 'Sorted by Company' }).first()).toBeVisible();
  await page.goBack();
  await leave(page).getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(page).toHaveURL(/\/list-views$/);
});

test('the strip of apps opens another app at once when nothing is unsaved', async ({ page }) => {
  await open(page, '/apps');
  await railLink(page, 'Sales').click();
  await expect(leave(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/sales/);
});

test('a server that does not answer still leaves the strip of apps', async ({ page, errors }) => {
  await page.route('**/api/crm/**', (route) => route.abort());
  await page.goto('/builder');
  await expect(page.getByText('The App Builder could not be opened.')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Apps', exact: true }).getByRole('link')).toHaveText(['App Builder', 'Sales']);
  // The browser writes each request that failed to the console by itself.
  expect(errors.filter((e) => !/net::ERR_FAILED/.test(e))).toEqual([]);
  errors.length = 0;
});

test('the browser itself asks before a changed page is closed', async ({ page }) => {
  await openPage(page, LEAD_PAGE);
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  const asked = page.waitForEvent('dialog');
  const left = page.goto('/sales').catch(() => undefined);
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.accept();
  await left;
});
