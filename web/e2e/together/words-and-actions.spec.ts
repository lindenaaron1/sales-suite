import { expect, shot, test, type Page } from '../support/test';
import { find, open, save } from './helpers';

// The words, the "+" menu and the activity windows of Sales follow what a person changes in the App Builder.
test.use({ own: true });
const setText = async (page: Page, name: string, value: string): Promise<void> => {
  await open(page, `/builder/texts/text/${name}`);
  await page.getByLabel('Text', { exact: true }).fill(value);
  await save(page);
};
const plus = async (page: Page): Promise<readonly string[]> => {
  await page.getByRole('button', { name: 'Global Actions' }).click();
  return page.getByRole('menuitem').allInnerTexts();
};

test('a button gets another name, and a task other subjects, on the page "Texts"', async ({ page }) => {
  await open(page, '/builder/texts');
  await shot(page, 'texts');
  await setText(page, 'Subjects_Task', 'Call\nVisit the office');
  await shot(page, 'texts-subjects');
  await setText(page, 'Button_Clone', 'Copy');
  await open(page, '/sales/o/Lead/list');
  expect(await plus(page)).toEqual(['New Event', 'New Task', 'New Contact', 'Log a Call', 'New Opportunity', 'Email']);
  await page.getByRole('menuitem', { name: 'New Task' }).click();
  await page.getByRole('combobox', { name: 'Subject' }).click();
  await expect(page.getByRole('option')).toHaveText(['Call', 'Visit the office']);
  await shot(page, 'new-task-subjects');

  await open(page, `/sales/r/Campaign/${await find(page, 'Campaign', 'Spring Newsletter')}/view`);
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
});

test('the "+" menu holds what the app\'s settings say', async ({ page }) => {
  await open(page, '/builder/apps/Sales');
  await page.getByRole('link', { name: 'Global Actions' }).or(page.getByRole('button', { name: 'Global Actions' })).first().click();
  await shot(page, 'global-actions');
  await page.getByRole('option', { name: 'New Contact' }).click();
  await page.getByRole('button', { name: /Move .*Available Actions/ }).click();
  await save(page);
  await open(page, '/sales/o/Lead/list');
  expect(await plus(page)).toEqual(['New Event', 'New Task', 'Log a Call', 'New Opportunity', 'Email']);

  await open(page, '/builder/apps/Sales');
  await page.getByRole('link', { name: 'Global Actions' }).or(page.getByRole('button', { name: 'Global Actions' })).first().click();
  await page.getByRole('option', { name: 'New Contact' }).click();
  await page.getByRole('button', { name: /Move .*Selected Actions/ }).click();
  await save(page);
  await open(page, '/sales/o/Lead/list');
  expect(await plus(page)).toHaveLength(6);
});

test('a renamed action has its new name in the "+" menu and on its window', async ({ page }) => {
  const rename = async (label: string): Promise<void> => {
    await open(page, '/builder/objects/Event/actions/NewEvent');
    await page.getByLabel(/Label/).first().fill(label);
    await save(page);
  };
  await rename('Book a visit');
  await open(page, '/sales/o/Lead/list');
  expect(await plus(page)).toContain('Book a visit');
  await page.getByRole('menuitem', { name: 'Book a visit' }).click();
  await expect(page.getByRole('dialog', { name: 'Book a visit' })).toBeVisible();
  await expect(page.locator('.dl-stencil')).toHaveCount(0);
  await shot(page, 'renamed-event');
});
