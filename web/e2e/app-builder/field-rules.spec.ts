import { inDatabase } from '../support/server';
import { expect, saveDesign, test, type Locator, type Page, shot } from '../support/test';
import { choose, onServer, open } from './helpers';

test.use({ own: true });

// Field Dependencies and lookup filters of an object.
const button = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true });

async function picklist(page: Page, label: string, values: readonly string[]): Promise<void> {
  await page.getByRole('radio', { name: 'Picklist', exact: true }).check();
  await button(page, 'Next').first().click();
  await page.getByRole('textbox', { name: 'Field Label' }).fill(label);
  await page.getByRole('textbox', { name: /values/i }).last().fill(values.join('\n'));
  await button(page, 'Next').first().click();
  await button(page, 'Save & New').first().click();
  await expect.poll(() => onServer(page, 'field', `Lead.${label.replace(/ /g, '_')}__c`)).not.toBeNull();
  await expect(page.getByRole('radio', { name: 'Picklist', exact: true })).toBeVisible();
}

test('a dependency is made in the matrix, tried in the preview, changed and deleted', async ({ page }) => {
  await open(page, '/objects/Lead/fields/new');
  await picklist(page, 'Trade', ['Bakery', 'Garage']);
  await picklist(page, 'Speciality', ['Bread', 'Cake', 'Brakes', 'Tyres']);
  await page.getByRole('navigation', { name: 'Lead pages' }).getByRole('link', { name: 'Fields & Relationships' }).click();
  await button(page, 'Field Dependencies').click();
  await expect(page.getByText('No dependencies defined.')).toBeVisible();
  await button(page, 'New').click();
  await button(page, 'Continue').click();
  await expect(page.getByText('Select a controlling field and a dependent field.')).toBeVisible();
  await choose(page, 'Controlling Field', 'Trade');
  await choose(page, 'Dependent Field', 'Speciality');
  await button(page, 'Continue').click();

  const cell = (value: string, column: string): Locator => page.getByRole('button', { name: new RegExp(`^${value} for ${column}`) });
  await cell('Bread', 'Bakery').click();
  await cell('Cake', 'Bakery').click({ modifiers: ['Shift'] });
  await button(page, 'Include Values').first().click();
  await expect(cell('Bread', 'Bakery')).toHaveAttribute('aria-pressed', 'true');
  await expect(cell('Cake', 'Bakery')).toHaveAttribute('aria-pressed', 'true');
  await expect(cell('Brakes', 'Bakery')).toHaveAttribute('aria-pressed', 'false');
  await cell('Brakes', 'Garage').dblclick();
  await cell('Tyres', 'Garage').focus();
  await page.keyboard.press('Enter');
  await expect(cell('Brakes', 'Garage')).toHaveAttribute('aria-pressed', 'true');
  await expect(cell('Tyres', 'Garage')).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'dependency-matrix');

  await button(page, 'Preview').first().click();
  const preview = page.getByRole('dialog', { name: 'Preview Field Dependency' });
  await expect(preview.getByRole('combobox', { name: 'Speciality' })).toBeDisabled();
  await choose(preview, 'Trade', 'Garage');
  await preview.getByRole('combobox', { name: 'Speciality' }).click();
  await expect(page.getByRole('option', { name: 'Brakes' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Bread' })).toHaveCount(0);
  await shot(page, 'dependency-preview');
  await page.getByRole('option', { name: 'Brakes' }).click();
  await button(preview, 'Close').last().click();

  await button(page, 'Save').first().click();
  await expect(page.getByRole('table', { name: 'Field Dependencies' }).getByRole('row', { name: /Trade.*Speciality/ })).toBeVisible();
  expect((await onServer(page, 'field', 'Lead.Speciality__c'))!.body['valueSet']).toMatchObject({
    controllingField: 'Trade__c', valueSettings: [{ controllingFieldValue: ['Bakery'], valueName: 'Bread' }, { controllingFieldValue: ['Bakery'], valueName: 'Cake' }, { controllingFieldValue: ['Garage'], valueName: 'Brakes' }, { controllingFieldValue: ['Garage'], valueName: 'Tyres' }],
  });

  await button(page, 'Edit Speciality').click();
  await cell('Cake', 'Bakery').click();
  await button(page, 'Exclude Values').first().click();
  await button(page, 'Save').first().click();
  await expect.poll(async () => JSON.stringify((await onServer(page, 'field', 'Lead.Speciality__c'))!.body)).not.toContain('"valueName":"Cake"}]');
  await button(page, 'Delete Speciality').click();
  await button(page.getByRole('dialog', { name: 'Delete Field Dependency' }), 'Delete').click();
  await expect(page.getByText('No dependencies defined.')).toBeVisible();
  const after = (await onServer(page, 'field', 'Lead.Speciality__c'))!.body['valueSet'] as Record<string, unknown>;
  expect(after['controllingField']).toBeUndefined();
  expect(after['valueSetDefinition']).toBeDefined();
});

test('a dependency on a field that is gone says so, and can only be deleted', async ({ page, program }) => {
  const valueSet = { restricted: true, valueSetDefinition: { sorted: false, value: [{ valueName: 'Bread', label: 'Bread', default: false }] }, controllingField: 'Gone__c', valueSettings: [{ controllingFieldValue: ['Bakery'], valueName: 'Bread' }] };
  const trade = { restricted: true, valueSetDefinition: { sorted: false, value: [{ valueName: 'Bakery', label: 'Bakery', default: false }] } };
  await saveDesign(program, 'field', 'Lead.Gone__c', 'Gone', { label: 'Gone', type: 'Picklist', valueSet: trade });
  await saveDesign(program, 'field', 'Lead.Orphan__c', 'Orphan', { label: 'Orphan', type: 'Picklist', valueSet });
  // The program itself refuses to take a field away that another one follows, so it is gone the hard way.
  await inDatabase(program.installation, "DELETE FROM crm_designs WHERE kind = 'field' AND name = 'Lead.Gone__c'");
  await program.stop();
  await program.run();
  await open(page, '/objects');
  await page.getByRole('link', { name: 'Lead', exact: true }).click();
  await page.getByRole('navigation', { name: 'Lead pages' }).getByRole('link', { name: 'Fields & Relationships' }).click();
  await button(page, 'Field Dependencies').click();
  await expect(page.getByRole('row', { name: /Gone__c \(no longer there\).*Orphan/ })).toBeVisible();
  await expect(button(page, 'Edit Orphan')).toHaveCount(0);
  await expect(button(page, 'Delete Orphan')).toBeVisible();
  await page.getByRole('link', { name: 'Orphan', exact: true }).click();
  await expect(page.getByText('This dependency can only be deleted.')).toBeVisible();
  await expect(button(page, 'Save')).toHaveCount(0);
  await button(page, 'Delete').click();
  await button(page.getByRole('dialog', { name: 'Delete Field Dependency' }), 'Delete').click();
  await expect(page.getByText('No dependencies defined.')).toBeVisible();
  expect((await onServer(page, 'field', 'Lead.Orphan__c'))!.body['valueSet']).not.toHaveProperty('controllingField');
});

test('a lookup gets a filter in the wizard, and the filter is changed on the Edit page', async ({ page }) => {
  await open(page, '/objects/Opportunity/fields/new');
  await page.getByRole('radio', { name: 'Lookup Relationship', exact: true }).check();
  await button(page, 'Next').first().click();
  await choose(page, 'Related To', 'Contact');
  await button(page, 'Next').first().click();
  await page.getByRole('textbox', { name: 'Field Label' }).fill('Main Contact');
  await button(page, 'Show Filter Settings').click();
  await button(page, 'Next').first().click();
  await expect(page.getByText('Every criterion needs a field.')).toBeVisible();
  const first = page.getByRole('group', { name: 'Criterion 1' });
  await choose(first, 'Field', 'Account Name');
  await choose(first, 'Value/Field', 'Field');
  await choose(first, 'Compare With', 'Opportunity: Account Name');
  await page.getByRole('textbox', { name: /display this error message/ }).fill('Choose a contact of this account.');
  await page.getByRole('textbox', { name: 'Lookup Window Text' }).fill('Contacts of the account.');
  await shot(page, 'lookup-filter');
  await button(page, 'Next').first().click();
  await button(page, 'Next').first().click();
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'field', 'Opportunity.Main_Contact__c'))?.body['lookupFilter']).toEqual({
    active: true, isOptional: false, errorMessage: 'Choose a contact of this account.', infoMessage: 'Contacts of the account.', filterItems: [{ field: 'Contact.AccountId', operation: 'equals', valueField: '$Source.AccountId' }],
  });

  await page.getByRole('link', { name: 'Main Contact', exact: true }).click();
  await expect(page.getByText('Contact: Account Name equals Opportunity: Account Name')).toBeVisible();
  await shot(page, 'lookup-filter-facts');
  await button(page, 'Edit').click();
  await page.getByText(/^Optional\. Another record can/).click();
  await expect(page.getByRole('radio', { name: /^Optional\./ })).toBeChecked();
  await expect(page.getByRole('textbox', { name: /display this error message/ })).toHaveCount(0);
  await button(page, 'Add Row').click();
  const second = page.getByRole('group', { name: 'Criterion 2' });
  await choose(second, 'Field', 'Title');
  await second.getByRole('textbox', { name: 'Value' }).fill('Owner');
  await button(page, 'Add Filter Logic...').click();
  await page.getByRole('textbox', { name: 'Filter Logic' }).fill('1 OR 2');
  await button(page, 'Add Row').click();
  const third = page.getByRole('group', { name: 'Criterion 3' });
  await choose(third, 'Field', 'Title');
  await expect(page.getByRole('textbox', { name: 'Filter Logic' })).toHaveValue('1 OR 2');
  await button(page, 'Save').first().click();
  await expect(page.getByText('Filter 3 is not used in the filter logic.')).toBeVisible();
  await button(page, 'Delete criterion 3').click();
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'field', 'Opportunity.Main_Contact__c'))?.body['lookupFilter']).toMatchObject({ isOptional: true, booleanFilter: '1 OR 2', filterItems: [{ valueField: '$Source.AccountId' }, { field: 'Contact.Title', operation: 'equals', value: 'Owner' }] });
  await button(page, 'Edit').click();
  await button(page, 'Clear Filter Criteria').click();
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'field', 'Opportunity.Main_Contact__c'))?.body['lookupFilter']).toBeUndefined();
});
