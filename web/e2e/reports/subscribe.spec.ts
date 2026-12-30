import { expect, settled, shot, test, type Page } from '../support/test';
import { choose } from './helpers';

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

test('subscribing to a dashboard, only for oneself, and ending it', async ({ page }) => {
  await page.goto('/sales/r/Dashboard/Sales_Overview/view');
  await settled(page);
  await page.getByRole('button', { name: 'Subscribe', exact: true }).click();
  const window = page.getByRole('dialog', { name: 'Edit Subscription' });
  await expect(window.getByText('The e-mail is written to:')).toHaveText('The e-mail is written to: Me');
  await window.getByText('Weekly', { exact: true }).click();
  await choose(window, 'Time', '9:00 AM');
  await shot(page, 'subscribe-dashboard');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/You are subscribed/)).toBeVisible();

  await page.goto('/sales/o/Dashboard/home');
  await settled(page);
  await expect(row(page, 'Sales Overview').getByTitle('Subscribed')).toBeVisible();
  await shot(page, 'dashboards-subscribed');

  await page.goto('/sales/r/Dashboard/Sales_Overview/view');
  await settled(page);
  await page.getByRole('button', { name: 'Subscribe', exact: true }).click();
  await expect(window.getByRole('combobox', { name: 'Time' })).toHaveValue('9:00 AM');
  await window.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(page.getByText('You are not subscribed any more.')).toBeVisible();
});

test('subscribing to a report from its menu', async ({ page }) => {
  await page.goto('/sales/r/Report/Open_Leads_by_Status/view');
  await settled(page);
  await page.getByRole('button', { name: 'More Actions' }).click();
  await page.getByRole('menuitem', { name: 'Subscribe' }).click();
  const window = page.getByRole('dialog', { name: 'Edit Subscription' });
  await expect(window.getByText('The e-mail is written to:')).toBeVisible();
  await shot(page, 'subscribe-report');
  await window.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(window).toHaveCount(0);
});

test('the folders: all, and one\'s own', async ({ page }) => {
  await page.goto('/sales/o/Report/home');
  await settled(page);
  const menu = page.getByRole('navigation', { name: 'Reports and folders' });
  await menu.getByRole('link', { name: 'All Folders' }).click();
  await expect(row(page, 'Sales Reports')).toHaveCount(1);
  await shot(page, 'folders');
  // "Created by Me" is there twice: for the reports and for the folders.
  await menu.getByRole('link', { name: 'Created by Me' }).last().click();
  await expect(row(page, 'Sales Reports')).toHaveCount(0);
});

test('the four reports of Sales have rows', async ({ page }) => {
  for (const name of ['Pipeline_by_Stage', 'Closed_Won_This_Quarter', 'Tasks_Due', 'Open_Leads_by_Status']) {
    await page.goto(`/sales/r/Report/${name}/view`);
    await expect(page.getByText('Total Records')).toBeVisible();
    await settled(page);
    await expect(page.getByText('No results', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('row').nth(2)).toBeVisible();
  }
});
