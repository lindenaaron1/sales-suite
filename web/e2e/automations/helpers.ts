import { expect, onServer as designOnServer, programOf, type Locator, type Page } from '../support/test';
import type { Design } from '../../src/app-builder/engine';

/** Opens an address of the automations in the App Builder. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(`/builder/automations${path}`);
  await page.locator('.sf-area').first().waitFor();
}
export async function openFlow(page: Page, name: string): Promise<void> {
  await open(page, `/${name}`);
  await expect(card(page, '$start')).toBeVisible();
}
export async function newFlow(page: Page, type: string): Promise<void> {
  await open(page, '');
  await page.getByRole('button', { name: 'New Automation' }).click();
  await page.getByRole('radio', { name: new RegExp(`^${type}`) }).check({ force: true });
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(card(page, '$start')).toBeVisible();
}

/** An automation as the program has it now. */
export const onServer = (page: Page, name: string): Promise<Design | null> => designOnServer(page, 'flow', name) as unknown as Promise<Design | null>;
export const flowNames = async (page: Page): Promise<string[]> =>
  (await programOf(page).call<{ name: string }[]>('GET', '/builder/designs?kind=flow')).map((d) => d.name);

export const card = (page: Page, name: string): Locator => page.locator(`.fb-canvas [data-element="${name}"]`);
export const tool = (page: Page, name: string): Locator => page.getByRole('toolbar').getByRole('button', { name, exact: true });
export const panel = (page: Page): Locator => page.locator('.sf-panel_right');
export const left = (page: Page): Locator => page.locator('.sf-panel_left');

/** Adds an element at the n-th + of the canvas, as a person does. */
export async function add(page: Page, element: string, at = 0): Promise<void> {
  await page.locator('.fb-plus button').nth(at).click();
  await page.getByRole('dialog', { name: 'Add Element' }).getByRole('button', { name: element, exact: true }).click();
}

/** A label as a screen reader says it: a required box has a star before it. */
export const named = (label: string): RegExp => new RegExp(`^(\\* ?)?${label}$`);
export const combo = (scope: Locator, label: string): Locator => scope.getByRole('combobox', { name: named(label) });

/** Clicks the box that is drawn, as a person does: the real one is hidden, and a click on it lands beside it. */
export const tick = (scope: Locator, label: string | RegExp): Promise<void> => scope.locator('.slds-checkbox', { hasText: label }).locator('.slds-checkbox_faux').click();

/** Chooses in one of the look's dropdown lists. */
export async function choose(scope: Locator, label: string, option: string | RegExp): Promise<void> {
  await combo(scope, label).first().click();
  await scope.page().getByRole('option', { name: option }).first().click();
}
/** Types into a value box and leaves it. */
export async function type(scope: Locator, label: string, words: string, nth = 0): Promise<void> {
  const box = combo(scope, label).nth(nth);
  await box.fill(words);
  await box.press('Escape');
  await box.press('Enter');
}
export async function saveFirst(page: Page, label: string): Promise<void> {
  await tool(page, 'Save').click();
  const window_ = page.getByRole('dialog', { name: 'Save the automation' });
  await window_.getByLabel('Automation Label').fill(label);
  await window_.getByLabel('Automation Label').press('Tab');
  await window_.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.sf-builder-title')).toHaveText(`${label} - V1`);
}
export async function setLabel(scope: Locator, label: string): Promise<void> {
  const box = scope.getByRole('textbox', { name: named('Label') }).first();
  await box.fill(label);
  await box.press('Tab');
}
