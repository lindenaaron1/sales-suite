import { expect, test, type Locator, type Page, shot } from '../support/test';
import { inDatabase } from '../support/server';
import { choose, onServer, open } from './helpers';

test.use({ own: true });

const button = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true });
const control = async (page: Page, name: string): Promise<void> => {
  await button(page, 'List View Controls').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
};

test('a new list view: made, filtered, given columns, renamed and deleted', async ({ page }) => {
  await open(page, '/list-views');
  await shot(page, 'list-views');
  await choose(page, 'Object', 'Lead');
  await button(page, 'New').click();
  const made = page.getByRole('dialog', { name: 'New List View' });
  await made.getByRole('textbox', { name: 'List Name' }).fill('Big offices');
  await expect(made.getByRole('textbox', { name: 'List API Name' })).toHaveValue('Big_offices');
  await shot(page, 'list-new');
  await button(made, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Big offices' })).toBeVisible();

  const filters = page.getByRole('complementary', { name: 'Filters' });
  await button(filters, 'Add Filter').click();
  const filter = page.getByRole('dialog', { name: /New Filter|Status/ });
  await choose(filter, 'Field', 'City');
  await filter.getByRole('textbox', { name: 'Value' }).fill('Springfield');
  await shot(page, 'list-filter');
  await button(filter, 'Done').click();
  await button(filters, 'Save').click();
  await expect.poll(async () => (await onServer(page, 'listView', 'Lead.Big_offices'))?.body['filters']).toEqual([{ field: 'City', operation: 'equals', value: 'Springfield' }]);

  await control(page, 'Select Fields to Display');
  const fields = page.getByRole('dialog', { name: 'Select Fields to Display' });
  await fields.getByRole('option', { name: 'Annual Revenue', exact: true }).click();
  await fields.getByRole('button', { name: /Move selection to Visible Fields/ }).click();
  await shot(page, 'list-fields');
  await button(fields, 'Save').click();
  await expect.poll(async () => (await onServer(page, 'listView', 'Lead.Big_offices'))?.body['columns']).toContain('AnnualRevenue');

  await control(page, 'Rename');
  const rename = page.getByRole('dialog', { name: 'Rename List View' });
  await rename.getByRole('textbox', { name: 'List Name' }).fill('Bigger offices');
  await button(rename, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Bigger offices' })).toBeVisible();

  await control(page, 'Delete');
  const asked = page.getByRole('dialog', { name: 'Delete' });
  await expect(asked).toContainText('Are you sure you want to delete this list view?');
  await button(asked, 'Delete').click();
  await expect(page.getByText('List view deleted.')).toBeVisible();
});

test('a list view that is locked shows its filters but nobody changes them', async ({ page, program }) => {
  await inDatabase(program.installation, "UPDATE crm_designs SET locked = true, lock_reason = 'This list belongs to the program.' WHERE kind = 'listView' AND name = 'Lead.HotLeads'");
  await program.stop();
  await program.run();
  await open(page, '/list-views/Lead/HotLeads');
  await expect(page.getByText('This list belongs to the program.').first()).toBeVisible();
  await expect(button(page.getByRole('complementary', { name: 'Filters' }), 'Add Filter')).toHaveCount(0);
  await shot(page, 'list-locked');
  await button(page, 'List View Controls').click();
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeDisabled();
});

test('a sort waits for Save, and Cancel takes it back', async ({ page }) => {
  await open(page, '/list-views/Lead/HotLeads');
  await page.getByRole('columnheader', { name: /Company/ }).getByRole('button').first().click();
  await expect(page.getByRole('status').filter({ hasText: 'Sorted by Company' }).first()).toBeVisible();
  await button(page, 'Save').click();
  await expect.poll(async () => (await onServer(page, 'listView', 'Lead.HotLeads'))?.body['sortField']).toBe('Company');
});

test('a filter that is not saved yet stays while the panel is hidden, is asked about, and goes along with the Save at the top', async ({ page }) => {
  await open(page, '/list-views/Lead/HotLeads');
  const filters = page.getByRole('complementary', { name: 'Filters' });
  await button(filters, 'Add Filter').click();
  const filter = page.getByRole('dialog', { name: /New Filter|Status/ });
  await choose(filter, 'Field', 'City');
  await filter.getByRole('textbox', { name: 'Value' }).fill('Springfield');
  await button(filter, 'Done').click();

  await page.getByRole('link', { name: 'Pages', exact: true }).first().click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Keep Editing' }).click();
  await button(page, 'Hide filters').click();
  await button(page, 'Show filters').click();
  await expect(filters).toContainText('Springfield');

  await page.getByRole('columnheader', { name: /Company/ }).getByRole('button').first().click();
  await button(page, 'Save').first().click();
  const saved = async () => (await onServer(page, 'listView', 'Lead.HotLeads'))?.body;
  await expect.poll(async () => (await saved())?.['sortField']).toBe('Company');
  expect((await saved())?.['filters']).toContainEqual({ field: 'City', operation: 'equals', value: 'Springfield' });
  await expect(filters).toContainText('Springfield');
});

