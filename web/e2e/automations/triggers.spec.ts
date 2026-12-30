import { expect, saveDesign, test, type Page, type Program } from '../support/test';
import { choose, onServer, open, openFlow } from './helpers';

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const names = (page: Page, name: string) => column(page, name).locator('.fb-order-name').allInnerTexts();
/** Three more automations before a lead is saved, and one after it with other paths. */
async function addFlows(program: Program): Promise<void> {
  const to = { connector: { targetReference: 'Set' } };
  const flow = (name: string, start: object, active = true) => saveDesign(program, 'flow', name.replaceAll(' ', '_'), name, {
    processType: 'AutoLaunchedFlow', start: { object: 'Lead', recordTriggerType: 'Update', ...to, ...start },
    variables: [{ name: 'done', dataType: 'Boolean' }], assignments: [{ name: 'Set', label: 'Set', assignmentItems: [{ assignToReference: 'done', operator: 'Assign', value: { booleanValue: true } }] }],
  }, active);
  await flow('My Draft', { triggerType: 'RecordBeforeSave' }, false);
  await flow('My First', { triggerType: 'RecordBeforeSave', recordTriggerType: 'CreateAndUpdate' });
  await flow('My Second', { triggerType: 'RecordBeforeSave' });
  await flow('My Later', { triggerType: 'RecordAfterSave', connector: undefined, scheduledPaths: [{ pathType: 'AsyncAfterCommit', ...to }, { name: 'Soon', label: 'Soon', offsetNumber: 3, offsetUnit: 'Days', timeSource: 'RecordTriggerEvent', ...to }] });
}
test.use({ own: true });

test('the Order of Automations shows the automations of an object as they run, and changes their order', async ({ page, program }) => {
  await addFlows(program);
  await open(page, '');
  await page.getByRole('button', { name: 'Order of Automations' }).click();
  await expect(page.getByRole('heading', { name: 'Fast Field Updates' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Object' })).toHaveValue('Lead');
  await choose(page.locator('.fb-order-filters'), 'Trigger', 'Updated');
  await expect.poll(() => names(page, 'Fast Field Updates')).toEqual(['Lead rating', 'My Draft', 'My First', 'My Second']);
  await expect(column(page, 'Fast Field Updates')).toContainText('This rule is part of the example and is fixed.');
  expect(await names(page, 'Run Asynchronously')).toEqual(['My Later']);
  await expect(column(page, 'Scheduled Paths')).toContainText('Soon: 3 Days After the record is saved');
  expect(await names(page, 'Actions and Related Records')).not.toContain('My Later');

  await column(page, 'Fast Field Updates').getByRole('button', { name: /^Edit Order/ }).click();
  const list = column(page, 'Fast Field Updates').getByRole('list', { name: 'Fast Field Updates' });
  const row = (label: string) => list.locator('.fb-order-card', { hasText: label });
  const order = async () => (await list.locator('.fb-order-card strong').allInnerTexts()).filter((t) => t.startsWith('My'));
  await expect(row('Lead rating')).toContainText("It can't be moved.");
  await expect(row('Lead rating').getByRole('textbox')).toHaveCount(0);
  await expect(row('Lead rating').locator('.fb-order-grip')).toHaveCount(0);
  await expect(column(page, 'Fast Field Updates').getByRole('button', { name: 'Update', exact: true })).toBeDisabled();

  await row('My Second').getByRole('button', { name: 'Move My Second' }).focus();
  await page.keyboard.press('Space');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(list.locator('.fb-order-card').first()).toContainText('My Second');
  await expect(page.getByLabel('Trigger Order of My Second')).toHaveValue('10');

  const from = (await row('My First').locator('.fb-order-grip').boundingBox())!;
  const to = (await row('My Draft').boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + 20, { steps: 4 });
  await page.mouse.move(to.x + 40, to.y + 3, { steps: 4 });
  await page.mouse.up();
  await expect.poll(order).toEqual(['My Second', 'My First', 'My Draft']);

  const box = page.getByLabel('Trigger Order of My Draft');
  await box.fill('2001');
  await expect(column(page, 'Fast Field Updates').getByRole('button', { name: 'Update', exact: true })).toBeDisabled();
  await box.fill('5');
  await box.press('Enter');
  await expect.poll(order).toEqual(['My Draft', 'My Second', 'My First']);
  await column(page, 'Fast Field Updates').getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByText('The order was updated.')).toBeVisible();
  expect((await names(page, 'Fast Field Updates')).filter((n) => n.startsWith('My'))).toEqual(['My Draft', 'My Second', 'My First']);
  expect(await onServer(page, 'My_Second')).toMatchObject({ version: 2, activeVersion: 2, body: { triggerOrder: 10 } });
  expect(await onServer(page, 'My_Draft')).toMatchObject({ version: 2, activeVersion: null, body: { triggerOrder: 5 } });

  await choose(page.locator('.fb-order-filters'), 'Status', /^Inactive/);
  await expect.poll(() => names(page, 'Fast Field Updates')).toEqual(['My Draft']);
  await page.getByRole('button', { name: 'My Draft' }).click();
  const details = page.getByRole('complementary', { name: 'Automation Details' });
  await expect(details).toContainText('My_Draft');
  await details.getByRole('button', { name: 'Open version 2' }).click();
  await expect(page.locator('.sf-builder-title')).toContainText('My Draft - V2');
});

test('Edit Order: past a locked automation with the keyboard, automations that are not shown, and a change that was saved first elsewhere', async ({ page, program, errors }) => {
  await addFlows(program);
  await open(page, '');
  await page.getByRole('button', { name: 'Order of Automations' }).click();
  const before = column(page, 'Fast Field Updates');
  const update = before.getByRole('button', { name: 'Update', exact: true });
  const edited = () => before.getByRole('list', { name: 'Fast Field Updates' }).locator('.fb-order-card strong').allInnerTexts();
  const move = async (label: string, key: string, times: number) => {
    await before.getByRole('button', { name: `Move ${label}` }).focus();
    await page.keyboard.press('Space');
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
    await page.keyboard.press('Space');
  };
  // On "Created", My Draft and My Second run on updates only, so they aren't here.
  await expect.poll(() => names(page, 'Fast Field Updates')).toEqual(['Lead rating', 'My First']);
  await before.getByRole('button', { name: /^Edit Order/ }).click();
  await move('My First', 'ArrowUp', 1);
  expect(await edited()).toEqual(['My First', 'Lead rating']);

  const { label, body } = (await onServer(page, 'My_First'))!;
  await saveDesign(program, 'flow', 'My_First', label, { ...body, description: 'Said in another window' });
  await update.click();
  await expect(before.getByRole('alert')).toContainText('version 2 was saved in the meantime');
  expect(errors.splice(0)).toEqual([expect.stringContaining('409')]);
  expect(await edited()).toEqual(['My First', 'Lead rating']);
  await expect(page.getByLabel('Trigger Order of My First')).toHaveValue('10');
  await update.click();
  await expect(page.getByText('The order was updated.')).toBeVisible();
  expect(await onServer(page, 'My_First')).toMatchObject({ version: 3, body: { triggerOrder: 10, description: 'Said in another window' } });

  await before.getByRole('button', { name: /^Edit Order/ }).click();
  await move('My First', 'ArrowDown', 2);
  expect(await edited()).toEqual(['Lead rating', 'My First']);
  await expect(before).toContainText(/This order also gives another number to (an )?automations? that (isn't|aren't) shown here: My (Draft|Second) \(Trigger Order [\d,]+\)/);
  await before.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => names(page, 'Fast Field Updates')).toEqual(['My First', 'Lead rating']);
});

test("it opens from the object's page and from the start of an automation", async ({ page }) => {
  await openFlow(page, 'Same_Company_Leads');
  await page.locator('.fb-canvas [data-element="$start"]').click();
  await page.getByRole('button', { name: 'Open the Order of Automations for Lead' }).click();
  await expect(column(page, 'Actions and Related Records').locator('.fb-order-name').first()).toBeVisible();
  await page.goto('/builder/objects/Lead');
  await page.getByRole('link', { name: 'Object Automations' }).click();
  await expect(page.getByRole('row', { name: /Leads of one company/ })).toContainText('After the record is saved');
  await page.getByRole('button', { name: 'Order of Automations' }).click();
  await expect(page.getByRole('combobox', { name: 'Object' })).toHaveValue('Lead');
});
