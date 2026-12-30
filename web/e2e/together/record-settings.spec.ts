import { expect, shot, test } from '../support/test';
import { open, save } from './helpers';

// "Lead Conversion", "Duplicate Rules" and "List View Settings" in the App Builder.
test.use({ own: true });

test('a field is added to the lead conversion, and an unfinished row is not saved', async ({ page }) => {
  await open(page, '/builder/objects/Lead/lead-conversion');
  const contact = page.getByRole('region', { name: 'Contact' });
  const rows = await contact.getByRole('row').count();
  await shot(page, 'lead-conversion');
  await contact.getByRole('button', { name: 'Add a field to Contact' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByText('Choose both fields in every row, or remove the row.')).toBeVisible();
  await contact.getByRole('combobox', { name: `Contact, row ${rows}: field of the lead` }).fill('Company');
  await page.getByRole('listbox', { name: /field of the lead$/ }).getByRole('option', { name: 'Company', exact: true }).click();
  await contact.getByRole('combobox', { name: `Contact, row ${rows}: goes to` }).fill('Department');
  await page.getByRole('listbox', { name: /goes to$/ }).getByRole('option', { name: 'Department', exact: true }).click();
  await save(page);
  await open(page, '/builder/objects/Lead/lead-conversion');
  await expect(contact.getByRole('row')).toHaveCount(rows + 1);
  await contact.getByRole('button', { name: `Remove row ${rows} of Contact` }).click();
  await save(page);
});

test('a duplicate rule is added and taken away, and only leads, contacts and accounts have them', async ({ page }) => {
  await open(page, '/builder/objects/Lead/duplicate-rules');
  await expect(page.getByRole('heading', { name: 'Rule 2: First Name and Last Name and Company' })).toBeVisible();
  await shot(page, 'duplicate-rules');
  await page.getByRole('button', { name: 'Add Rule' }).click();
  await page.getByRole('region', { name: 'Rule 4' }).getByRole('option', { name: 'City', exact: true }).click();
  await page.getByRole('region', { name: 'Rule 4' }).getByRole('button', { name: 'Move selection to The Same in Both' }).click();
  await expect(page.getByRole('heading', { name: 'Rule 4: City' })).toBeVisible();
  await save(page);
  await page.getByRole('button', { name: 'Remove rule 4' }).click();
  await save(page);
  await open(page, '/builder/objects/Opportunity');
  await expect(page.getByRole('link', { name: 'Object Automations' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Duplicate Rules' })).toHaveCount(0);
});

test('a list opens as its settings say, with their charts', async ({ page }) => {
  await open(page, '/builder/objects/Lead/list-settings');
  await shot(page, 'list-settings');
  await page.getByText('Kanban', { exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Chart 1: name' }).fill('Where they come from');
  await save(page);
  await open(page, '/sales/o/Lead/list?filterName=AllOpenLeads');
  await expect(page.locator('.dl-kanban')).toBeVisible();
  await page.getByRole('button', { name: 'Show charts' }).click();
  await expect(page.getByRole('combobox', { name: 'Select Chart' })).toHaveValue('Where they come from');
});

test('the values of a picklist ask before one is switched off that records still have', async ({ page }) => {
  await open(page, '/builder/objects/Lead/fields/Status?edit');
  await page.getByRole('button', { name: 'Deactivate Contacted' }).click();
  await expect(page.getByRole('dialog', { name: 'Deactivate "Contacted"' })).toBeVisible();
  await shot(page, 'deactivate-value');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
