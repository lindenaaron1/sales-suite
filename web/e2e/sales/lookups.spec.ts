import { expect, settled, shot, test, type Locator, type Page, type Program } from '../support/test';
import { make as create, open, row } from './helpers';

// "+ New" and "Show more results" in a lookup box, a lookup filter and picklists that depend on another field, in a small
// app of its own (shops and orders).
const SHOP = 'Test_Shop__c';
const ORDER = 'Test_Order__c';
const [shop, order] = ['Shop of the tests', 'Order of the tests'];
const read = async (page: Page, object: string, id: string) => (await row(page, object, id)).values;
const list = async (program: Program, label: string, body: object): Promise<string> => {
  await program.call('POST', `/lists/${ORDER}`, { label, name: label, body: { filterScope: 'Everything', booleanFilter: null, ...body } });
  return `/sales/o/${ORDER}/list?filterName=${label}`;
};
const choices = (values: readonly string[]) => ({ restricted: true, valueSetDefinition: { sorted: false, value: values.map((v) => ({ fullName: v, label: v, default: false })) } });

async function prepare(program: Program): Promise<void> {
  if ((await program.ask('GET', `/objects/${ORDER}/describe`)).status < 400) return;
  const object = (name: string, label: string) => program.call('POST', '/builder/objects', { name, label, pluralLabel: `${label.split(' ')[0]}s of the tests`, nameField: { type: 'Text', label: `${label.split(' ')[0]} Name` } });
  const field = async (of: string, name: string, label: string, body: object): Promise<void> => {
    const { layout } = await program.call<{ layout: { name: string } }>('GET', `/objects/${of}/layout`);
    await program.call('POST', `/builder/fields/${of}`, { name, label, body: { label, ...body }, addToLayouts: [layout.name] });
  };
  const lookup = (to: string, relationshipName: string) => ({ type: 'Lookup', referenceTo: [to], relationshipName, deleteConstraint: 'SetNull' });
  await object(SHOP, shop);
  await field(SHOP, 'Street__c', 'Street', { type: 'Text', length: 80 });
  await field(SHOP, 'Trade__c', 'Trade', { type: 'Picklist', valueSet: choices(['Bakery', 'Garage']) });
  await field(SHOP, 'Opened__c', 'Opened', { type: 'Date' });
  await field(SHOP, 'Parent__c', 'Parent Shop', lookup(SHOP, 'Branches'));
  await object(ORDER, order);
  await field(ORDER, 'Note__c', 'Note', { type: 'Text', length: 80 });
  await field(ORDER, 'Shop__c', 'Shop', lookup(SHOP, 'Orders'));
  await field(ORDER, 'Street__c', 'Street Wanted', { type: 'Text', length: 80 });
  await field(ORDER, 'Nearby__c', 'Nearby Shop', { ...lookup(SHOP, 'Nearby_Orders'), lookupFilter: { active: true, isOptional: false, errorMessage: 'Choose a shop in the wanted street.', infoMessage: 'Only shops in the wanted street.', filterItems: [{ field: `${SHOP}.Street__c`, operation: 'equals', valueField: '$Source.Street__c' }] } });
  await field(ORDER, 'State__c', 'State', { type: 'Picklist', valueSet: choices(['Oregon', 'Ohio', 'Utah']) });
  await field(ORDER, 'City__c', 'City', { type: 'Picklist', required: true, valueSet: { ...choices(['Salem', 'Eugene', 'Dayton']), controllingField: 'State__c', valueSettings: [{ controllingFieldValue: ['Oregon'], valueName: 'Salem' }, { controllingFieldValue: ['Oregon'], valueName: 'Eugene' }, { controllingFieldValue: ['Ohio'], valueName: 'Dayton' }] } });
  for (const [name, street] of [['Elm Bakery', 'Elm Street'], ['Elm Garage', 'Elm Street'], ['Oak Bakery', 'Oak Street']] as const) await program.call('POST', `/records/${SHOP}`, { values: { Name: name, Street__c: street } });
}
test.beforeEach(({ program }) => prepare(program));

const newOrder = async (page: Page): Promise<Locator> => {
  await open(page, `/sales/o/${ORDER}/list`);
  await page.getByRole('button', { name: 'New', exact: true }).first().click();
  const window = page.getByRole('dialog', { name: `New ${order}` });
  await expect(window.getByLabel('Order Name')).toBeVisible();
  return window;
};
const lookup = (window: Locator, name: string): Locator => window.getByRole('combobox', { name, exact: true });
/** City is required, and its star comes and goes with the values there are to choose from. */
const CITY = /^(\*\s*)?City$/;

test('a new shop is made from the order that is being written, and is chosen there', async ({ page }) => {
  const window = await newOrder(page);
  await window.getByLabel('Order Name').fill('Ten loaves');
  await window.getByLabel('Note').fill('Typed before');
  await lookup(window, 'Shop').fill('Pine Bakery');
  await page.getByRole('option', { name: `New ${shop}` }).click();
  const top = page.getByRole('dialog', { name: `New ${shop}` });
  await expect(top.getByLabel('Shop Name')).toBeFocused();
  await expect(top.getByRole('button', { name: 'Save & New' })).toHaveCount(0);
  await shot(page, 'lookup-new-on-top');

  // Escape closes the window on top only.
  await page.keyboard.press('Escape');
  await expect(top).toHaveCount(0);
  await expect(window.getByLabel('Note')).toHaveValue('Typed before');

  await lookup(window, 'Shop').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  await top.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(top.getByText('Complete this field.')).toBeVisible();
  await expect(top.getByLabel('Shop Name')).toBeFocused();
  await expect(window.getByText('Complete this field.')).toHaveCount(0);
  await top.getByLabel('Shop Name').fill('Pine Bakery');
  // Enter in the window on top must not save the one below.
  await page.keyboard.press('Enter');
  await expect(top).toBeVisible();
  await top.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(top).toHaveCount(0);
  await expect(window.getByTitle('Pine Bakery')).toBeVisible();
  await expect(window.getByLabel('Order Name')).toHaveValue('Ten loaves');
  await shot(page, 'lookup-new-chosen');
  await window.getByLabel('State', { exact: true }).click();
  await page.getByRole('option', { name: 'Utah' }).click();
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/sales/r/${ORDER}/`));
  await settled(page);
  await expect(page.getByRole('main').getByRole('link', { name: 'Pine Bakery' }).first()).toBeVisible();
});

test('the same on a record page that is being edited and in a cell of a list', async ({ page, program }) => {
  const id = await create(page, ORDER, { Name: 'Edited order', State__c: 'Utah', City__c: null, Note__c: null, Shop__c: null });
  await open(page, `/sales/r/${ORDER}/${id}/view`);
  await page.getByRole('button', { name: 'Edit Note' }).click();
  await page.getByRole('main').getByLabel('Note').fill('Typed on the page');
  await lookup(page.getByRole('main'), 'Shop').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  const top = page.getByRole('dialog', { name: `New ${shop}` });
  await top.getByLabel('Shop Name').fill('Page Bakery');
  await top.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(top).toHaveCount(0);
  await expect(page.getByRole('main').getByLabel('Note')).toHaveValue('Typed on the page');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await read(page, ORDER, id))['Note__c']).toBe('Typed on the page');
  expect((await read(page, ORDER, id))['Shop__c']).not.toBeNull();

  await open(page, await list(program, 'Cells', { columns: ['Name', 'Shop__c', 'State__c', 'City__c'], filters: [{ field: 'Name', operation: 'equals', value: 'Edited order' }] }));
  await page.getByRole('button', { name: 'Edit Shop: Item 1' }).click({ force: true });
  await page.locator('.sf-cell-editor').getByRole('button', { name: /Clear Shop/ }).click();
  await page.locator('.sf-cell-editor').getByRole('combobox').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  await top.getByLabel('Shop Name').fill('Cell Bakery');
  await top.getByLabel('Street').click();
  await top.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(top).toHaveCount(0);
  await page.getByRole('gridcell', { name: /^Edited order/ }).click();
  await page.getByRole('region', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Unsaved changes' })).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Edited order/ })).toContainText('Cell Bakery');
});

/** What lies in the middle of the screen, from the top down: windows, the grey behind them, and small windows of a cell. */
const layers = (page: Page): Promise<readonly string[]> => page.evaluate(() => {
  const found = document.elementsFromPoint(window.innerWidth / 2, window.innerHeight / 2).flatMap((e) => e.closest('.sf-modal, .sf-backdrop') ?? []);
  return [...new Set(found)].map((e) => (e.matches('.sf-modal') ? e.querySelector('h1, h2')?.textContent ?? '' : 'grey'));
});

test('a window that is opened from the cell of several rows lies above it, and its own lists above the window', async ({ page, program }) => {
  const ids = [];
  for (const name of ['Pair one', 'Pair two']) ids.push(await create(page, ORDER, { Name: name, State__c: 'Utah', City__c: null, Shop__c: null }));
  await open(page, await list(program, 'Pairs', { columns: ['Name', 'Shop__c'], filters: [{ field: 'Name', operation: 'startsWith', value: 'Pair' }] }));
  await page.locator('th.sf-td-tick .slds-checkbox_faux').click();
  await page.getByRole('button', { name: 'Edit Shop: Item 1' }).locator('xpath=ancestor::td').dblclick({ position: { x: 20, y: 10 } });
  const cell = page.getByRole('dialog', { name: 'Edit Shop' });
  await expect(cell.getByText('Update 2 selected items')).toBeVisible();
  await lookup(cell, 'Shop').fill('bakery');
  await page.getByRole('option', { name: 'Show more results for "bakery"' }).click();
  const all = page.getByRole('dialog', { name: 'Advanced Search' });
  await expect(all.getByRole('radio').first()).toBeVisible();
  await shot(page, 'lookup-window-over-cell');
  await all.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(all).toHaveCount(0);
  await expect(lookup(cell, 'Shop'), 'what was typed is still there').toHaveValue('bakery');

  await lookup(cell, 'Shop').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  const top = page.getByRole('dialog', { name: `New ${shop}` });
  await top.getByLabel('Shop Name').fill('Pair Bakery');
  await top.getByLabel('Trade').click();
  await page.getByRole('option', { name: 'Garage' }).click();
  await top.getByLabel('Opened').click();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(top.getByLabel('Opened')).not.toHaveValue('');
  await top.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(top).toHaveCount(0);
  await expect(cell.getByTitle('Pair Bakery')).toBeVisible();
  await cell.getByText('Update 2 selected items').click();
  await cell.getByRole('button', { name: 'Apply' }).click();
  await page.getByRole('region', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Unsaved changes' })).toHaveCount(0);
  const [first, second] = await Promise.all(ids.map((id) => read(page, ORDER, id)));
  expect(first!['Shop__c']).not.toBeNull();
  expect(second!['Shop__c']).toBe(first!['Shop__c']);
});

test('a third window dims the second, as the second dims the first', async ({ page }) => {
  const window = await newOrder(page);
  await lookup(window, 'Shop').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  const shops = page.getByRole('dialog', { name: `New ${shop}` });
  await lookup(shops, 'Parent Shop').click();
  await page.getByRole('option', { name: `New ${shop}` }).click();
  await expect(shops).toHaveCount(2);
  await shot(page, 'three-windows');
  expect(await layers(page)).toEqual([`New ${shop}`, 'grey', `New ${shop}`, 'grey', `New ${order}`, 'grey']);
});

test('a cell that changes the state empties a city that does not fit it', async ({ page, program }) => {
  const id = await create(page, ORDER, { Name: 'Moved order', State__c: 'Ohio', City__c: 'Dayton' });
  await open(page, await list(program, 'Moved', { columns: ['Name', 'State__c'], filters: [{ field: 'Name', operation: 'equals', value: 'Moved order' }] }));
  await page.getByRole('button', { name: 'Edit State: Item 1' }).click({ force: true });
  await page.locator('.sf-cell-editor').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Utah' }).click();
  await page.getByRole('gridcell', { name: /^Moved order/ }).click();
  await page.getByRole('region', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name: 'Unsaved changes' })).toHaveCount(0);
  expect(await read(page, ORDER, id)).toMatchObject({ State__c: 'Utah', City__c: null });
});

test('Show more results opens a table of what fits, and the filter of the lookup counts everywhere', async ({ page, errors }) => {
  const window = await newOrder(page);
  await window.getByLabel('Order Name').fill('Filtered');
  await window.getByLabel('Street Wanted').fill('Elm Street');
  await lookup(window, 'Nearby Shop').fill('bakery');
  await expect(page.getByRole('option', { name: 'Elm Bakery' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Oak Bakery' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Show more results for "bakery"' }).click();
  const all = page.getByRole('dialog', { name: 'Advanced Search' });
  await expect(all.getByText('Only shops in the wanted street.')).toBeVisible();
  await expect(all.getByText('1 Result', { exact: true })).toBeVisible();
  await expect(all.getByRole('button', { name: 'Select', exact: true })).toBeDisabled();
  await all.getByRole('searchbox').fill('');
  await all.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(all.getByText('2 Results')).toBeVisible();
  await all.getByRole('radio', { name: 'Select Elm Garage' }).check();
  await shot(page, 'lookup-window');
  await all.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(all).toHaveCount(0);
  await expect(window.getByTitle('Elm Garage')).toBeVisible();

  // The street changes afterwards: the server holds to the filter.
  await window.getByLabel('Street Wanted').fill('Oak Street');
  await window.getByLabel('State', { exact: true }).click();
  await page.getByRole('option', { name: 'Utah' }).click();
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByText('Choose a shop in the wanted street.')).toBeVisible();
  await shot(page, 'lookup-filter-refused');
  expect(errors.splice(0)).toEqual([expect.stringContaining('400')]);
});

test('a picklist waits for the field it depends on, and loses a value that no longer fits', async ({ page }) => {
  const window = await newOrder(page);
  const [state, city] = [window.getByLabel('State', { exact: true }), window.getByLabel(CITY)];
  await expect(city).toBeDisabled();
  await window.getByLabel('Order Name').fill('Dependent');
  await state.click();
  await page.getByRole('option', { name: 'Oregon' }).click();
  await expect(city).toBeEnabled();
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByText('Complete this field.')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'This could not be saved.' })).toHaveCount(0);
  await city.click();
  await expect(page.getByRole('option', { name: 'Eugene' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Dayton' })).toHaveCount(0);
  await shot(page, 'dependent-picklist');
  await page.getByRole('option', { name: 'Eugene' }).click();
  await state.click();
  await page.getByRole('option', { name: 'Ohio' }).click();
  await expect(city).toHaveValue('');
  await city.click();
  await page.getByRole('option', { name: 'Dayton' }).click();
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/sales/r/${ORDER}/`));
  await settled(page);

  // On the record's own page; Utah has no city, so the required City may stay empty.
  await page.getByRole('button', { name: 'Edit State', exact: true }).click();
  await page.getByRole('main').getByLabel('State', { exact: true }).click();
  await page.getByRole('option', { name: 'Utah' }).click();
  await expect(page.getByRole('main').getByLabel(CITY)).toBeDisabled();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit State', exact: true })).toBeVisible();
  const id = /\/r\/[^/]+\/([^/]+)/.exec(page.url())![1]!;
  expect(await read(page, ORDER, id)).toMatchObject({ State__c: 'Utah', City__c: null });
});
