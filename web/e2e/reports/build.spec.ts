import { readFile } from 'node:fs/promises';
import { expect, settled, shot, test, type Page } from '../support/test';
import { BUILDER, choose } from './helpers';

const NEW_REPORT = 'Made up by status';
const NEW_DASHBOARD = 'Made up dashboard';
const name = (page: Page, title: string) => page.locator('.rp-bar h1').filter({ hasText: title });

test('a new summary report with a chart, saved to a folder, run and exported', async ({ page }) => {
  await page.goto(`${BUILDER}/new-report`);
  const create = page.getByRole('dialog', { name: 'Create Report' });
  await create.getByRole('link', { name: 'All', exact: true }).click();
  await create.getByRole('button', { name: 'Leads', exact: true }).click();
  await shot(page, 'create-report');
  await create.getByRole('button', { name: 'Start Report' }).first().click();
  await settled(page);
  await choose(page, 'Add group', 'Lead Status');
  await settled(page);
  await page.getByRole('button', { name: 'Add Chart' }).click();
  await settled(page);
  await expect(page.locator('.rp-preview-chart svg').first()).toBeVisible();
  await shot(page, 'report-builder-chart');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.rp-preview-chart')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.locator('.rp-preview-chart')).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const save = page.getByRole('dialog').last();
  await save.getByRole('textbox', { name: 'Report Name' }).fill(NEW_REPORT);
  await choose(save, 'Folder', 'Sales Reports');
  await shot(page, 'save-report');
  await save.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(name(page, NEW_REPORT)).toBeVisible();
  await settled(page);

  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByText('Total Records')).toBeVisible();
  await settled(page);
  await shot(page, 'run-new-report');
  await page.getByText('Detail Rows').click();
  await page.getByRole('button', { name: 'More Actions' }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  const window = page.getByRole('dialog', { name: /^Export/ });
  await shot(page, 'export-report');
  // Once as an Excel file that looks like the report, once as the plain rows; the first with the switch that was just changed.
  const [excel] = await Promise.all([page.waitForEvent('download'), window.getByRole('button', { name: 'Export', exact: true }).click()]);
  expect(excel.suggestedFilename()).toMatch(/\.xlsx$/);
  await window.getByRole('button', { name: 'Export Again' }).click();
  await window.getByText(/^Details Only/).click();
  await window.getByText(/csv/i).first().click();
  const [csv] = await Promise.all([page.waitForEvent('download'), window.getByRole('button', { name: 'Export', exact: true }).click()]);
  const rows = (await readFile((await csv.path())!, 'utf8')).trim().split(/\r?\n/);
  expect(rows[0]).toContain('Lead Status');
  expect(rows.length).toBeGreaterThan(8);
});

test('a dashboard: made, filled, moved with the keys, saved and looked at', async ({ page }) => {
  await page.goto(`${BUILDER}/new-dashboard`);
  const make = page.getByRole('dialog');
  await make.getByRole('textbox', { name: 'Dashboard Name' }).fill(NEW_DASHBOARD);
  await choose(make, 'Folder', 'Sales Dashboards');
  await make.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(name(page, NEW_DASHBOARD)).toBeVisible();

  await page.getByRole('button', { name: 'Add Widget' }).first().click();
  await page.getByRole('menuitem', { name: 'Chart or Table' }).click();
  const edit = page.getByRole('dialog', { name: 'Add Widget' });
  await choose(edit, 'Report', 'Open leads by status');
  await expect(edit.locator('.rp-widget-preview svg').first()).toBeVisible();
  await shot(page, 'widget-window');
  await edit.getByRole('button', { name: 'Add', exact: true }).click();
  const widget = page.locator('.rp-place').first();
  await expect(widget).toBeVisible();
  await settled(page);

  const before = await widget.boundingBox();
  await widget.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press(' ');
  await page.keyboard.press('ArrowDown');
  const after = await widget.boundingBox();
  expect(after!.x).toBeGreaterThan(before!.x);
  expect(after!.height).toBeGreaterThan(before!.height);

  // The corner, pulled with the mouse.
  const corner = (await widget.locator('.rp-size_se').boundingBox())!;
  await page.mouse.move(corner.x + 7, corner.y + 7);
  await page.mouse.down();
  await page.mouse.move(corner.x + 7, corner.y + 110, { steps: 5 });
  await page.mouse.up();
  expect((await widget.boundingBox())!.height).toBeGreaterThan(after!.height);

  await page.getByRole('button', { name: 'Add filter', exact: true }).click();
  const filter = page.getByRole('dialog', { name: 'Add Filter' });
  await expect(filter.locator('.slds-spinner')).toHaveCount(0);
  await choose(filter, 'Select Field to Filter By', 'Lead Status');
  await expect(filter.getByRole('combobox', { name: /Select Field to Filter By$/ })).toHaveValue('Lead Status');
  await expect(filter.getByText('The filter works on 1 of 1 widget.')).toBeVisible();
  await expect(filter.getByRole('combobox', { name: 'Open leads by status' })).toHaveValue('Lead Status');
  await choose(filter, 'Open leads by status', 'None');
  await expect(filter.getByText('Choose a field on at least one widget')).toBeVisible();
  await filter.getByRole('button', { name: 'Add Filter Value' }).click();
  await shot(page, 'filter-window');
  await filter.getByRole('button', { name: 'Apply', exact: true }).click();
  const add = filter.getByRole('button', { name: 'Add', exact: true });
  await expect(add).toBeDisabled();
  await choose(filter, 'Open leads by status', 'Lead Status');
  await expect(add).toBeEnabled();
  await filter.getByRole('button', { name: 'Cancel' }).last().click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave Without Saving' }).click();

  await page.getByRole('button', { name: 'Edit Dashboard Properties' }).click();
  await shot(page, 'dashboard-properties');
  const properties = page.getByRole('dialog', { name: 'Properties' });
  await properties.getByText('Dark', { exact: true }).click();
  await properties.getByRole('button', { name: 'Save', exact: true }).click();
  await settled(page);
  await shot(page, 'dashboard-builder-dark');

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(/^As of /).first()).toBeVisible();
  await settled(page);
  await shot(page, 'new-dashboard-view');
});
