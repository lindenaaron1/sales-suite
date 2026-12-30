import { expect, onServer, settled, type Locator, type Page } from '../support/test';

export { onServer };

export const LEAD_PAGE = 'Lead_Record_Page';

/** Opens an address of the App Builder. */
export async function open(page: Page, path = ''): Promise<void> {
  await page.goto(`/builder${path}`);
  await page.locator('.sf-area').first().waitFor();
  await settled(page);
}

export async function openPage(page: Page, name = LEAD_PAGE): Promise<void> {
  await open(page, `/pages/${name}`);
  await expect(page.locator('.lb-canvas-page')).toBeVisible();
}

export interface SavedPage {
  readonly flexiPageRegions: readonly { readonly name: string; readonly itemInstances: readonly { readonly componentInstance?: { readonly componentName: string; readonly identifier: string; readonly visibilityRule?: unknown } }[] }[];
}
export const componentsIn = (body: object, region: string): readonly string[] =>
  (body as SavedPage).flexiPageRegions.find((r) => r.name === region)?.itemInstances.map((i) => i.componentInstance?.componentName ?? '') ?? [];

/** Drags with the mouse in small steps, as a hand does. */
export async function drag(page: Page, from: Locator, to: Locator, at: 'top' | 'bottom' = 'top'): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 3, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 3 + 12, a.y + a.height / 2 + 6, { steps: 3 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, at === 'top' ? b.y + 6 : b.y + b.height - 6, { steps: 12 });
  // A hand rests a moment before it lets go: the page shows where the part will land.
  await page.waitForTimeout(150);
  await page.mouse.up();
}

export const toolbar = (page: Page, name: string): Locator => page.getByRole('toolbar').getByRole('button', { name, exact: true });
export const palette = (page: Page, name: string): Locator => page.getByRole('complementary', { name: 'Components and fields' }).getByRole('button', { name, exact: true });
export const properties = (page: Page): Locator => page.getByRole('complementary', { name: 'Properties' });
export const region = (page: Page, name: string): Locator => page.locator(`[data-dnd-drop="${name}"]`);

/** Chooses in one of the look's dropdown lists. */
export async function choose(scope: Page | Locator, label: string, option: string): Promise<void> {
  // A required field's star is part of its name.
  await scope.getByRole('combobox', { name: new RegExp(`^(\\* ?)?${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).click();
  const page = 'page' in scope ? scope.page() : scope;
  await page.getByRole('option', { name: option, exact: true }).click();
}
