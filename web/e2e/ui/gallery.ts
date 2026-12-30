import type { Locator, Page } from '@playwright/test';

export const GALLERY = '/src/ui/gallery/index.html';

/** Opens one view of the gallery and fails the test when the page logs an error. */
export async function open(page: Page, view: string, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(`${GALLERY}?view=${view}${query}`);
  await page.locator('.sf-area').first().waitFor();
  return errors;
}

export const css = (at: Locator, name: string): Promise<string> => at.first().evaluate((el, n) => getComputedStyle(el).getPropertyValue(n), name);

/** "#1B96FF" as the browser writes it. */
export function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}
