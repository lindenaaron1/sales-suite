import { expect, shot, test } from '../support/test';
import { changed, find, make, open, save, set, text, type PageBody } from './helpers';

// Tabs, Home and related lists: what is changed in the App Builder is what Sales shows.
test.use({ own: true });

test('a tab gets another name, and the calendar opens on another view', async ({ page }) => {
  await open(page, '/builder/apps');
  await page.getByRole('link', { name: 'Calendar', exact: true }).click();
  await page.getByRole('textbox', { name: 'Tab Label' }).fill('Agenda');
  await page.getByRole('combobox', { name: 'Opens on' }).click();
  await page.getByRole('option', { name: 'Month', exact: true }).click();
  await shot(page, 'tab-editor');
  await save(page);
  await open(page, '/sales/o/Event/home');
  await expect(page.getByRole('link', { name: /Agenda/ }).first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Dates' }).getByRole('button', { name: 'Next Month' })).toBeVisible();
});

test('a related list goes by the name the layout gives it', async ({ page }) => {
  interface Layout { relatedLists: { relatedList: string }[] }
  await changed<Layout>(page, 'layout', 'Campaign.Campaign Layout', (body) => Object.assign(body.relatedLists.find((r) => r.relatedList === 'CampaignMember.CampaignId')!, { label: 'Who got it', manage: { fields: ['Name', 'Status'] } }));
  await open(page, `/sales/r/Campaign/${await find(page, 'Campaign', 'Spring Newsletter')}/view`);
  await page.getByRole('tab', { name: 'Related' }).click();
  const card = page.locator('.dl-related', { hasText: 'Who got it' }).first();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Show more actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Manage Campaign Members' }).click();
  const window = page.getByRole('dialog', { name: 'Manage Campaign Members' });
  await expect(window.getByRole('columnheader', { name: 'Status' })).toBeVisible();
  await expect(window.getByRole('columnheader', { name: 'Email' })).toHaveCount(0);
  await shot(page, 'manage-members');
});

test('the columns for picking records and the matches of a conversion are settings', async ({ page }) => {
  await make(page, 'Account', { Name: 'Sample Orchard', BillingCity: 'Springfield', Website: 'https://orchard.example.com' });
  const lead = await make(page, 'Lead', { FirstName: 'Pat', LastName: 'Sample', Company: 'Sample Orchard', City: 'Springfield', Phone: '555-0171', State: 'Oregon' });
  await changed<{ pickColumns: string[] }>(page, 'setting', 'List_Settings_Lead', (body) => { body.pickColumns = ['Name', 'State']; });
  await changed<{ matches: string[] }>(page, 'setting', 'Lead_Conversion', (body) => { body.matches = ['Account.Website']; });
  await open(page, `/sales/r/Campaign/${await find(page, 'Campaign', 'Spring Newsletter')}/view`);
  await page.getByRole('tab', { name: 'Related' }).click();
  await page.getByRole('button', { name: 'Add Leads' }).first().click();
  const window = page.getByRole('dialog', { name: 'Add Leads' });
  await expect(window.getByRole('columnheader', { name: /State/ })).toBeVisible();
  await expect(window.getByRole('columnheader', { name: 'Company' })).toHaveCount(0);
  await shot(page, 'add-leads');
  await open(page, `/sales/o/Lead/convert?id=${lead}`);
  await expect(page.getByText('orchard.example.com').first()).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Springfield')).toHaveCount(0);
  await shot(page, 'convert-matches');
});

test('Home says what its components say', async ({ page }) => {
  await changed<PageBody>(page, 'page', 'Sales_Home', (body) => {
    set(body, 'home:recentRecordContainer', text('title', 'Seen last'), text('rowsToDisplay', '2'));
    set(body, 'home:taskContainer', text('title', 'My day'), text('startList', 'all'), text('allLabel', 'Everything open'));
  });
  await open(page, '/sales/page/home');
  await expect(page.getByRole('heading', { name: 'Seen last' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'My day' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Show tasks' })).toHaveValue('all');
  await expect(page.getByRole('combobox', { name: 'Show tasks' }).locator('option', { hasText: 'Everything open' })).toHaveCount(1);
  await shot(page, 'home-settings');
});
