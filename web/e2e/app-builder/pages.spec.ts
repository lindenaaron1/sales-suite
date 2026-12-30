import { expect, test, type Locator, type Page } from '../support/test';
import type { PageBody } from '../../src/app-builder/engine';
import { newLead } from '../sales/helpers';
import { inDatabase } from '../support/server';
import { choose, componentsIn, drag, LEAD_PAGE, onServer, open, openPage, palette, properties, region, toolbar } from './helpers';

test.use({ own: true });

const RICH = 'flexipage:richText';

/** Another record in the toolbar's "Preview with record". */
async function previewWith(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Clear Preview with record Selection' }).click();
  await page.getByRole('combobox', { name: 'Preview with record' }).fill(name);
  await page.getByRole('option', { name }).click();
  await expect(page.getByRole('textbox', { name: 'Preview with record' })).toHaveValue(name);
}

test('a text on the page, saved, made the default of the app, and the version before restored', async ({ page }) => {
  await openPage(page);
  const before = (await onServer(page, 'page', LEAD_PAGE))!;
  await drag(page, palette(page, 'Rich Text'), region(page, 'sidebar'));
  await expect(properties(page).getByRole('heading', { name: 'Rich Text' })).toBeVisible();
  await properties(page).locator('[contenteditable]').click();
  await page.keyboard.type('Call before noon');
  await expect(page.locator('.lb-canvas-page').getByText('Call before noon')).toBeVisible();
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  const saved = (await onServer(page, 'page', LEAD_PAGE))!;
  expect(saved.version).toBe(before.version + 1);
  expect(componentsIn(saved.body, 'sidebar')[0]).toBe(RICH);

  await toolbar(page, 'Activation...').click();
  const activation = page.getByRole('dialog', { name: /^Activation/ });
  await activation.getByRole('tab', { name: 'APP DEFAULT' }).click();
  await activation.getByRole('button', { name: 'Assign as App Default' }).click();
  const wizard = page.getByRole('dialog', { name: 'Assign as App Default' });
  await wizard.getByText('Sales', { exact: true }).first().click();
  while (await wizard.getByRole('button', { name: 'Next' }).isVisible()) await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Save' }).click();
  await expect(wizard).toHaveCount(0);
  await expect(activation.getByRole('row').filter({ hasText: 'Sales' })).toBeVisible();
  await activation.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Versions and Restore' }).click();
  const versions = page.getByRole('dialog', { name: /Versions/ });
  await versions.getByRole('row').last().getByRole('button', { name: 'Restore' }).click();
  await versions.getByRole('button', { name: `Restore version ${before.version}` }).click();
  await expect.poll(async () => (await onServer(page, 'page', LEAD_PAGE))!.version).toBe(before.version + 2);
  expect(componentsIn((await onServer(page, 'page', LEAD_PAGE))!.body, 'sidebar')).toEqual(componentsIn(before.body, 'sidebar'));
});

test('a component that shows only when the website is filled in', async ({ page }) => {
  await openPage(page);
  await previewWith(page, 'Nora Field');
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await properties(page).getByRole('button', { name: 'Add Filter' }).click();
  const filter = page.getByRole('dialog', { name: 'Filter' });
  await filter.getByRole('combobox', { name: 'Field' }).fill('Website');
  await page.getByRole('option').filter({ hasText: 'Website' }).first().click();
  await choose(filter, 'Operator', 'Is not blank');
  await filter.getByRole('button', { name: 'Done' }).click();
  await expect(properties(page).getByRole('list').filter({ hasText: 'Is not blank' })).toBeVisible();
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  expect(JSON.stringify((await onServer(page, 'page', LEAD_PAGE))!.body)).toContain('Website');

  const text = page.locator('.lb-placed').filter({ has: page.locator('.sf-canvas-item_on') }).last();
  await expect(text).toBeVisible();
  await expect(text.locator('.lb-hidden-badge')).toHaveCount(0);
  await previewWith(page, 'Omar Reyes');
  await expect(text.locator('.lb-hidden-badge')).toBeVisible();
  await previewWith(page, 'Nora Field');
  await expect(text.locator('.lb-hidden-badge')).toHaveCount(0);
});

test('Undo, Redo, Cut, Copy, Paste, the Delete key, the question before leaving, Analyze', async ({ page }) => {
  await openPage(page);
  const added = page.locator('.lb-canvas-page').getByRole('group', { name: 'Rich Text', exact: true });
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await expect(added).toHaveCount(1);
  await toolbar(page, 'Undo').click();
  await expect(added).toHaveCount(0);
  await toolbar(page, 'Redo').click();
  await expect(added).toHaveCount(1);
  await added.focus();
  await page.keyboard.press('Enter');
  await toolbar(page, 'Copy').click();
  await toolbar(page, 'Paste').click();
  await expect(added).toHaveCount(2);
  await toolbar(page, 'Cut').click();
  await expect(added).toHaveCount(1);
  await toolbar(page, 'Paste').click();
  await expect(added).toHaveCount(2);
  await added.first().click();
  await page.keyboard.press('Delete');
  await expect(added).toHaveCount(1);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const leave = page.getByRole('dialog', { name: /Leave/ });
  await expect(leave).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.lb-canvas-page')).toBeVisible();

  await page.getByRole('button', { name: 'Analyze' }).click();
  await expect(page.getByRole('heading', { name: /Analy/ }).first()).toBeVisible();
});

test('a component is duplicated, and dragged by its handle into another region', async ({ page }) => {
  await openPage(page);
  await drag(page, palette(page, 'Rich Text'), region(page, 'main'));
  const added = page.locator('.lb-canvas-page').getByRole('group', { name: 'Rich Text', exact: true });
  await page.getByRole('button', { name: 'Duplicate Rich Text' }).click();
  await expect(added).toHaveCount(2);
  await drag(page, added.first().locator('.sf-canvas-handle').first(), region(page, 'sidebar'));
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  const { body } = (await onServer(page, 'page', LEAD_PAGE))!;
  expect(componentsIn(body, 'main').filter((c) => c === RICH)).toHaveLength(1);
  expect(componentsIn(body, 'sidebar')[0]).toBe(RICH);
});

test('a click on an empty region says where the next component goes', async ({ page }) => {
  await openPage(page);
  await palette(page, 'Tabs').focus();
  await page.keyboard.press('Enter');
  // What the palette says about the focused component goes away.
  await page.keyboard.press('Escape');
  const empty = page.locator('.lb-canvas-page .lb-region').filter({ hasText: /^Add Component\(s\) Here$/ }).first();
  await empty.click();
  await expect(empty).toHaveClass(/lb-region_chosen/);
  const name = (await empty.getAttribute('data-dnd-drop'))!;
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await expect(region(page, name).getByRole('group', { name: 'Rich Text', exact: true })).toHaveCount(1);
  await expect(page.locator('.lb-region_chosen')).toHaveCount(0);
});

test('a dynamic related list starts with columns, the name first', async ({ page }) => {
  await openPage(page);
  await palette(page, 'Dynamic Related List - Single').focus();
  await page.keyboard.press('Enter');
  const list = properties(page).getByRole('combobox', { name: /Related List$/ }).first();
  await list.click();
  await page.getByRole('listbox').last().getByRole('option').first().click();
  const fields = properties(page).getByRole('group', { name: 'Related List Fields', exact: true });
  const first = fields.getByRole('button', { name: /^Delete / }).first();
  await expect(first).toBeVisible();
  await fields.getByRole('combobox', { name: 'Add Field' }).click();
  await page.getByRole('listbox').last().getByRole('option').first().click();
  await expect(properties(page).getByText(/so that people can open the records from this list/)).toHaveCount(0);
  await first.click();
  await expect(properties(page).getByText(/so that people can open the records from this list/)).toBeVisible();
});

test('Dynamic Actions takes over the buttons of the layout and stays on the panel', async ({ page }) => {
  await openPage(page);
  await page.locator('.lb-canvas-page').getByRole('group', { name: 'Highlights Panel', exact: true }).click({ position: { x: 6, y: 6 } });
  // The page's own panel has its actions already; a new one starts with those of the layout.
  await page.keyboard.press('Delete');
  await palette(page, 'Highlights Panel').focus();
  await page.keyboard.press('Enter');
  await properties(page).getByRole('button', { name: 'Upgrade Now' }).click();
  const window = page.getByRole('dialog', { name: 'Dynamic Actions' });
  await window.getByRole('button', { name: 'Next' }).click();
  await window.getByRole('button', { name: 'Finish' }).click();
  await expect(properties(page).getByRole('heading', { name: 'Highlights Panel' })).toBeVisible();
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  const panel = ((await onServer(page, 'page', LEAD_PAGE))!.body as unknown as PageBody).flexiPageRegions.flatMap((r) => r.itemInstances).find((i) => i.componentInstance?.componentName === 'force:highlightsPanel')!;
  const kept = panel.componentInstance!.componentInstanceProperties.find((p) => p.name === 'actionNames')!.valueList!.valueListItems.map((i) => i.value);
  expect(kept).toContain('Edit');
});

test('a new page: the wizard, the first save, and its own address', async ({ page }) => {
  await open(page, '/pages');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: 'Create a new page' });
  await wizard.getByText('Record Page', { exact: true }).click();
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('textbox', { name: 'Label' }).fill('Lead page two');
  await choose(wizard, 'Object', 'Lead');
  await wizard.getByRole('button', { name: 'Next' }).click();
  await wizard.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.lb-canvas-page')).toBeVisible();
  await toolbar(page, 'Save').click();
  const said = page.getByRole('dialog', { name: 'Page Saved' });
  await expect(said).toContainText("Your page must be activated before it's visible to your users.");
  await said.getByRole('button', { name: 'Not Yet' }).click();
  await expect(page).toHaveURL(/\/pages\/Lead_page_two$/);
  await expect(page.locator('.lb-canvas-page')).toBeVisible();
  expect((await onServer(page, 'page', 'Lead_page_two'))!.activeVersion).toBeNull();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('link', { name: 'Lead page two' }).click();
  await expect(page.locator('.lb-canvas-page')).toBeVisible();
  await expect(toolbar(page, 'Save')).toBeDisabled();
});

test('the fields of a component are taken out and added, and saved', async ({ page }) => {
  await openPage(page);
  await palette(page, 'Dynamic Related List - Single').focus();
  await page.keyboard.press('Enter');
  await properties(page).getByRole('combobox', { name: /Related List$/ }).first().click();
  await page.getByRole('option', { name: 'Campaign Members' }).click();
  const fields = properties(page).getByRole('group', { name: 'Related List Fields', exact: true });
  const kept = async (): Promise<readonly string[]> => ((await onServer(page, 'page', LEAD_PAGE))!.body as unknown as PageBody).flexiPageRegions.flatMap((r) => r.itemInstances)
    .find((i) => i.componentInstance?.componentName === 'lst:dynamicRelatedList')!.componentInstance!.componentInstanceProperties.find((p) => p.name === 'relatedListFieldAliases')!.valueList!.valueListItems.map((i) => i.value!);
  const save = async (): Promise<void> => {
    await toolbar(page, 'Save').click();
    await expect(toolbar(page, 'Save')).toBeDisabled();
  };
  for (const name of ['Status', 'Created Date']) await choose(fields, 'Add Field', name);
  await save();
  const three = await kept();
  expect(three.slice(-2)).toEqual(['Status', 'CreatedDate']);
  await fields.getByRole('button', { name: 'Delete Status', exact: true }).click();
  await save();
  expect(await kept()).toEqual(three.filter((n) => n !== 'Status'));
});

test('a locked page opens to look at, and says why', async ({ page, program }) => {
  await inDatabase(program.installation, "UPDATE crm_designs SET locked = true, lock_reason = 'This page belongs to the program.' WHERE kind = 'page' AND name = $1", [LEAD_PAGE]);
  await program.stop();
  await program.run();
  await open(page, '/pages');
  await page.getByRole('link', { name: 'Lead Page' }).click();
  await expect(page.locator('.lb-canvas-page')).toBeVisible();
  await expect(page.getByText('This page belongs to the program.')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Components and fields' })).toHaveCount(0);
  await expect(toolbar(page, 'Save')).toBeDisabled();
  await expect(toolbar(page, 'Activation...')).toBeDisabled();
  await expect(properties(page).getByRole('textbox', { name: 'Label' })).toBeDisabled();
});

test('the colors of the App Builder', async ({ page }) => {
  await openPage(page);
  const [white, blue, label] = ['rgb(255, 255, 255)', 'rgb(1, 118, 211)', 'rgb(68, 68, 68)'];
  const looks = (part: Locator, css: Readonly<Record<string, string>>) => Promise.all(Object.entries(css).map(([name, value]) => expect(part.first(), name).toHaveCSS(name, value)));
  await looks(page.locator('.sf-builder-header'), { 'background-color': 'rgb(3, 45, 96)', color: white, height: '44px' });
  await looks(page.locator('.sf-builder-toolbar'), { 'background-color': white, color: 'rgb(24, 24, 24)' });
  await looks(page.getByRole('complementary', { name: 'Components and fields' }), { 'background-color': white });
  await looks(palette(page, 'Rich Text'), { color: label });
  await looks(properties(page), { 'background-color': white });
  await looks(properties(page).locator('.slds-form-element__label'), { color: label });
  await looks(page.locator('.lb-canvas'), { 'background-color': 'rgb(243, 243, 243)' });
  for (const name of ['Analyze', 'Activation...']) await looks(page.getByRole('toolbar').getByRole('button', { name }), { 'background-color': white, color: blue, 'border-top-color': blue });
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  expect(await page.locator('.sf-canvas-item_on').first().evaluate((el) => getComputedStyle(el, '::after').borderTopColor)).toBe('rgb(26, 185, 255)');
  await looks(toolbar(page, 'Save'), { 'background-color': blue, color: white });
});

test('the colors of a list in the Builder', async ({ page }) => {
  await open(page, '/pages');
  await page.getByRole('link', { name: 'Lead Page' }).waitFor();
  const head = page.getByRole('columnheader', { name: /Label/ }).first();
  await expect(head).toHaveCSS('background-color', 'rgb(243, 243, 243)');
  await expect(page.locator('.sf-list-title')).toHaveCSS('color', 'rgb(24, 24, 24)');
  await expect(page.locator('.lb-frame')).toHaveCSS('background-color', 'rgb(243, 243, 243)');
  await expect(page.getByRole('link', { name: 'Lead Page' })).toHaveCSS('color', 'rgb(1, 118, 211)');
});

test('a picture from this computer in a text shows on the page', async ({ page }) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  await openPage(page);
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await properties(page).locator('[contenteditable]').click();
  await properties(page).getByRole('button', { name: 'Image', exact: true }).click();
  const window = page.getByRole('dialog', { name: 'Insert Image' });
  await window.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('words') });
  await expect(window.getByText('Choose a PNG, JPEG, GIF or WebP picture.')).toBeVisible();
  await expect(window.getByRole('button', { name: 'Insert' })).toBeDisabled();
  await window.locator('input[type=file]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  await window.getByRole('textbox', { name: 'Alternate Text' }).fill('A small dot');
  await window.getByRole('button', { name: 'Insert' }).click();
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  await page.goto(`/sales/r/Lead/${await newLead(page, 'Pictured')}/view`);
  const picture = page.getByRole('img', { name: 'A small dot' });
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1);
});
