import { expect, test } from '../support/test';
import { card, flowNames, left, named, onServer, open, openFlow, panel, tool } from './helpers';

const LOCKED = ['Lead_Before_Save', 'Same_Company_Leads'];
const REASON = 'This rule is part of the example and is fixed.';

test('the list says what each automation is and how it runs', async ({ page }) => {
  await open(page, '');
  const row = page.getByRole('row', { name: /Review_Lead/ });
  await expect(row).toContainText('Screen Automation');
  await expect(row).toContainText('Active');
});

test('every automation opens, draws and saves as it was', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, '');
  await expect(page.getByRole('row', { name: /Review_Lead/ })).toBeVisible();
  const names = await flowNames(page);
  expect(names.length).toBeGreaterThanOrEqual(6);
  for (const name of names) {
    await page.getByRole('link', { name: 'App Builder' }).or(page.getByRole('button', { name: 'Back' })).first().waitFor();
    await openFlow(page, name);
    const before = (await onServer(page, name))!;
    // A click on every card opens every panel; none of them may change anything.
    const cards = page.locator('.fb-canvas [data-element] .fb-card-main');
    for (let i = 0; i < await cards.count(); i += 1) {
      await cards.nth(i).evaluate((el: HTMLElement) => el.click());
      await expect(panel(page)).toBeVisible();
    }
    await expect(tool(page, 'Undo')).toBeDisabled();
    await expect(tool(page, 'Save')).toBeDisabled();
    if (LOCKED.includes(name)) continue;
    await tool(page, 'Save As New Version').click();
    const as = page.getByRole('dialog', { name: 'Save as' });
    await as.getByLabel('Description').fill('Opened and saved.');
    await as.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(`${before.label} - V2`)).toBeVisible();
    const after = (await onServer(page, name))!;
    expect(after.version).toBe(2);
    expect(after.activeVersion).toBe(before.activeVersion);
    expect(after.body, name).toEqual({ ...before.body, description: 'Opened and saved.' });
  }
});

test('a locked automation can only be looked at, and says why', async ({ page }) => {
  await openFlow(page, 'Same_Company_Leads');
  await expect(page.locator('.lb-builder-middle')).toContainText(REASON);
  await expect(page.locator('.fb-plus')).toHaveCount(0);
  await expect(tool(page, 'Deactivate')).toBeDisabled();
  await page.locator('.fb-card-main').nth(1).click();
  await expect(panel(page).getByRole('textbox', { name: named('Label') }).first()).toBeDisabled();
  await page.keyboard.press('Delete');
  await expect(tool(page, 'Undo')).toBeDisabled();
});

test('a locked rule inside an editable automation is refused with the reason', async ({ page }) => {
  await openFlow(page, 'Review_Lead');
  const locked = page.locator('.fb-card:has(.fb-card-lock)').first();
  if (await locked.count()) {
    await locked.locator('.fb-card-main').click();
    await expect(panel(page).locator('.fb-lock')).toBeVisible();
  }
  await left(page).getByRole('tab', { name: 'Manager' }).click();
  await left(page).getByRole('button', { name: 'Details of fClosed' }).click();
  const window_ = page.getByRole('dialog', { name: /Resource|Formula/ });
  await expect(window_.getByRole('note')).toHaveText(REASON);
  await expect(window_.getByRole('textbox', { name: named('Formula') })).not.toBeEditable();
});

test('an automation that runs before the save says why Update Records is missing', async ({ page }) => {
  await openFlow(page, 'Lead_Before_Save');
  await expect(left(page).getByRole('button', { name: 'Update Records', exact: true })).toHaveCount(0);
  await expect(left(page)).toContainText('add an Assignment that sets a field of $Record');
});

test('the Manager lists what is in the automation, with counts and Details', async ({ page }) => {
  await openFlow(page, 'Review_Lead');
  await left(page).getByRole('tab', { name: 'Manager' }).click();
  await expect(left(page)).toContainText('Choices (5)');
  await expect(left(page)).toContainText('Decision Outcomes (6)');
  await expect(left(page)).toContainText('Lead from Get Lead');
  await left(page).getByPlaceholder('Search this automation...').fill('fTask');
  await expect(left(page).getByText('fTaskNote')).toBeVisible();
  await expect(left(page).getByText('fClosed', { exact: true })).toHaveCount(0);
  await left(page).getByPlaceholder('Search this automation...').fill('Open Task');
  await left(page).getByRole('button', { name: 'Details of Has Open Task' }).first().click();
  await expect(card(page, 'Dec_Pending')).toHaveClass(/fb-card_on/);
});

test('the colors of the header and of a chosen element', async ({ page }) => {
  await openFlow(page, 'Tell_Owner');
  const style = (selector: string, property: string): Promise<string> => page.locator(selector).first().evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), property);
  expect(await style('.sf-builder-header', 'background-color')).toBe('rgb(3, 45, 96)');
  await page.locator('.fb-card-main').nth(1).click();
  expect(await style('.fb-card_on', 'border-top-color')).toBe('rgb(1, 118, 211)');
  expect(await style('.fb-card_on', 'box-shadow')).toContain('rgb(26, 185, 255)');
});
