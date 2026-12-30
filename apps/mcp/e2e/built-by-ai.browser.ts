// A person looks at what the AI built: the page they have open changes by itself, and the app works like one made by hand.
import { expect, test, type Page } from '@playwright/test';
import { connectAi, type Ai } from './support/ai.ts';
import { buildEstimates, TASK } from './support/estimates.ts';
import { buildProperties, phoneToTheTop } from './support/landscaping.ts';
import { startProgram, type Program } from './support/program.ts';

test.describe.configure({ mode: 'default' });
let program: Program;
let ai: Ai;
test.beforeAll(async () => {
  program = await startProgram();
  await program.setMode('build');
  ai = await connectAi(program.url, 'claude-code');
});
test.afterAll(async () => { await ai?.close(); await program?.stop(); });

/** Pictures for a person to look at, when a folder is named. */
const picture = async (page: Page, name: string): Promise<void> => { if (process.env['PICTURES']) await page.screenshot({ path: `${process.env['PICTURES']}/${name}.png` }); };
const strip = (page: Page) => page.getByRole('navigation', { name: 'Apps', exact: true });
/** A mark that a reload would wipe out. */
const mark = (page: Page) => page.evaluate(() => { (globalThis as { stayed?: boolean }).stayed = true; });
const stayed = (page: Page) => page.evaluate(() => (globalThis as { stayed?: boolean }).stayed === true);

test('the app Estimates: its icon is there, a record can be made, the automation runs, the report shows it', async ({ page }) => {
  await page.goto(`${program.url}/sales`);
  await expect(strip(page).getByRole('link', { name: 'Sales', exact: true })).toBeVisible();
  await mark(page);
  const { object, link } = await buildEstimates(ai);
  const icon = strip(page).getByRole('link', { name: 'Estimates', exact: true });
  await expect(icon).toBeVisible();
  expect(await stayed(page)).toBe(true);
  await icon.click();
  await expect(page).toHaveURL(new RegExp(`^${link}(/|$)`));
  await picture(page, 'estimates-app');

  await page.goto(`${link}/o/${object}/list?filterName=All`);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Estimate Name').fill('Front yard');
  await form.getByLabel('Price', { exact: true }).fill('1200');
  await form.getByLabel('Phone', { exact: true }).fill('555-0101');
  await form.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Sent', exact: true }).click();
  await picture(page, 'estimates-new');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/r\/[^/]+\/[^/]+\/view/);
  await expect(page.getByRole('heading', { name: 'Front yard', level: 1 })).toBeVisible();
  await expect(page.getByText('$1,296.00').first()).toBeVisible();
  // The automation made its task, and the page shows it.
  await expect(page.getByRole('link', { name: TASK }).first()).toBeVisible();
  await picture(page, 'estimates-record');

  await page.goto(`${link}/r/Report/Estimates_by_Status/view`);
  await expect(page.getByText('Front yard').first()).toBeVisible();
  await expect(page.getByText('$1,200.00').first()).toBeVisible();
  await picture(page, 'estimates-report');
  await page.goto(`${link}/r/Dashboard/Estimates_Overview/view`);
  await expect(page.getByRole('heading', { name: 'Worth of all estimates' })).toBeVisible();
  await expect(page.getByText(/\$1[,.]2/).first()).toBeVisible();
  await picture(page, 'estimates-dashboard');
});

test('an open page changes by itself when the AI puts the phone number at the top, and again with "Undo that"', async ({ page }) => {
  const property = await buildProperties(ai);
  const { body } = await program.call('POST', `/records/${property}`, { values: { Name: 'Lake house', Phone__c: '555-0123', Address__c: '4 Lake Road' } });
  await page.goto(`${program.url}/apps/Landscaping/r/${property}/${body.id}/view`);
  await expect(page.getByRole('heading', { name: 'Lake house', level: 1 })).toBeVisible();
  await expect(page.getByText('555-0123').first()).toBeVisible();
  await mark(page);
  const shown = page.getByText('555-0123');
  const before = await shown.count();
  await picture(page, 'phone-before');
  await phoneToTheTop(ai, property);
  await expect(shown).toHaveCount(before + 1);
  await picture(page, 'phone-after');
  const about = (await ai.ok('describe_object', { object: property })).data;
  await ai.ok('restore_version', { kind: 'layout', name: about.layout });
  await ai.ok('restore_version', { kind: 'object', name: property });
  await expect(shown).toHaveCount(before);
  // A new field shows on the open page too.
  await ai.ok('create_field', { object: property, label: 'Dog On Site', type: 'Checkbox' });
  await expect(page.getByText('Dog On Site').first()).toBeVisible();
  expect(await stayed(page)).toBe(true);
});
