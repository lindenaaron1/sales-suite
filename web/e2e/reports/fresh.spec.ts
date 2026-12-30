import { expect, settled, shot, test } from '../support/test';
import { make } from '../sales/helpers';

test('a dashboard shows its kept numbers at once, and new ones by itself when those are older than a minute', async ({ page }) => {
  const refreshed: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/refresh')) refreshed.push(r.url()); });
  const at = '/sales/r/Dashboard/Sales_Overview/view';
  await page.goto(at);
  await settled(page);
  refreshed.length = 0;
  await page.reload();
  await settled(page);
  expect(refreshed, 'numbers of this minute stay').toHaveLength(0);
  const open = page.getByRole('article', { name: 'Open leads by status' });
  const before = await open.innerText();
  await make(page, 'Lead', { LastName: 'Later', Company: 'Later Company', Status: 'Contacted' });
  await page.clock.setSystemTime(Date.now() + 5 * 60_000);
  await page.reload();
  await settled(page);
  await expect.poll(() => refreshed.length).toBe(1);
  await expect.poll(() => open.innerText()).not.toBe(before);
  await shot(page, 'dashboard-fresh');
});
