import { expect, test, type Page } from '@playwright/test';
import { open } from './gallery';

const values = async (page: Page): Promise<Record<string, unknown>> => JSON.parse((await page.locator('#values').textContent())!) as Record<string, unknown>;

test('a menu: arrows, letters, Escape and focus back on its button', async ({ page }) => {
  await open(page, 'parts');
  const button = page.getByRole('button', { name: 'More actions' });
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(menu.getByRole('menuitemcheckbox', { name: 'All activities' })).toBeFocused();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'All activities' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeFocused();
  await page.keyboard.press('p');
  await expect(menu.getByRole('menuitem', { name: 'Printable View' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('#chosen')).toHaveText('delete');
});

test('a window keeps the focus inside and gives it back', async ({ page }) => {
  await open(page, 'surfaces');
  const opener = page.getByRole('button', { name: 'Modal medium' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'New Lead' });
  await expect(dialog.getByLabel('Last Name')).toBeFocused();
  for (let i = 0; i < 12; i += 1) { await page.keyboard.press('Tab'); expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true); }
  await page.mouse.click(5, 500);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('a window that a click beside it closes: only the left button, only on the dark page, only the top window', async ({ page }) => {
  await open(page, 'surfaces');
  const [first, second] = [page.getByRole('dialog', { name: 'Log a Call' }), page.getByRole('dialog', { name: 'New Contact' })];
  const openFirst = () => page.getByRole('button', { name: 'Log a Call' }).click();
  const openSecond = async () => { await first.getByRole('button', { name: 'New Contact' }).click(); await expect(second).toBeVisible(); };
  const beside = [5, 500] as const;

  await openFirst();
  await page.mouse.click(...beside, { button: 'right' });
  await first.getByLabel('Subject').hover();
  await page.mouse.down();
  await page.mouse.move(...beside);
  await page.mouse.up();
  await expect(first).toBeVisible();

  await first.getByLabel('Date').click();
  await page.locator('.sf-calendar').getByRole('gridcell').nth(10).click();
  await expect(first.getByLabel('Date')).not.toHaveValue('');
  await expect(first).toBeVisible();

  await openSecond();
  await second.getByLabel('Last Name').click();
  await expect(second).toBeVisible();
  await page.mouse.click(...beside);
  await expect(second).toHaveCount(0);
  await expect(first).toBeVisible();

  await openSecond();
  await page.keyboard.press('Escape');
  await expect(second).toHaveCount(0);
  await expect(first).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(first).toHaveCount(0);

  await openFirst();
  await page.mouse.click(...beside);
  await expect(first).toHaveCount(0);
});

test('a picklist', async ({ page }) => {
  await open(page, 'fields');
  const color = page.getByRole('combobox', { name: 'Color', exact: true });
  await color.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('listbox', { name: 'Color', exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  expect((await values(page)).pick).toBe('orange');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox', { name: 'Color', exact: true })).toHaveCount(0);
  expect((await values(page)).pick).toBe('orange');
  const find = page.getByRole('combobox', { name: 'Find a color' });
  await find.fill('pur');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  expect((await values(page)).find).toBe('purple');
});

test('a lookup: recent records, typing, New and clearing', async ({ page }) => {
  await open(page, 'fields');
  const contact = page.getByRole('combobox', { name: 'Contact', exact: true });
  await contact.click();
  await expect(page.getByRole('option', { name: /Avery Example/ })).toBeVisible();
  await contact.pressSequentially('ca');
  await expect(page.getByRole('option', { name: /Avery Example/ })).toHaveCount(0);
  await page.getByRole('option', { name: /Cameron Specimen/ }).click();
  expect((await values(page)).person).toBe('c4');
  await page.getByRole('button', { name: /Clear Contact Selection/i }).click();
  expect((await values(page)).person).toBe(null);
  await page.getByRole('combobox', { name: 'Contact', exact: true }).fill('Zed');
  await page.getByText('New Contact').click();
  expect((await values(page)).made).toBe('Zed');
});

test('dates, times and phone numbers in the usual form', async ({ page }) => {
  await open(page, 'fields');
  const date = page.getByLabel('Close Date');
  await date.fill('1/5/27');
  await date.press('Tab');
  await expect(date).toHaveValue('Jan 5, 2027');
  expect((await values(page)).date).toBe('2027-01-05');
  await date.fill('hello');
  await date.press('Tab');
  await expect(page.getByText('Enter a date like Dec 31, 2026 or 12/31/2026.')).toBeVisible();
  await date.fill('Jan 5, 2027');
  await date.press('Tab');
  await page.getByRole('button', { name: /Select a date for Close Date/i }).click();
  await expect(page.getByRole('dialog').getByRole('gridcell', { selected: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(date).toHaveValue('Jan 13, 2027');
  const phone = page.getByLabel('Phone', { exact: true });
  await phone.fill('555-555-0142');
  await phone.press('Tab');
  await expect(phone).toHaveValue('(555) 555-0142');
});

test('a number box: typing replaces the old number, whether reached by Tab or filled in', async ({ page }) => {
  await open(page, 'fields');
  const assets = page.getByLabel('Order Value');
  await page.getByLabel('Employees').focus();
  await page.keyboard.press('Tab');
  await expect(assets).toBeFocused();
  await page.keyboard.type('100');
  await page.keyboard.press('Tab');
  await expect(assets).toHaveValue('$100.00');
  await assets.fill('2500');
  await assets.press('Tab');
  await expect(assets).toHaveValue('$2,500.00');
  expect((await values(page)).currency).toBe(2500);
});

test('two lists: move and reorder', async ({ page }) => {
  await open(page, 'fields');
  await page.getByRole('option', { name: 'Blue', exact: true }).click();
  await page.getByRole('button', { name: /Move selection to Visible Fields/i }).click();
  expect((await values(page)).dual).toEqual(['green', 'red', 'blue']);
  await page.getByRole('button', { name: /Move selection up/i }).click();
  expect((await values(page)).dual).toEqual(['green', 'blue', 'red']);
});

test('the rich text box', async ({ page }) => {
  await open(page, 'fields');
  const area = page.getByRole('textbox', { name: 'Body' });
  await area.click();
  await page.keyboard.press('Control+A');
  await page.getByRole('button', { name: 'Italic' }).click();
  await expect.poll(async () => String((await values(page)).html)).toMatch(/<(i|em)>/);
});

test('text from elsewhere is cleaned', async ({ page }) => {
  await open(page, 'fields');
  const clean = (html: string, allow: { calls?: boolean; pictures?: 'any' } = {}): Promise<string> => page.evaluate(async ([h, a]) => {
    const at = '/src/ui/components/rich-text.tsx';
    const m = (await import(at)) as { cleanHtml: (html: string, allow: object) => string };
    return m.cleanHtml(h, a);
  }, [html, allow] as const);
  const out = await clean('<p style="text-align:center;position:fixed" onclick="x()">Hi <b>you</b></p><script>x()</script><iframe src="https://example.com"></iframe><a href="javascript:x()">a</a>');
  expect(out).toContain('align="center"');
  expect(out).toContain('<b>you</b>');
  expect(out).not.toMatch(/onclick|script|iframe|position|style=/);
  const looks = '<font face="Arial" color="red" size="5">a</font><font face="Times New Roman">b</font>';
  expect(await clean(looks)).toBe(looks);
  expect(await clean('<a href="example">x</a>')).toBe('<a>x</a>');

  const link = (to: string): string => `<a href="${to}">x</a>`;
  const picture = (from: string): string => `<img src="${from}" alt="x">`;
  for (const good of ['https://example.com/a', 'http://example.com', 'mailto:pat@example.com', '/00Q000000000001', '#part']) expect(await clean(link(good)), good).toContain(good);
  for (const bad of ['tel:+15555550142', 'sms:+15555550142', 'te&#9;l:+15555550142', 'ftp://example.com', '//example.com', '/&#9;/example.com', '/\\example.com']) expect(await clean(link(bad)), bad).not.toContain('href');
  expect(await clean(link('tel:+15555550142'), { calls: true })).toContain('tel:+15555550142');
  expect(await clean(link('sms:+15555550142'), { calls: true })).not.toContain('href');
  for (const own of ['blob:http://localhost/1', 'data:image/png;base64,AAAA', '/api/crm/files/069000000000001/content']) expect(await clean(picture(own)), own).toContain(own);
  for (const away of ['https://example.com/a.png', '//example.com/a.png', '/&#9;/example.com/a.png', 'data:text/html,x']) expect(await clean(picture(away)), away).not.toContain('src=');
  expect(await clean(picture('https://example.com/a.png'), { pictures: 'any' })).toContain('https://example.com/a.png');
});

test('charts: a tooltip, a press with Enter, and the table instead', async ({ page }) => {
  await open(page, 'charts');
  const bar = page.getByRole('button', { name: 'November 2026: 30' });
  await bar.hover();
  await expect(page.locator('.sf-chart-tip')).toContainText('November 2026');
  await bar.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pick')).toHaveText('November 2026 / New');
  await page.locator('.slds-checkbox_faux').first().click();
  await expect(page.getByRole('row', { name: 'November 2026 30', exact: true })).toBeVisible();
});

test('tabs with the arrows',async ({ page }) => {
  await open(page, 'parts');
  await page.getByRole('tab', { name: 'Tab one' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Tab two' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveText('Content two');
});

test('the table: cells, sort, range, edit, width, wrap, thousands of rows', async ({ page }) => {
  await open(page, 'data');
  const grid = page.getByRole('grid', { name: 'Leads' });
  expect(await grid.locator('tbody tr.sf-tr').count()).toBeLessThan(40);
  await expect(grid).toHaveAttribute('aria-rowcount', '5001');
  await grid.locator('[data-cell="0"]').first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const second = grid.locator('tr[aria-rowindex="3"] [data-cell="1"]');
  await expect(second).toBeFocused();
  await page.keyboard.press('Enter');
  await second.locator('input').fill('Renamed Works');
  await page.keyboard.press('Enter');
  await expect(second).toContainText('Renamed Works');
  await expect(second).toHaveClass(/sf-changed/);
  await expect(second).toBeFocused();
  await page.keyboard.press('Enter');
  await second.locator('input').fill('Not kept');
  await page.keyboard.press('Escape');
  await expect(second).toContainText('Renamed Works');
  await page.keyboard.press('Control+End');
  await expect(grid.locator('tr[aria-rowindex="5001"] [data-cell="6"]')).toBeFocused();
  await page.keyboard.press('Control+Home');
  await expect(grid.locator('tr[aria-rowindex="2"] [data-cell="0"]')).toBeFocused();

  await grid.getByText('Select item 2', { exact: true }).locator('xpath=ancestor::td').locator('.slds-checkbox_faux').click();
  await grid.getByText('Select item 6', { exact: true }).locator('xpath=ancestor::td').locator('.slds-checkbox_faux').click({ modifiers: ['Shift'] });
  await expect(page.locator('#picked')).toHaveText('5 selected');

  await grid.getByRole('button', { name: /Sort by: Name/ }).click();
  await expect(grid.getByRole('columnheader', { name: 'Name', exact: true })).toHaveAttribute('aria-sort', 'ascending');
  await grid.getByRole('button', { name: 'Show Name column actions' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Sort Descending' }).click();
  await expect(grid.getByRole('columnheader', { name: 'Name', exact: true })).toHaveAttribute('aria-sort', 'descending');

  const head = grid.getByRole('columnheader', { name: 'Company', exact: true });
  const state = grid.getByRole('columnheader', { name: 'State', exact: true });
  const [w, other] = [(await head.boundingBox())!.width, (await state.boundingBox())!.width];
  const edge = (await head.locator('.sf-th-edge').boundingBox())!;
  await page.mouse.move(edge.x + 4, edge.y + 10);
  await page.mouse.down();
  await page.mouse.move(edge.x + 84, edge.y + 10, { steps: 4 });
  await page.mouse.up();
  expect((await head.boundingBox())!.width).toBeCloseTo(w + 80, -1);
  expect((await state.boundingBox())!.width).toBeCloseTo(other, -1);

  await head.getByRole('button', { name: /column actions/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Wrap text' }).click();
  await expect(grid.locator('.sf-td_wrap').first()).toBeVisible();
});

test('dragging with the mouse and with the keyboard', async ({ page }) => {
  await open(page, 'parts');
  await page.getByRole('list', { name: 'Order' }).locator('[data-dnd-item="First"] span').first().focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(page.locator('#order')).not.toHaveText('First,Second,Third,Fourth');
  await open(page, 'kanban');
  const card = page.locator('.sf-kanban-card').first();
  const from = (await card.boundingBox())!;
  const to = (await page.locator('.sf-kanban-cards').nth(2).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 45);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 60, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.sf-kanban-head').nth(2)).toContainText('(4)');
});

test('the builder: drag a component onto the canvas and delete it', async ({ page }) => {
  await open(page, 'builder');
  const piece = (await page.locator('.sf-palette-item', { hasText: 'Accordion' }).boundingBox())!;
  const target = (await page.locator('.sf-canvas-item').first().boundingBox())!;
  await page.mouse.move(piece.x + 30, piece.y + 10);
  await page.mouse.down();
  await page.mouse.move(target.x + 100, target.y + 5, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.sf-canvas-item')).toHaveCount(3);
  await page.locator('.sf-canvas-item').first().click({ position: { x: 20, y: 40 } });
  await page.keyboard.press('Delete');
  await expect(page.locator('.sf-canvas-item')).toHaveCount(2);
});

test('the tree, the Split View and closing a temporary tab', async ({ page }) => {
  await open(page, 'split');
  await page.getByRole('treeitem', { name: 'Roles' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('treeitem', { name: 'Users' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('treeitem', { name: 'Roles' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close Split View' }).click();
  await expect(page.getByRole('listbox', { name: 'Leads' })).toHaveCount(0);
  await open(page, 'record');
  await page.getByRole('button', { name: /Close Widget Works/ }).click();
  await expect(page.locator('.sf-nav-tab_temporary')).toHaveCount(0);
});

test('toasts leave by themselves, errors stay', async ({ page }) => {
  await open(page, 'surfaces');
  await page.getByRole('button', { name: 'Toast info' }).click();
  await page.getByRole('button', { name: 'Toast error' }).click();
  await expect(page.locator('.slds-notify_toast')).toHaveCount(2);
  await expect(page.locator('.slds-theme_info')).toHaveCount(0, { timeout: 8000 });
  await expect(page.locator('.slds-notify_toast.slds-theme_error')).toHaveCount(1);
  await page.locator('.slds-notify_toast').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.slds-notify_toast')).toHaveCount(0);
});

test('tabs that do not fit go under More', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await open(page, 'record');
  await page.locator('.sf-nav-more').click();
  await expect(page.getByRole('menuitem', { name: 'Dashboards' })).toBeVisible();
});
