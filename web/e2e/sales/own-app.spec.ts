import { expect, saveDesign, settled, shot, test, type Program } from '../support/test';
import { open } from './helpers';

// An app made in the App Builder at its own address, with its own bar at the foot of the page.
const OBJECT = 'Crate__c';
const APP = 'Yard';
const property = (name: string, value: string) => ({ name, type: 'decorator', value });
const item = (componentName: string, label: string, own: readonly object[] = []) => ({
  componentInstance: { componentName, identifier: label.replace(/\W/g, '_'), componentInstanceProperties: [property('label', label), property('icon', 'apps'), property('width', '480'), property('height', '480'), property('eager', 'false'), ...own] },
});

async function prepare(program: Program): Promise<void> {
  if ((await program.ask('GET', `/builder/designs/app/${APP}`)).status < 400) return;
  await program.call('POST', '/builder/objects', { name: OBJECT, label: 'Crate', pluralLabel: 'Crates', nameField: { type: 'Text', label: 'Crate Name' } });
  await saveDesign(program, 'listView', `${OBJECT}.Every`, 'Every Crate', { label: 'Every Crate', columns: ['Name'], filters: [], filterScope: 'Everything' });
  await saveDesign(program, 'page', `${APP}_Bar`, 'Yard bar', {
    masterLabel: 'Yard bar', type: 'UtilityBar', template: { name: 'one:utilityBarTemplateDesktop', properties: [{ name: 'isLeftAligned', value: 'true' }] },
    flexiPageRegions: [{ name: 'utilityItems', type: 'Region', itemInstances: [
      item('flexipage:recentItems', 'Recent Crates', [{ name: 'entityNames', valueList: { valueListItems: [{ value: OBJECT }, { value: 'Lead' }] } }, { name: 'pageSize', value: '5' }]),
      item('notes:notesUtilityItem', 'Notes'), item('flexipage:filterListCard', 'All Crates', [{ name: 'entityName', value: OBJECT }, { name: 'filterName', value: `${OBJECT}.Every` }]),
    ] }],
  });
  await saveDesign(program, 'app', APP, 'Yard', { label: 'Yard', tabs: ['standard-home', OBJECT], utilityBar: `${APP}_Bar`, emptyHome: true });
  await program.call('POST', `/records/${OBJECT}`, { values: { Name: 'Blue crate' } });
}
test.beforeEach(({ program }) => prepare(program));

test('it opens under its own name, starts with an empty home page and stays at its own address', async ({ page }) => {
  await open(page, `/apps/${APP}`);
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}/`));
  await expect(page).toHaveTitle(/ \| Sales Suite$/);
  await expect(page.getByText('Recent Records', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/preview/i)).toHaveCount(0);
  await page.getByRole('link', { name: 'Crates' }).first().click();
  await settled(page);
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}/o/${OBJECT}/`));
  // The address below Sales leads to the app's own.
  await page.goto(`/sales/app/${APP}`);
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}(/|$)`));
});

test('going from a list to a record and back does not read the frame of the program again', async ({ page }) => {
  const asked: string[] = [];
  await open(page, `/apps/${APP}/o/${OBJECT}/list?filterName=Every`);
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/crm/session') asked.push(request.url()); });
  await page.getByRole('link', { name: 'Blue crate' }).click();
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}/r/${OBJECT}/`));
  await settled(page);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}/o/${OBJECT}/list`));
  await settled(page);
  await expect(page.getByRole('link', { name: 'Blue crate' })).toBeVisible();
  expect(asked).toEqual([]);
});

test('its bar shows a list view, the records opened last and the notes', async ({ page, program }) => {
  const create = async (object: string, values: object) => (await program.call<{ id: string }>('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
  await program.call('GET', `/pages/record/${OBJECT}/${await create(OBJECT, { Name: 'Red crate' })}`);
  await program.call('GET', `/pages/record/Lead/${await create('Lead', { LastName: 'Boxer', Company: 'Boxes' })}`);
  await open(page, `/apps/${APP}`);
  const bar = page.locator('.sf-utility-bar');
  await expect(bar.getByRole('listitem').locator('.slds-utility-bar__text')).toHaveText(['Recent Crates', 'Notes', 'All Crates']);

  await bar.getByRole('button', { name: 'All Crates' }).click();
  const list = page.getByRole('dialog', { name: 'All Crates' });
  await list.getByRole('link', { name: 'Blue crate' }).click();
  await settled(page);
  await expect(page).toHaveURL(new RegExp(`/apps/${APP}/r/${OBJECT}/`));

  await bar.getByRole('button', { name: 'Recent Crates' }).click();
  const recent = page.getByRole('dialog', { name: 'Recent Crates' });
  await expect(recent.getByRole('link', { name: 'Blue crate' })).toBeVisible();
  const names = (await recent.getByRole('link').allTextContents()).map((text) => ['Blue crate', 'Boxer', 'Red crate'].find((name) => text.includes(name))).filter(Boolean);
  expect(names).toEqual(['Blue crate', 'Boxer', 'Red crate']);
  await shot(page, 'own-app-recent');

  await bar.getByRole('button', { name: 'Notes' }).click();
  const notes = page.getByRole('dialog', { name: 'Notes' });
  await notes.getByRole('button', { name: 'New', exact: true }).click();
  await notes.getByRole('textbox', { name: 'Title' }).fill('Yard note');
  await expect(notes.getByText('Saved', { exact: true })).toBeVisible();
  await shot(page, 'own-app-notes');
  await notes.getByRole('button', { name: 'Back to Notes' }).click();
  await expect(notes.getByRole('button', { name: 'Yard note' })).toBeVisible();
});
