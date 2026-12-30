import type { Locator, Page } from '../support/test';

export const BUILDER = '/builder/reports';

/** Opens a list, types when it can be searched, and takes the entry. */
export async function choose(within: Page | Locator, label: string, option: string): Promise<void> {
  // A required field is called "* Folder".
  const box = within.getByRole('combobox', { name: new RegExp(`^(\\* ?)?${label}$`) });
  await box.click();
  const page = 'page' in within ? within.page() : within;
  if (await box.getAttribute('readonly') === null) await box.fill(option);
  await page.getByRole('option').filter({ hasText: option }).first().click();
}
