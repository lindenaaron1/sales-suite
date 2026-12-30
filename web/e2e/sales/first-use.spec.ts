import { expect, programOf, saveDesign, settled, shot, test, type Page } from '../support/test';
import { dialog, newLead, open, query } from './helpers';

// The first look at a new installation, two leads with the same words, a server that comes back, and narrow windows.
const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const named = async (page: Page, name: string): Promise<number> => (await query(page, { object: 'Lead', fields: ['LastName'], filters: [{ field: 'LastName', operator: 'equals', value: name }] })).length;

async function newLeadWindow(page: Page) {
  await open(page, '/sales/o/Lead/list?filterName=AllLeads');
  await page.getByRole('group', { name: 'List actions' }).or(page.locator('.slds-page-header')).getByRole('button', { name: 'New', exact: true }).first().click();
  const window = dialog(page, 'New Lead');
  await expect(window).toBeVisible();
  return window;
}

test.describe('a new installation', () => {
  test.use({ start: 'empty', own: true });
  test('shows its sample lead at the first look into Leads', async ({ page }) => {
    await open(page, '/sales/o/Lead/list');
    await expect(page.getByRole('grid').getByRole('link', { name: /TEST LEAD/ }).first()).toBeVisible();
    await shot(page, 'first-look-leads');
  });
});

test('Save & New with the same words makes two leads; Save pressed three times makes one', async ({ page }) => {
  const window = await newLeadWindow(page);
  const fill = async (last: string): Promise<void> => {
    await window.getByRole('textbox', { name: 'Last Name' }).fill(last);
    await window.getByRole('textbox', { name: 'Company' }).fill('Twice and Sons');
  };
  // The second one is a duplicate, which the program asks about once.
  const past = async (): Promise<void> => { await settled(page); };
  await fill('Twin');
  await window.getByRole('button', { name: 'Save & New', exact: true }).click();
  await expect(window.getByRole('textbox', { name: 'Last Name' })).toHaveValue('');
  await past();
  await fill('Twin');
  await window.getByRole('button', { name: 'Save & New', exact: true }).click();
  await expect.poll(async () => {
    const again = window.getByRole('button', { name: 'Save & New', exact: true });
    if (await window.getByRole('textbox', { name: 'Last Name' }).inputValue() !== '') await again.click();
    return named(page, 'Twin');
  }).toBe(2);
  await settled(page);
  await fill('Triple');
  await window.getByRole('button', { name: 'Save', exact: true }).evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click(); });
  await expect(window).toHaveCount(0);
  await settled(page);
  expect(await named(page, 'Triple')).toBe(1);
});

test('a page that could not be opened opens by itself when the server answers again', async ({ page, errors }) => {
  await page.route('**/api/crm/**', (route) => route.abort());
  await page.goto('/sales');
  await expect(page.getByText('Sales could not be opened.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.unroute('**/api/crm/**');
  await expect(page.getByRole('link', { name: 'Leads', exact: true })).toBeVisible({ timeout: 15_000 });
  errors.length = 0;
});

for (const width of [700, 390]) {
  test(`at ${width} px everything can be reached: Sales, the window of a new lead, and the menu of the App Builder`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const window = await newLeadWindow(page);
    await shot(page, `narrow-${width}-new-lead`);
    expect.soft(await sideways(page), `narrow-${width}-new-lead`).toBeLessThanOrEqual(0);
    await window.getByRole('textbox', { name: 'Last Name' }).fill('Small');
    await window.getByRole('textbox', { name: 'Company' }).fill('Small Window');
    const save = window.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeInViewport({ ratio: 1 });
    await save.click();
    await expect(window).toHaveCount(0);
    await expect.poll(() => named(page, 'Small')).toBeGreaterThan(0);
    await settled(page);
    await shot(page, `narrow-${width}-lead`);
    expect.soft(await sideways(page), `narrow-${width}-lead`).toBeLessThanOrEqual(0);
    await open(page, '/sales/o/Lead/list?filterName=AllLeads');
    await shot(page, `narrow-${width}-leads`);
    expect.soft(await sideways(page), `narrow-${width}-leads`).toBeLessThanOrEqual(0);
    await open(page, '/builder');
    expect.soft(await sideways(page), 'the App Builder').toBeLessThanOrEqual(0);
    const pages = page.getByRole('link', { name: 'Objects and Fields', exact: true }).first();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await menu.click();
    await shot(page, `narrow-${width}-builder-menu`);
    await pages.click();
    await expect(page.getByRole('heading', { name: 'Objects and Fields' })).toBeVisible();
    await settled(page);
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await shot(page, `narrow-${width}-builder-objects`);
    // The page of an object: its menu on top, the page below it over the whole width.
    await open(page, '/builder/objects/Lead');
    const card = page.locator('.ob-page').first();
    await expect(card).toBeVisible();
    expect((await card.boundingBox())!.width).toBeGreaterThan(width - 100);
    await shot(page, `narrow-${width}-builder-object`);
    expect.soft(await sideways(page), 'the page of an object').toBeLessThanOrEqual(0);
    // A window at the bottom stands inside the page, and so does a second one.
    await open(page, '/sales');
    for (const kind of ['New Task', 'New Event']) {
      await page.getByRole('button', { name: 'Global Actions' }).click();
      await page.getByRole('menuitem', { name: kind }).click();
      const bottom = dialog(page, kind);
      await expect(bottom).toBeVisible();
      const box = (await bottom.boundingBox())!;
      expect(box.x, kind).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, kind).toBeLessThanOrEqual(width);
      await expect(bottom.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 1 });
      await expect(bottom.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({ ratio: 1 });
      await shot(page, `narrow-${width}-${kind.toLowerCase().replace(' ', '-')}`);
    }
  });
}

test('in a window a refused Next shows what is wrong; it and a changed answer do not put the cursor back in the first field', async ({ page, program }) => {
  await page.setViewportSize({ width: 1366, height: 420 });
  await saveDesign(program, 'quickAction', 'Lead.Review', 'Review', { label: 'Review', type: 'Flow', flowDefinition: 'Review_Lead' });
  const layout = (await programOf(page).call<{ label: string; body: { platformActionList: { platformActionListItems: object[] } } }>('GET', `/builder/designs/layout/${encodeURIComponent('Lead.Lead Layout')}`));
  const list = layout.body.platformActionList;
  await saveDesign(program, 'layout', 'Lead.Lead Layout', layout.label, { ...layout.body, platformActionList: { ...list, platformActionListItems: [{ actionName: 'Lead.Review', actionType: 'QuickAction', sortOrder: -1 }, ...list.platformActionListItems] } });
  await open(page, `/sales/r/Lead/${await newLead(page, 'Refused')}/view`);
  await page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name: 'Review', exact: true }).click();
  const window = dialog(page, 'Review');
  const first = window.getByRole('radio').first();
  await expect(first).toBeFocused();
  await window.getByRole('button', { name: 'Next' }).click();
  await expect(window.locator('.slds-has-error').first()).toBeInViewport();
  await expect(first).not.toBeFocused();
  // An answer that shows other fields draws the same screen again.
  await window.getByText('Wants to talk later').click();
  await expect(window.getByLabel('Date', { exact: true })).toBeVisible();
  await expect(first).not.toBeFocused();
});
