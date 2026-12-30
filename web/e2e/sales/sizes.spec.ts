import { expect, onServer, saveDesign, settled, shot, test, type Page } from '../support/test';
import { newLead, open, query } from './helpers';

// The sizes and colors of the look, measured on the pages.
const near = (value: number, wanted: number, by = 2): void => expect(Math.abs(value - wanted), `${value} instead of ${wanted}`).toBeLessThanOrEqual(by);
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const style = (page: Page, selector: string, name: string): Promise<string> => page.locator(selector).first().evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name);
const openLead = async (page: Page): Promise<void> => open(page, `/sales/r/Lead/${(await query(page, { object: 'Lead', fields: ['Id'], limit: 1 }))[0]!.id}/view`);
const LIST = '/sales/o/Lead/list?filterName=AllLeads';

test('the frame', async ({ page }) => {
  await openLead(page);
  near((await box(page, '.sf-rail')).width, 76, 0);
  near((await box(page, '.sf-global-header')).height, 50, 1);
  near((await box(page, '.sf-nav-bar')).height, 40, 1);
  near((await box(page, '.sf-utility-bar')).height, 40, 1);
  expect(await style(page, '.sf-rail', 'background-color')).toBe('rgb(0, 39, 117)');
  expect(await style(page, '.sf-frame-main', 'background-color')).toBe('rgb(243, 243, 243)');
});

for (const [width, main, side] of [[1536, 947, 454], [1249, 775, 370]] as const) {
  test(`the lead page's columns at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 730 });
    await openLead(page);
    const [detail, activities] = [await box(page, '.dl-detail'), await box(page, '.dl-activities')];
    near(detail.width / activities.width, main / side, 0.12);
    expect(activities.x).toBeGreaterThan(detail.x + detail.width);
    expect(activities.x + activities.width).toBeLessThanOrEqual(width);
  });
}

test("the lead's buttons: as many as the page's settings say, fewer in a narrow window, the rest in the menu", async ({ page, program }) => {
  const { label, body } = (await onServer(page, 'page', 'Lead_Record_Page'))!;
  await saveDesign(program, 'page', 'Lead_Record_Page', label, JSON.parse(JSON.stringify(body).replace('"name":"numVisibleActions","value":"3"', '"name":"numVisibleActions","value":"6"')) as object);
  const seen: string[][] = [];
  for (const [width, shown] of [[1536, 6], [1249, 4]] as const) {
    await page.setViewportSize({ width, height: 730 });
    await openLead(page);
    const bar = page.getByRole('group', { name: 'Lead actions' });
    const texts = (await bar.getByRole('button').allTextContents()).map((t) => t.trim());
    expect(texts).toHaveLength(shown + 1);
    expect(texts.at(-1)).toBe('Show more actions');
    await bar.getByRole('button', { name: /more actions/i }).click();
    seen.push([...texts.slice(0, -1), ...(await page.getByRole('menuitem').allTextContents()).map((t) => t.trim())]);
  }
  expect(seen[0]).toEqual(seen[1]);
  expect(seen[0]).toEqual(expect.arrayContaining(['Edit', 'Convert', 'Find Duplicates', 'Add to Campaign', 'Clone', 'Delete', 'Printable View']));
});

test('type sizes and colors of the lead page', async ({ page }) => {
  await openLead(page);
  expect(await style(page, 'h1 .sf-record-name', 'font-size')).toBe('28px');
  expect(await style(page, 'h1 .sf-record-name', 'color')).toBe('rgb(3, 35, 77)');
  near((await page.getByRole('group', { name: 'Lead actions' }).getByRole('button').first().boundingBox())!.height, 32, 1);
});

test('rows of a list view', async ({ page }) => {
  await open(page, LIST);
  near((await box(page, 'tbody tr:nth-child(3)')).height, 37, 1);
});

test('everything in the panels beside a list can be reached in a low window', async ({ page }) => {
  await page.setViewportSize({ width: 1422, height: 588 });
  await open(page, LIST);
  for (const name of ['Show filters', 'Show charts']) {
    await page.getByRole('button', { name, exact: true }).click();
    await settled(page);
    const body = page.locator('.dl-side-body');
    await expect(body).toBeVisible();
    await expect(page.locator('.dl-side-head')).toBeInViewport({ ratio: 1 });
    const last = body.locator('button:visible, input:visible, a:visible').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.dl-side-head')).toBeInViewport({ ratio: 1 });
    await shot(page, `list-panel-low-${name.slice(5)}`);
  }
});

test('a cell that is too narrow ends in "..."', async ({ page }) => {
  await newLead(page, 'A name that is much too long for the column in which it has to stand here');
  await page.setViewportSize({ width: 1249, height: 730 });
  await open(page, '/sales/o/Lead/list?filterName=NewThisWeek');
  const cell = page.locator('td .slds-truncate', { hasText: 'much too long' }).first();
  await expect(cell).toBeVisible();
  expect(await cell.evaluate((e) => [getComputedStyle(e).textOverflow, e.scrollWidth > e.clientWidth])).toEqual(['ellipsis', true]);
});
