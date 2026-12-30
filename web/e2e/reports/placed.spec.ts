import { expect, settled, shot, test } from '../support/test';

const property = (name: string, value: string) => ({ name, value, valueList: null });
const DASHBOARD = {
  fieldInstance: null,
  componentInstance: {
    componentName: 'flexipage:dashboard', identifier: 'flexipage_dashboard', visibilityRule: null,
    componentInstanceProperties: [property('dashboardName', 'Sales_Overview'), property('height', '500')],
  },
};

test('a dashboard on the home page: side by side in a wide place, in one column in a narrow one', async ({ page }) => {
  // The answer gets the component, so that the shared home page stays as it is.
  await page.route('**/api/crm/pages/home*', async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const region of answer.page.body.flexiPageRegions) if (region.name === 'top' || region.name === 'sidebar') region.itemInstances = [DASHBOARD];
    await route.fulfill({ response, json: answer });
  });
  await page.goto('/sales/page/home');
  const cards = page.locator('.rp-placed');
  await expect(cards).toHaveCount(2);
  await settled(page);
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click();
  await settled(page);
  await shot(page, 'placed-dashboard');

  const placeOf = async (card: number, title: string) => (await cards.nth(card).getByRole('article', { name: title }).boundingBox())!;
  const [wide, narrow] = (await cards.first().boundingBox())!.width > (await cards.last().boundingBox())!.width ? [0, 1] : [1, 0];
  const [left, right] = [await placeOf(wide, 'Pipeline by stage'), await placeOf(wide, 'Open leads by status')];
  expect(right.x).toBeGreaterThan(left.x + left.width - 1);
  const [first, second] = [await placeOf(narrow, 'Pipeline by stage'), await placeOf(narrow, 'Open leads by status')];
  expect(Math.abs(first.x - second.x)).toBeLessThan(2);
  expect(second.y).toBeGreaterThan(first.y + first.height - 1);

  // Letters are wider on other computers: the link stays there, and only the day beside it gets shorter.
  await page.evaluate(() => { const wide = new CSSStyleSheet(); wide.replaceSync('.rp-widget-foot { letter-spacing: 0.3em; }'); document.adoptedStyleSheets = [wide]; });
  await cards.nth(wide).getByRole('link', { name: /View Report \(Pipeline by stage\)/ }).first().click();
  await expect(page).toHaveURL(/r\/Report\/Pipeline_by_Stage/);
});
