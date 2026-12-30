import { expect, settled, shot, test } from '../support/test';
import { BUILDER, choose } from './helpers';

const LEADS = `${BUILDER}/report/Open_Leads_by_Status`;

test('a matrix, a bucket column and a formula', async ({ page }) => {
  await page.goto(LEADS);
  await settled(page);
  await choose(page, 'Add column group', 'Lead Source');
  await settled(page);
  await expect(page.locator('.rp-matrix')).toBeVisible();
  await shot(page, 'matrix');

  await page.getByRole('button', { name: 'Column options' }).click();
  await page.getByRole('menuitem', { name: 'Add Bucket Column' }).click();
  const bucket = page.getByRole('dialog', { name: 'Add Bucket Column' });
  await choose(bucket, 'Field', 'No. of Employees');
  await bucket.getByRole('textbox', { name: 'Bucket Name' }).fill('Size');
  await bucket.getByRole('textbox', { name: 'Name of bucket 1' }).fill('Small');
  await bucket.getByRole('textbox', { name: 'Name of bucket 2' }).fill('Big');
  await bucket.locator('input[type="number"], input[inputmode]').first().fill('50');
  await shot(page, 'bucket');
  await bucket.getByRole('button', { name: 'Apply' }).click();
  await expect(bucket).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'columns', exact: true })).toContainText('Size');

  await page.getByRole('button', { name: 'Column options' }).click();
  await page.getByRole('menuitem', { name: 'Add Summary Formula' }).click();
  const formula = page.getByRole('dialog', { name: 'Add Summary-Level Formula Column' });
  await formula.getByRole('textbox', { name: 'Column Name' }).fill('Doubled');
  await formula.getByRole('textbox', { name: 'Formula' }).fill('RowCount * ');
  await formula.getByRole('button', { name: 'Validate' }).click();
  await expect(formula.locator('.sf-inline-alert, .slds-has-error').first()).toBeVisible();
  await formula.getByRole('textbox', { name: 'Formula' }).fill('RowCount * 2');
  await formula.getByRole('button', { name: 'Validate' }).click();
  await shot(page, 'formula');
  await formula.getByRole('button', { name: 'Apply' }).click();
  await expect(formula).toHaveCount(0);
  await settled(page);
  await shot(page, 'matrix-formula');
  await expect(page.locator('.rp-preview')).toContainText('16');
});

test('a joined report with two blocks', async ({ page }) => {
  await page.goto(LEADS);
  await settled(page);
  const format = (now: string) => page.locator('.rp-bar-title').getByRole('button', { name: now, exact: true });
  await page.getByRole('button', { name: 'Add Chart' }).click();
  await format('Report').click();
  await page.getByRole('menuitemcheckbox', { name: 'Joined Report' }).click();
  // A joined report has its own chart, so this one would go: the person is asked first.
  const ask = page.getByRole('dialog', { name: 'Change the report format' });
  await expect(ask).toContainText('The chart and the summary formulas go');
  await ask.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.rp-preview-chart')).toBeVisible();
  await format('Report').click();
  await page.getByRole('menuitemcheckbox', { name: 'Joined Report' }).click();
  await ask.getByRole('button', { name: 'Continue' }).click();
  await expect(format('Joined Report')).toBeVisible();
  await page.getByRole('button', { name: 'Add Block' }).click();
  const types = page.getByRole('dialog');
  await types.getByRole('link', { name: 'All', exact: true }).click();
  await types.getByRole('button', { name: 'Leads', exact: true }).click();
  await types.locator('.slds-modal__footer').getByRole('button').last().click();
  await expect(page.locator('.rp-block-tab')).toHaveCount(2);
  await settled(page);
  await shot(page, 'joined');
});

test('a field is dropped on an empty list by its heading, a filter is locked, and the order of the groups is ticked', async ({ page }) => {
  await page.goto(LEADS);
  await settled(page);
  const from = (await page.locator('.rp-field-name').filter({ hasText: /^City$/ }).first().boundingBox())!;
  const heading = (await page.getByText('Group Columns', { exact: true }).boundingBox())!;
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(heading.x + 20, heading.y + 6, { steps: 8 });
  await shot(page, 'drop-on-heading');
  await page.mouse.up();
  await expect(page.getByRole('list', { name: 'group columns' })).toContainText('City');
  await page.getByRole('button', { name: 'Undo' }).click();

  const menu = page.getByRole('list', { name: 'group rows' }).getByRole('button', { name: /^Options for/ });
  await menu.click();
  await page.getByRole('menuitemcheckbox', { name: 'Record Count, Largest First' }).click();
  await settled(page);
  await menu.click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Record Count, Largest First' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: /^Filters/ }).click();
  await choose(page, 'Add filter', 'Company');
  const edit = page.locator('.rp-filter-window');
  await edit.getByText('Locked', { exact: true }).click();
  await shot(page, 'filter-locked');
  await edit.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await settled(page);
  await page.getByRole('button', { name: 'Show Filters' }).click();
  const card = page.locator('.rp-filter').filter({ hasText: 'Company' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  await shot(page, 'filter-locked-run');
});

test('drilling down, sorting and other filters change the look of one person, not the report', async ({ page }) => {
  await page.goto('/sales/r/Report/Open_Leads_by_Status/view');
  await settled(page);
  await page.getByRole('button', { name: 'Show Filters' }).click();
  await page.locator('.rp-filter-open').filter({ hasText: 'Created Date' }).click();
  await choose(page, 'Range', 'Yesterday');
  await shot(page, 'filter-date');
  await page.getByRole('button', { name: 'Apply' }).click();
  await settled(page);
  await expect(page.locator('.rp-totals dd').first()).toHaveText('0');
  await expect(page.getByText('You changed this report for yourself.')).toBeVisible();
  await page.getByRole('button', { name: 'Show the whole report' }).click();
  await settled(page);
  await expect(page.locator('.rp-totals dd').first()).toHaveText('8');

  await page.goto('/sales/r/Dashboard/Sales_Overview/view');
  await settled(page);
  await page.getByRole('button', { name: 'Expand Open leads by status' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, 'expanded');
  await page.keyboard.press('Escape');
  await page.locator('[aria-label="Open leads by status"]').getByRole('link', { name: /View Report/ }).click();
  await expect(page).toHaveURL(/r\/Report\/Open_Leads_by_Status/);
});
