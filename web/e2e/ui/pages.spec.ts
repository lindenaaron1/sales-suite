import { expect, test } from '@playwright/test';
import { open } from './gallery';

const VIEWS = ['record', 'list', 'fields', 'parts', 'surfaces', 'data', 'kanban', 'split', 'charts', 'builder'];

// SHOTS=<folder> also keeps a picture of every page to look at.
for (const view of VIEWS) {
  test(`the ${view} page draws without an error`, async ({ page }) => {
    const errors = await open(page, view);
    await page.waitForLoadState('networkidle');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${view}.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
}
