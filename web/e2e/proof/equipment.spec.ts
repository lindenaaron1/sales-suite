import { expect, onServer, settled, shot, test, type Locator, type Page } from '../support/test';
import { choose, drag, openPage, palette, properties, region, toolbar } from '../app-builder/helpers';
import { add, card, choose as pick, combo, panel, saveFirst, setLabel, tool, type } from '../automations/helpers';
import { choose as chooseInReport } from '../reports/helpers';

// The proof of the App Builder: an app "Equipment", made with the mouse and the keyboard only, on a new installation.
test.use({ start: 'empty', own: true });

const button = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true });
const strip = (page: Page) => page.getByRole('navigation', { name: 'Apps', exact: true });

async function newObject(page: Page, label: string, plural: string): Promise<void> {
  await page.goto('/builder/objects');
  await button(page, 'Create Custom Object').click();
  const made = page.getByRole('dialog', { name: 'New Custom Object' });
  await made.getByRole('textbox', { name: 'Label' }).first().fill(label);
  await made.getByRole('textbox', { name: /Plural Label$/ }).fill(plural);
  await button(made, 'Save').click();
  await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
}
async function newField(page: Page, object: string, kind: string, label: string, fill?: () => Promise<void>): Promise<void> {
  await page.goto(`/builder/objects/${object}/fields/new`);
  await page.getByRole('radio', { name: kind, exact: true }).check();
  await button(page, 'Next').first().click();
  if (kind === 'Lookup Relationship') { await choose(page, 'Related To', 'Machine'); await button(page, 'Next').first().click(); }
  await page.getByRole('textbox', { name: 'Field Label' }).fill(label);
  await fill?.();
  const save = button(page, 'Save').first();
  for (let i = 0; i < 4 && !(await save.isVisible()); i++) { await button(page, 'Next').first().click(); await settled(page); }
  await save.click();
  await expect.poll(async () => (await onServer(page, 'field', `${object}.${label.replaceAll(' ', '_')}__c`))?.label).toBe(label);
}

test('an app with two objects, fields, a list, a page, an automation and a report is made, activated, used, and still there after a restart', async ({ page, program }) => {
  test.setTimeout(600_000);
  await test.step('the objects and their fields', async () => {
    await newObject(page, 'Machine', 'Machines');
    await newField(page, 'Machine__c', 'Text', 'Place', async () => { await page.getByRole('textbox', { name: /^(\* )?Length$/ }).fill('80'); });
    await newField(page, 'Machine__c', 'Currency', 'Price');
    await newField(page, 'Machine__c', 'Date', 'Bought On');
    await newField(page, 'Machine__c', 'Picklist', 'Condition', async () => { await page.getByRole('textbox', { name: /values/i }).last().fill('Good\nWorn\nBroken'); });
    await newField(page, 'Machine__c', 'Checkbox', 'Insured');
    await newObject(page, 'Repair', 'Repairs');
    await newField(page, 'Repair__c', 'Lookup Relationship', 'Machine');
    await page.goto('/builder/objects/Machine__c/fields');
    await settled(page);
    await shot(page, 'equipment-1-fields');
  });

  await test.step('the list view', async () => {
    await page.goto('/builder/list-views');
    await choose(page, 'Object', 'Machine');
    await button(page, 'New').click();
    const made = page.getByRole('dialog', { name: 'New List View' });
    await made.getByRole('textbox', { name: 'List Name' }).fill('Worn machines');
    await button(made, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Worn machines' })).toBeVisible();
    const filters = page.getByRole('complementary', { name: 'Filters' });
    await button(filters, 'Add Filter').click();
    const filter = page.getByRole('dialog', { name: /New Filter/ });
    await choose(filter, 'Field', 'Condition');
    await filter.getByRole('combobox', { name: 'Value' }).click();
    await page.getByRole('option', { name: 'Worn', exact: true }).click();
    await page.keyboard.press('Escape');
    await button(filter, 'Done').click();
    await button(filters, 'Save').click();
    await expect.poll(async () => JSON.stringify((await onServer(page, 'listView', 'Machine__c.Worn_machines'))?.body['filters'])).toContain('Worn');
    await button(page, 'List View Controls').click();
    await page.getByRole('menuitem', { name: 'Select Fields to Display', exact: true }).click();
    const fields = page.getByRole('dialog', { name: 'Select Fields to Display' });
    for (const name of ['Condition', 'Place', 'Price']) {
      await fields.getByRole('option', { name, exact: true }).click();
      await fields.getByRole('button', { name: /Move selection to Visible Fields/ }).click();
    }
    await button(fields, 'Save').click();
    await expect(fields).toHaveCount(0);
    await settled(page);
    await shot(page, 'equipment-2-list');
  });

  await test.step('the record page: a tab and a related list', async () => {
    await page.goto('/builder/pages');
    await button(page, 'New').click();
    const wizard = page.getByRole('dialog', { name: 'Create a new page' });
    await wizard.getByText('Record Page', { exact: true }).click();
    await button(wizard, 'Next').click();
    await wizard.getByRole('textbox', { name: 'Label' }).fill('Machine page');
    await choose(wizard, 'Object', 'Machine');
    await button(wizard, 'Next').click();
    await button(wizard, 'Done').click();
    await expect(page.locator('.lb-canvas-page')).toBeVisible();
    await drag(page, palette(page, 'Highlights Panel'), region(page, 'header'));
    await drag(page, palette(page, 'Tabs'), region(page, 'main'));
    await palette(page, 'Record Detail').focus();
    const first = page.locator('.lb-canvas-page .lb-region').filter({ hasText: /^Add Component\(s\) Here$/ }).first();
    await first.click();
    await palette(page, 'Record Detail').focus();
    await page.keyboard.press('Enter');
    await drag(page, palette(page, 'Related List - Single'), region(page, 'sidebar'));
    const list = properties(page).getByRole('combobox', { name: /Related List$/ }).first();
    await list.click();
    await page.getByRole('option', { name: /Repairs/ }).first().click();
    await shot(page, 'equipment-3-page');
    await toolbar(page, 'Save').click();
    const said = page.getByRole('dialog', { name: 'Page Saved' });
    await button(said, 'Activate').click();
    const activation = page.getByRole('dialog', { name: /^Activation/ });
    await activation.getByRole('button', { name: /Assign as Org Default|Assign as Default/ }).first().click();
    const steps = page.getByRole('dialog', { name: /^Assign as/ });
    while (await button(steps, 'Next').isVisible()) await button(steps, 'Next').click();
    await button(steps, 'Save').click();
    await expect(steps).toHaveCount(0);
    await shot(page, 'equipment-4-activation');
  });

  await test.step('the automation: every new machine gets a first check', async () => {
    await page.goto('/builder/automations');
    await button(page, 'New Automation').click();
    await page.getByRole('radio', { name: /^Record-Triggered Automation/ }).check({ force: true });
    await button(page, 'Create').click();
    await expect(card(page, '$start')).toBeVisible();
    await combo(panel(page), 'Object').fill('Machine');
    await page.getByRole('option', { name: /^Machine/ }).first().click();
    await panel(page).getByText('A record is created', { exact: true }).click();
    await add(page, 'Create Records');
    await setLabel(panel(page), 'Plan the first check');
    await combo(panel(page), 'Object').fill('Repair');
    await page.getByRole('option', { name: /^Repair/ }).first().click();
    const row = panel(page).getByRole('group', { name: /^Field \d/ }).last();
    const field = async (name: string): Promise<void> => {
      await button(panel(page), 'Add Field').click();
      await combo(row, 'Field').fill(name);
      await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
    };
    await field('Repair Name');
    await type(row, 'Value', 'First check');
    await field('Machine');
    await combo(row, 'Value').fill('Triggering');
    await page.getByRole('option', { name: /^Triggering Machine/ }).first().click();
    await page.getByRole('option', { name: /^Machine ID|^Record ID/ }).first().click();
    await saveFirst(page, 'Plan a check');
    await tool(page, 'Activate').click();
    await expect(tool(page, 'Deactivate')).toBeVisible();
    await shot(page, 'equipment-5-automation');
  });

  await test.step('the report', async () => {
    await page.goto('/builder/reports/new-report');
    const create = page.getByRole('dialog', { name: 'Create Report' });
    await create.getByRole('link', { name: 'All', exact: true }).click();
    await button(create, 'Machines').click();
    await button(create, 'Start Report').first().click();
    await settled(page);
    await chooseInReport(page, 'Add group', 'Condition');
    await settled(page);
    await button(page, 'Save').click();
    const save = page.getByRole('dialog').last();
    await save.getByRole('textbox', { name: 'Report Name' }).fill('Machines by condition');
    await chooseInReport(save, 'Folder', 'Sales Reports');
    await button(save, 'Save').click();
    await expect(page.locator('.rp-bar h1').filter({ hasText: 'Machines by condition' })).toBeVisible();
  });

  await test.step('the app, its icon and its tabs', async () => {
    await page.goto('/builder/apps');
    await button(page, 'New App').click();
    const made = page.getByRole('dialog', { name: 'New App' });
    await made.getByRole('textbox', { name: 'App Name' }).fill('Equipment');
    await button(made, 'Save and Open').click();
    const look = page.getByRole('region', { name: 'In the strip at the left' });
    await look.getByRole('combobox', { name: 'Icon' }).click();
    await look.getByRole('combobox', { name: 'Icon' }).fill('company');
    await page.getByRole('option', { name: 'company', exact: true }).click();
    await page.getByRole('navigation', { name: 'App Settings' }).getByText('Navigation Items').click();
    for (const name of ['Machines', 'Repairs', 'Reports']) {
      await page.getByRole('option', { name, exact: true }).click();
      await page.getByRole('button', { name: /Move selection to Selected Items/ }).click();
    }
    await button(page, 'Save').click();
    await expect(button(page, 'Save')).toBeDisabled();
    const activate = button(page, 'Activate');
    if (await activate.isVisible()) await activate.click();
    await page.goto('/builder');
    await expect(strip(page).getByRole('link')).toHaveText([/App Builder$/, /Sales$/, /Equipment$/]);
    await shot(page, 'equipment-6-app');
  });

  await test.step('a machine is made in the app, and the automation does its work', async () => {
    await strip(page).getByRole('link', { name: 'Equipment' }).click();
    await settled(page);
    await page.getByRole('navigation', { name: 'Global' }).getByRole('link', { name: 'Machines', exact: true }).click();
    await settled(page);
    await button(page, 'New').first().click();
    const made = page.getByRole('dialog', { name: 'New Machine' });
    await made.getByLabel('Machine Name').fill('Forklift');
    await made.getByRole('textbox', { name: 'Place' }).fill('Hall 2');
    await made.getByRole('textbox', { name: 'Price' }).fill('12500');
    await made.getByRole('combobox', { name: 'Condition' }).click();
    await page.getByRole('option', { name: 'Worn', exact: true }).click();
    await shot(page, 'equipment-7-new-machine');
    await button(made, 'Save').click();
    await expect(page).toHaveURL(/\/apps\/Equipment\/r\/Machine__c\//);
    await expect(page.getByRole('heading', { name: 'Machine Forklift', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'First check' }).first()).toBeVisible();
    await expect(page.getByRole('tab').first()).toBeVisible();
    await settled(page);
    await shot(page, 'equipment-8-machine');

    await page.goto('/apps/Equipment/o/Machine__c/list?filterName=Worn_machines');
    await settled(page);
    await expect(page.getByRole('row').filter({ hasText: 'Forklift' })).toContainText('Hall 2');
    await page.getByRole('navigation', { name: 'Global' }).getByRole('link', { name: 'Reports', exact: true }).click();
    await page.getByRole('link', { name: 'Machines by condition' }).first().click();
    await settled(page);
    await expect(page.getByText('Forklift').first()).toBeVisible();
    await shot(page, 'equipment-9-report');
  });

  await test.step('after a restart everything the person made is still there, and works', async () => {
    const kept = [['app', 'Equipment'], ['object', 'Machine__c'], ['field', 'Machine__c.Condition__c'], ['listView', 'Machine__c.Worn_machines'], ['page', 'Machine_page'], ['flow', 'Plan_a_check'], ['report', 'Machines_by_condition']] as const;
    const read = async () => Promise.all(kept.map(async ([kind, name]) => { const design = await onServer(page, kind, name); return { kind, name, version: design?.version, active: design?.activeVersion, body: design?.body }; }));
    const before = await read();
    for (const { kind, name, version } of before) expect(version, `${kind} ${name}`).toBeGreaterThan(0);

    await page.goto('about:blank');
    await program.stop();
    await program.run();
    await page.goto('/');
    await expect(strip(page).getByRole('link')).toHaveText([/App Builder$/, /Sales$/, /Equipment$/]);
    expect(await read()).toEqual(before);

    // The machine from before: on the person's own page, with its tab and what the automation made.
    await page.goto('/apps/Equipment/o/Machine__c/list?filterName=Worn_machines');
    await settled(page);
    const row = page.getByRole('row').filter({ hasText: 'Forklift' });
    await expect(row).toContainText('Hall 2');
    await row.getByRole('link', { name: 'Forklift', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Machine Forklift', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'First check' }).first()).toBeVisible();
    await expect(page.getByRole('tab').first()).toBeVisible();
    await settled(page);
    await shot(page, 'equipment-10-after-restart');

    // The automation still works, and the report counts the new machine too.
    await page.goto('/apps/Equipment/o/Machine__c/list?filterName=Worn_machines');
    await settled(page);
    await button(page, 'New').first().click();
    const made = page.getByRole('dialog', { name: 'New Machine' });
    await made.getByLabel('Machine Name').fill('Crane');
    await made.getByRole('combobox', { name: 'Condition' }).click();
    await page.getByRole('option', { name: 'Worn', exact: true }).click();
    await button(made, 'Save').click();
    await expect(page.getByRole('heading', { name: 'Machine Crane', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'First check' }).first()).toBeVisible();
    await page.goto('/apps/Equipment/r/Report/Machines_by_condition/view');
    await settled(page);
    await expect(page.getByText('Forklift').first()).toBeVisible();
    await expect(page.getByText('Crane').first()).toBeVisible();
  });
});

test('a page of Sales is changed, the change is seen, and the old version comes back', async ({ page, program }) => {
  const { id } = await program.call<{ id: string }>('POST', '/records/Lead', { values: { LastName: 'Quill', Company: 'Quill Pens' } });
  const lead = `/sales/r/Lead/${id}/view`;
  await openPage(page);
  await drag(page, palette(page, 'Rich Text'), region(page, 'sidebar'));
  await properties(page).locator('[contenteditable]').click();
  await page.keyboard.type('Ask for the size of the shop');
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  await settled(page);
  await page.goto(lead);
  await expect(page.getByText('Ask for the size of the shop')).toBeVisible();
  await settled(page);
  await shot(page, 'changed-page');

  await page.goto('/builder/history');
  await settled(page);
  await shot(page, 'history');
  await openPage(page);
  await button(page, 'Pages').click();
  await page.getByRole('menuitem', { name: 'Versions and Restore' }).click();
  const versions = page.getByRole('dialog', { name: /Versions/ });
  await versions.getByRole('row').last().getByRole('button', { name: 'Restore' }).click();
  await versions.getByRole('button', { name: /^Restore version \d+$/ }).click();
  await expect(page.locator('.lb-canvas-page').getByText('Ask for the size of the shop')).toHaveCount(0);
  await page.goto(lead);
  await settled(page);
  await expect(page.getByRole('heading', { name: 'Lead Quill', exact: true })).toBeVisible();
  await expect(page.getByText('Ask for the size of the shop')).toHaveCount(0);
});
