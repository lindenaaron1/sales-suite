import { expect, programOf, settled, shot, test, type Locator, type Page } from '../support/test';
import { leadList, make, newLead, open } from './helpers';

// Changing records in the cells of a list, and what keeps them from being lost.

/** A list of one made-up lead, so that the first row is always the same one. */
async function listOfOne(page: Page, name: string): Promise<string> {
  const id = await newLead(page, name, { Company: name, Email: null });
  await open(page, await leadList(page, name, ['Name', 'Company', 'Email']));
  await expect(page.getByRole('heading', { name })).toBeVisible();
  return id;
}
async function type(page: Page, column: string, text: string): Promise<void> {
  const cell = page.getByRole('button', { name: `Edit ${column}: Item 1` });
  await cell.locator('xpath=ancestor::td').hover();
  await cell.click();
  await page.locator('.sf-cell-editor input').fill(text);
  await page.keyboard.press('Enter');
}
const bar = (page: Page): Locator => page.getByRole('region', { name: 'Unsaved changes' });

test('unsaved changes in a list are not lost without a question', async ({ page }) => {
  await listOfOne(page, 'Kept');
  const contacts = page.getByRole('navigation').getByRole('link', { name: 'Contacts', exact: true });
  // There and back, so that the browser's Forward button has somewhere to go.
  await contacts.click();
  await expect(page.getByRole('grid', { name: /Contacts/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Kept' })).toBeVisible();
  await type(page, 'Email', 'kept@example.com');
  await expect(bar(page)).toBeVisible();

  await contacts.click();
  const question = page.getByRole('dialog', { name: 'Editing item(s) in Kept' });
  await expect(question).toBeVisible();
  await shot(page, 'list-unsaved');
  await question.getByRole('button', { name: 'Stay on this List' }).click();
  await expect(question).toHaveCount(0);
  await expect(bar(page)).toBeVisible();
  await expect(page.locator('.sf-changed')).toContainText('kept@example.com');

  await page.evaluate(() => window.history.forward());
  await question.getByRole('button', { name: 'Stay on this List' }).click();
  await expect(page).toHaveURL(/filterName=Kept/);
  await expect(bar(page)).toBeVisible();

  await contacts.click();
  await question.getByRole('button', { name: 'Discard Changes' }).click();
  await expect(page).toHaveURL(/\/sales\/o\/Contact\//);
});

test('a refused row says why beside it and under the list, and goes once it is right', async ({ page }) => {
  await listOfOne(page, 'Refused');
  await type(page, 'Email', 'not an address');
  await bar(page).getByRole('button', { name: 'Save' }).click();
  await expect(bar(page)).toContainText('This could not be saved. Email: ');
  await expect(page.locator('.sf-row-error svg')).toHaveCSS('fill', 'rgb(234, 0, 30)');
  await page.locator('.sf-row-error').click();
  const why = page.getByRole('dialog', { name: 'This could not be saved.' });
  await expect(why).toContainText('Email: ');
  await shot(page, 'list-refused-row');
  await page.keyboard.press('Escape');
  await type(page, 'Email', 'right@example.com');
  await bar(page).getByRole('button', { name: 'Save' }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.locator('.sf-row-error')).toHaveCount(0);
});

test('the search of a list names the columns it does not look in, and finds a picklist value', async ({ page }) => {
  await make(page, 'Lead', { LastName: 'Sought', Company: 'Sought', Status: 'Contacted' });
  const body = { filterScope: 'Everything', columns: ['Name', 'Status', 'CreatedDate', 'Owner.Alias', 'NumberOfEmployees'], filters: [{ field: 'Company', operation: 'equals', value: 'Sought' }], booleanFilter: null };
  await programOf(page).call('POST', '/lists/Lead', { label: 'Sought', name: 'Sought', body });
  await open(page, '/sales/o/Lead/list?filterName=Sought');
  await expect(page.getByText(/Sorted by Name/)).toBeVisible();
  const box = page.getByRole('searchbox', { name: 'Search this list...' });
  await box.click();
  await expect(page.getByRole('tooltip')).toHaveText("Created Date, No. of Employees, and Owner Alias aren't searchable. Use filters or sort on these fields instead.");
  await shot(page, 'list-search-tip');
  await box.fill('contacted');
  await box.press('Enter');
  await settled(page);
  await expect(page.getByRole('row', { name: /Sought/ })).toHaveCount(1);
  await page.getByRole('row', { name: /Sought/ }).locator('label').first().click();
  await expect(page.getByText(/1 item selected/)).toBeVisible();
  await box.fill('nothing like it');
  await box.press('Enter');
  await expect(page.getByText('No items to display.')).toBeVisible();
  await expect(page.getByText(/item selected/), 'a row that left the list is no longer selected').toHaveCount(0);
  await expect(page.getByRole('main').getByText(/aren't searchable/)).toBeVisible();
});

test('a record page asks before typed changes are lost', async ({ page }) => {
  const id = await listOfOne(page, 'Page');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Contacts', exact: true }).click();
  await expect(page.getByRole('grid', { name: /Contacts/ }), 'nothing was typed yet').toBeVisible();
  await page.goBack();
  await settled(page);
  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Pat Example');
  await page.getByRole('navigation').getByRole('link', { name: 'Contacts', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText("What you changed here isn't saved yet.");
  await shot(page, 'record-unsaved');
});

test('words typed in a lookup without choosing a record stop the save', async ({ page }) => {
  await open(page, '/sales/o/Contact/list');
  await page.getByRole('group', { name: 'Contacts actions' }).getByRole('button', { name: 'New', exact: true }).click();
  const window = page.getByRole('dialog', { name: /New Contact/ });
  await window.getByLabel('Last Name').fill('Lookup');
  const account = window.getByRole('combobox', { name: /Account Name/ });
  await account.fill('no such account');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  const problem = window.getByText('Select an option from the picklist or remove the search term.');
  await expect(problem).toBeVisible();
  await shot(page, 'lookup-unchosen');
  await account.fill('');
  await expect(problem).toHaveCount(0);
});
