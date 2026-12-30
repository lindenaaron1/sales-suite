import { expect, test, type Locator } from '@playwright/test';
import { css, open, rgb } from './gallery';

// Colours, type sizes and shapes, read back from the drawn page.
type Checks = Record<string, string>;
async function check(at: Locator, want: Checks): Promise<void> {
  // A colour may still be on its way when the page has just been drawn.
  await expect.poll(async () => {
    const got: Checks = {};
    for (const name of Object.keys(want)) got[name] = await css(at, name);
    return got;
  }).toEqual(want);
}
const pill = '240px';

test('the page frame', async ({ page }) => {
  await open(page, 'record');
  await check(page.locator('.sf-frame-main'), { 'background-color': rgb('#F3F3F3') });
  await check(page.locator('.sf-rail'), { 'background-color': rgb('#002775'), width: '76px' });
  await check(page.locator('.sf-rail-item_on'), { color: rgb('#FFFFFF') });
  await check(page.locator('.sf-rail-item_on .sf-rail-icon'), { 'border-top-color': rgb('#FFFFFF') });
  await check(page.locator('.sf-global-header'), { 'background-color': rgb('#FFFFFF'), height: '50px' });
  await check(page.locator('.sf-global-search > input'), { 'background-color': rgb('#FFFFFF'), 'border-top-color': rgb('#5C5C5C'), 'border-top-width': '1px', color: rgb('#5C5C5C'), 'border-top-left-radius': '8px', height: '31px', width: '400px' });
  await check(page.locator('.sf-header-count'), { 'background-color': rgb('#EA001E'), color: rgb('#FFFFFF') });
  await check(page.locator('.sf-nav-bar'), { 'background-color': rgb('#FFFFFF'), height: '40px' });
  await check(page.locator('.sf-nav-app'), { color: rgb('#03234D'), 'font-size': '20px', 'font-weight': '400' });
  await check(page.locator('.sf-nav-tab_on > a'), { color: rgb('#0250D9'), 'font-size': '13px', 'font-weight': '500' });
  await check(page.locator('.sf-nav-tab'), { 'border-top-left-radius': '12px' });
  expect(await page.locator('.sf-nav-tab_on').evaluate((el) => getComputedStyle(el, '::after').backgroundColor)).toBe(rgb('#0250D9'));
  await check(page.locator('.sf-utility-bar .slds-utility-bar'), { 'background-color': rgb('#FFFFFF'), height: '40px', 'box-shadow': 'rgba(0, 0, 0, 0.16) 0px 0px 5px 0px' });
  await check(page.locator('.sf-utility-bar .slds-utility-bar__action'), { color: rgb('#5C5C5C') });
});

test('text on a record page', async ({ page }) => {
  await open(page, 'record');
  await check(page.locator('.sf-area'), { 'font-size': '13px', 'line-height': '19.5px' });
  expect(await css(page.locator('.sf-area'), 'font-family')).toMatch(/^system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial/);
  await check(page.locator('.sf-record-name'), { color: rgb('#03234D'), 'font-size': '28px', 'font-weight': '400' });
  await check(page.locator('.sf-section-bar'), { 'background-color': rgb('#F3F3F3'), height: '31px', 'border-top-left-radius': '8px' });
  await check(page.locator('.sf-section-bar button'), { color: rgb('#03234D'), 'font-size': '20px', 'font-weight': '400' });
  await check(page.locator('.sf-record-field .slds-form-element__label'), { color: rgb('#2E2E2E'), 'font-size': '13px', 'font-weight': '600' });
  await check(page.locator('.sf-record-field .slds-form-element__static'), { color: rgb('#181818'), 'font-size': '13px', 'font-weight': '400' });
  await check(page.locator('.sf-highlights-field a'), { color: rgb('#0250D9'), 'font-size': '13px' });
  await check(page.locator('.sf-highlights'), { 'background-color': 'rgba(0, 0, 0, 0)' });
  await check(page.locator('.sf-highlights .slds-page-header'), { 'background-color': rgb('#F3F3F3'), 'padding-left': '16px', 'padding-top': '16px' });
  await check(page.locator('.slds-card'), { 'background-color': rgb('#FFFFFF'), 'border-top-width': '0px', 'border-top-left-radius': '20px' });
  await check(page.locator('.sf-record-field.sf-changed'), { 'background-color': rgb('#FAFFBD') });
  await check(page.locator('.sf-round-icon'), { 'background-color': rgb('#06A59A') });
});

test('buttons', async ({ page }) => {
  await open(page, 'parts');
  const brand = page.getByRole('button', { name: 'Save', exact: true });
  await check(brand, { 'background-color': rgb('#066AFE'), 'border-top-color': rgb('#066AFE'), color: rgb('#FFFFFF'), 'font-size': '13px', 'border-top-left-radius': pill });
  await brand.hover();
  await expect.poll(() => css(brand, 'background-color')).toBe(rgb('#014486'));
  await page.mouse.down();
  await expect.poll(() => css(brand, 'background-color')).toBe(rgb('#032D60'));
  await page.mouse.up();
  await check(page.getByRole('button', { name: 'Large', exact: true }), { height: '45px', 'font-size': '16px', 'font-weight': '700', 'border-top-left-radius': pill });
  const neutral = page.getByRole('button', { name: 'Neutral', exact: true });
  await check(neutral, { 'background-color': rgb('#FFFFFF'), color: rgb('#0250D9'), 'font-weight': '600', 'font-size': '13px', 'border-top-color': rgb('#5C5C5C'), 'border-top-width': '1px', height: '32px' });
  await neutral.hover();
  await expect.poll(() => css(neutral, 'background-color')).toBe(rgb('#F3F3F3'));
  const group = page.getByRole('group', { name: 'Group' }).getByRole('button');
  await check(group.nth(0), { 'border-top-left-radius': pill, 'border-top-right-radius': '0px', height: '32px' });
  await check(group.nth(1), { 'border-top-left-radius': '0px', 'border-top-right-radius': '0px' });
  await check(group.nth(2), { 'border-top-left-radius': '0px', 'border-top-right-radius': pill });
  await check(page.getByRole('button', { name: 'Settings', exact: true }), { color: rgb('#0250D9'), 'border-top-left-radius': '50%' });
});

test('inputs', async ({ page }) => {
  await open(page, 'fields');
  const company = page.getByLabel('Company');
  await check(company, { 'background-color': rgb('#FFFFFF'), 'border-top-color': rgb('#5C5C5C'), 'border-top-width': '1px', color: rgb('#2E2E2E'), 'border-top-left-radius': '8px', height: '32px' });
  await company.focus();
  await expect.poll(() => css(company, 'border-top-color')).toBe(rgb('#1B96FF'));
  await check(page.getByLabel('Description'), { 'border-top-color': rgb('#C9C9C9'), 'border-top-left-radius': '4px' });
  await check(page.locator('.slds-required'), { color: rgb('#EA001E') });
  await check(page.locator('.slds-form-element__help'), { color: rgb('#EA001E') });
  await check(page.locator('.slds-checkbox_faux'), { 'background-color': rgb('#1B96FF') });
  await check(page.locator('.slds-checkbox_toggle .slds-checkbox_faux'), { 'background-color': rgb('#014486') });
  expect(await page.getByPlaceholder('Search this list...').evaluate((el) => getComputedStyle(el, '::placeholder').color)).toBe(rgb('#747474'));
});

test('list tables', async ({ page }) => {
  await open(page, 'list');
  await check(page.locator('.sf-list-title'), { color: rgb('#03234D'), 'font-size': '28px', 'font-weight': '400' });
  await check(page.locator('.sf-list-status'), { color: rgb('#5C5C5C'), 'font-size': '13px' });
  await check(page.locator('.sf-table thead th.sf-th'), { 'background-color': rgb('#F3F3F3'), color: rgb('#5C5C5C'), 'font-size': '13px', 'font-weight': '600' });
  await check(page.locator('.sf-tr .sf-td').nth(3), { 'background-color': rgb('#FFFFFF'), color: rgb('#000000'), 'font-size': '13px' });
  await check(page.locator('.sf-tr'), { height: '37px' });
  await page.locator('.sf-tr').nth(2).hover();
  await expect.poll(() => css(page.locator('.sf-tr').nth(2).locator('.sf-td'), 'background-color')).toBe(rgb('#F3F3F3'));
  await page.locator('.sf-tr .slds-checkbox_faux').first().click();
  await expect.poll(() => css(page.locator('.sf-tr_selected .sf-td'), 'box-shadow')).toContain(rgb('#0176D3'));
});

test('windows and toasts', async ({ page }) => {
  await open(page, 'surfaces');
  await page.getByRole('button', { name: 'Modal medium' }).click();
  await check(page.locator('.sf-modal-box .slds-modal__content'), { 'background-color': rgb('#FFFFFF') });
  await check(page.locator('.sf-modal-box .slds-modal__header'), { 'background-color': rgb('#FFFFFF') });
  await check(page.locator('.sf-backdrop'), { 'background-color': 'rgba(8, 7, 7, 0.6)' });
  await page.keyboard.press('Escape');
  for (const [name, hex] of [['success', '#2E844A'], ['error', '#EA001E'], ['info', '#747474']] as const) {
    await page.getByRole('button', { name: `Toast ${name}` }).click();
    await check(page.locator(`.slds-notify_toast.slds-theme_${name}`), { 'background-color': rgb(hex), color: rgb('#FFFFFF') });
  }
});

test('stages, path, object icons and the star', async ({ page }) => {
  await open(page, 'record');
  await check(page.locator('.sf-stage_current'), { 'background-color': rgb('#032D60'), color: rgb('#FFFFFF'), height: '32px' });
  await check(page.locator('.sf-stage_complete'), { 'background-color': rgb('#ACF3E4'), color: rgb('#056764'), 'border-top-left-radius': '32px' });
  await check(page.locator('.sf-stage:not(.sf-stage_current, .sf-stage_complete)'), { 'background-color': rgb('#E5E5E5'), color: rgb('#2E2E2E') });
  const path = page.locator('.sf-path');
  await check(path.locator('.slds-is-complete'), { 'background-color': rgb('#2E844A') });
  await check(path.locator('.slds-is-incomplete'), { 'background-color': rgb('#F3F3F3') });
  await path.getByRole('option', { name: 'Qualified', exact: true }).click();
  await expect.poll(() => css(path.locator('.slds-is-current'), 'border-top-color')).toBe(rgb('#014486'));
  const star = page.locator('.sf-gold-star path').first();
  await check(star, { fill: rgb('#D4AF37'), stroke: rgb('#8A6D2F') });
  await open(page, 'parts');
  await check(page.getByTitle('standard:lead', { exact: true }), { 'background-color': rgb('#06A59A') });
  await check(page.getByTitle('standard:opportunity', { exact: true }), { 'background-color': rgb('#FF5D2D') });
});

test('the App Builder', async ({ page }) => {
  await open(page, 'builder');
  await check(page.locator('.sf-builder-header'), { 'background-color': rgb('#032D60'), color: rgb('#FFFFFF'), height: '44px' });
  await check(page.locator('.sf-builder-toolbar'), { 'background-color': rgb('#FFFFFF'), color: rgb('#181818'), height: '56px' });
  await check(page.locator('.sf-panel_left'), { 'background-color': rgb('#FFFFFF'), width: '300px' });
  await check(page.locator('.sf-panel_right'), { 'background-color': rgb('#FFFFFF'), width: '326px' });
  await check(page.locator('.sf-palette-item'), { color: rgb('#444444') });
  await check(page.locator('.sf-panel_right .slds-form-element__label'), { color: rgb('#444444') });
  await check(page.getByRole('button', { name: 'Save', exact: true }), { 'background-color': rgb('#0176D3'), color: rgb('#FFFFFF') });
  await check(page.getByRole('button', { name: 'Activation...' }), { 'background-color': rgb('#FFFFFF'), color: rgb('#0176D3'), 'border-top-color': rgb('#0176D3') });
  expect(await page.locator('.sf-canvas-item_on').evaluate((el) => getComputedStyle(el, '::after').borderTopColor)).toBe(rgb('#1AB9FF'));
  await expect(page.locator('.sf-canvas-item_on > i')).toHaveCount(4);
});

test('nothing leaks between the shell and the area', async ({ page }) => {
  await page.goto('/src/ui/gallery/index.html');
  const looks = (): Promise<string[]> => page.evaluate(() => ['shell-heading', 'shell-text', 'shell-button'].map((id) => { const s = getComputedStyle(document.getElementById(id)!); return [s.color, s.fontFamily, s.fontSize, s.fontWeight, s.margin, s.padding, s.borderRadius, s.lineHeight].join('|'); }));
  await page.locator('#shell-heading').waitFor();
  const before = await looks();
  // The same page without the ui rules must look the same.
  await page.evaluate(() => { for (const el of document.querySelectorAll('style')) if (/\.sf-area/.test(el.textContent ?? '')) el.disabled = true; for (const el of document.querySelectorAll('style')) if (/\.sf-area/.test(el.textContent ?? '')) el.remove(); });
  expect(await looks()).toEqual(before);
});
