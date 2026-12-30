import { expect, onServer, saveDesign, settled, shot, test, type Page, type Program } from '../support/test';
import { open } from './helpers';

// The apps made in the App Builder in Sales Suite itself: the strip at the left, their address, and their deletion.
const PARCEL = 'Parcel__c';
const PALLET = 'Pallet__c';
const strip = (page: Page) => page.getByRole('navigation', { name: 'Apps', exact: true });

async function addApps(program: Program): Promise<void> {
  for (const [name, label] of [[PARCEL, 'Parcel'], [PALLET, 'Pallet']] as const) {
    await program.call('POST', '/builder/objects', { name, label, pluralLabel: `${label}s`, nameField: { type: 'Text', label: `${label} Name` } });
  }
  await saveDesign(program, 'listView', `${PARCEL}.Every`, 'Every Parcel', { label: 'Every Parcel', columns: ['Name'], filters: [], filterScope: 'Everything' });
  await saveDesign(program, 'app', 'Depot', 'Depot', { label: 'Depot', description: 'Made-up parcels', tabs: ['standard-home', PARCEL, PALLET], emptyHome: true });
  await saveDesign(program, 'app', 'Annex', 'Annex', { label: 'Annex', tabs: ['standard-home', PALLET], emptyHome: true, icon: 'utility:company', color: '#396547' });
  await program.call('POST', `/records/${PARCEL}`, { values: { Name: 'Brown parcel' } });
}
test.use({ own: true });
test.beforeEach(({ program }) => addApps(program));

test('the tab of an object of one\'s own gets a description in the Builder', async ({ page }) => {
  await open(page, `/builder/apps/tab/${PARCEL}`);
  await expect(page.getByLabel('Tab Label')).toHaveValue('Parcels');
  await page.getByLabel('Description').fill('Everything that came by post');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => (await onServer(page, 'tab', PARCEL))!.body['description']).toBe('Everything that came by post');
});

test('its icon in the strip opens it at an address that holds after a reload and with Back, and shows where one is', async ({ page }) => {
  await open(page, '/sales');
  await expect(strip(page).getByRole('link')).toHaveText([/App Builder$/, /Sales$/, /Annex$/, /Depot$/]);
  await strip(page).getByRole('link', { name: 'Depot' }).click();
  await settled(page);
  await expect(page).toHaveURL(/\/apps\/Depot(\/|$)/);
  await expect(strip(page).getByRole('link', { name: 'Depot' })).toHaveAttribute('aria-current', 'true');
  await expect(strip(page).locator('[aria-current]')).toHaveCount(1);
  await shot(page, 'own-app-home');

  await open(page, `/apps/Depot/o/${PARCEL}/list?filterName=Every`);
  await expect(page.getByRole('link', { name: 'Brown parcel' })).toBeVisible();
  await page.reload();
  await settled(page);
  await shot(page, 'own-app-list');
  await page.getByRole('link', { name: 'Brown parcel' }).click();
  await expect(page).toHaveURL(new RegExp(`/apps/Depot/r/${PARCEL}/`));
  await settled(page);
  await page.reload();
  await settled(page);
  await expect(page.getByRole('heading', { name: 'Brown parcel' })).toBeVisible();
  await expect(page.getByText('Created By', { exact: true })).toBeVisible();
  await shot(page, 'own-app-record');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/apps/Depot/o/${PARCEL}/list`));

  await strip(page).getByRole('link', { name: 'Sales', exact: true }).click();
  await settled(page);
  await expect(page).toHaveURL(/\/sales/);
  await expect(strip(page).getByRole('link', { name: 'Sales', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(strip(page).locator('[aria-current]')).toHaveCount(1);
});

test('the strip follows the name, icon and color of an app at once, also those of Sales', async ({ page, program }) => {
  await open(page, '/builder/apps');
  const mark = (name: string) => strip(page).getByRole('link', { name }).locator('.sf-rail-icon');
  await expect(mark('Depot')).toHaveText('De');
  await expect(mark('Annex')).toHaveCSS('background-color', 'rgb(57, 101, 71)');
  await expect(mark('Annex').locator('svg')).toBeVisible();
  const { body } = (await onServer(page, 'app', 'Sales'))!;
  await saveDesign(program, 'app', 'Sales', 'Selling', { ...body, label: 'Selling', color: '#BA0517' });
  await expect(mark('Selling')).toHaveCSS('background-color', 'rgb(186, 5, 23)');
  await saveDesign(program, 'app', 'Depot', 'Fleet and Tools', { ...(await onServer(page, 'app', 'Depot'))!.body, label: 'Fleet and Tools' });
  await expect(mark('Fleet and Tools')).toHaveText('FT');
});

test('it is deleted with what was made only for it, after something was taken out of another app, and leaves the strip', async ({ page, program }) => {
  await open(page, '/builder/apps');
  await expect(strip(page).getByRole('link', { name: 'App Builder' })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('row').filter({ hasText: 'Depot' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const window = page.getByRole('dialog', { name: 'Delete App' });
  await expect(window.getByRole('checkbox', { name: 'Parcel', exact: true })).toBeChecked();
  await window.getByRole('button', { name: 'Remove it from Annex' }).click();
  const pallet = window.getByRole('checkbox', { name: 'Pallet', exact: true });
  await expect(pallet).toBeVisible();
  await expect(pallet).not.toBeChecked();
  await shot(page, 'delete-app');
  await window.getByText(/^Yes, I want to delete the app and what is ticked/).click();
  await window.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(window).toHaveCount(0);
  await expect(strip(page).getByRole('link', { name: 'Depot' })).toHaveCount(0);
  await expect(strip(page).getByRole('link', { name: 'Annex' })).toBeVisible();
  const names = (await program.call<{ name: string }[]>('GET', '/builder/designs?kind=object')).map((d) => d.name);
  expect([names.includes(PARCEL), names.includes(PALLET)]).toEqual([false, true]);
  expect((await onServer(page, 'app', 'Annex'))!.body['tabs']).toEqual(['standard-home']);
});

test('an app without a Home says so and shows the way to make one', async ({ page }) => {
  await open(page, '/apps/Depot');
  await expect(page.getByText('This app has no Home page yet')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Make one in the App Builder' })).toHaveAttribute('href', '/builder/pages');
});
