import { expect, test, type Locator, type Page, shot } from '../support/test';
import { inDatabase } from '../support/server';
import { choose, drag, onServer, open } from './helpers';

test.use({ own: true });

const button = (scope: Page | Locator, name: string): Locator => scope.getByRole('button', { name, exact: true });
/** A box by its label. The label of a required one starts with a star. */
const box = (scope: Page | Locator, name: string): Locator => scope.getByRole('textbox', { name: new RegExp(`^(\\* )?${name}$`) });
const slot = (page: Page, field: string): Locator => page.locator('.ob-slot').filter({ hasText: field });

test('Objects and Fields: the list, the menu of an object, and its details', async ({ page }) => {
  await open(page, '/objects');
  await expect(page.getByRole('link', { name: 'Lead', exact: true })).toBeVisible();
  await shot(page, 'object-manager');
  await page.getByRole('link', { name: 'Lead', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
  await shot(page, 'object-details');
  const menu = page.getByRole('navigation', { name: 'Lead pages' });
  for (const [entry, title] of [
    ['Fields & Relationships', 'Fields & Relationships'], ['Page Layouts', 'Page Layouts'], ['Record Pages', 'Record Pages'], ['Buttons, Links, and Actions', 'Buttons, Links, and Actions'],
    ['Compact Layouts', 'Compact Layouts'], ['Object Limits', 'Object Limits'], ['Search Layouts', 'Search Layouts'], ['List View Button Layout', 'List View Button Layout'], ['Validation Rules', 'Validation Rules'], ['Path Settings', 'Path Settings'],
  ] as const) {
    await menu.getByRole('link', { name: entry, exact: true }).click();
    await expect(page.getByRole('main').getByRole('heading', { name: title }).first()).toBeVisible();
    await shot(page, `object-${entry.toLowerCase().replace(/[^a-z]+/g, '-')}`);
  }
});

test('a new object brings its layout, its list and its page', async ({ page }) => {
  await open(page, '/objects');
  await page.getByRole('button', { name: /Create|New/ }).first().click();
  const made = page.getByRole('dialog', { name: 'New Custom Object' });
  await made.getByRole('textbox', { name: 'Label' }).first().fill('Client Meeting');
  await box(made, 'Plural Label').fill('Client Meetings');
  await expect(box(made, 'Record Name')).toHaveValue('Client Meeting Name');
  await shot(page, 'object-new');
  await button(made, 'Save').click();
  await expect(page.getByRole('heading', { name: 'Client Meeting', exact: true })).toBeVisible();
  expect(await onServer(page, 'layout', 'Client_Meeting__c.Client Meeting Layout')).not.toBeNull();
  expect(await onServer(page, 'listView', 'Client_Meeting__c.All')).not.toBeNull();
});

test('an object is deleted after a tick, waits under Deleted Objects, and comes back', async ({ page }) => {
  await open(page, '/objects');
  await button(page, 'Create Custom Object').click();
  const made = page.getByRole('dialog', { name: 'New Custom Object' });
  await made.getByRole('textbox', { name: 'Label' }).first().fill('Throw Away');
  await box(made, 'Plural Label').fill('Throw Aways');
  await button(made, 'Save').click();
  await button(page, 'Delete').click();
  const asked = page.getByRole('dialog', { name: 'Delete Custom Object' });
  await expect(asked.getByText('No records')).toBeVisible();
  await expect(button(asked, 'Delete')).toBeDisabled();
  await shot(page, 'object-delete');
  await asked.getByText('Yes, I want to delete the custom object.').click();
  await button(asked, 'Delete').click();
  await expect(page.getByRole('heading', { name: 'Objects and Fields' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Throw Away', exact: true })).toHaveCount(0);
  await button(page, 'Deleted Objects').click();
  await shot(page, 'object-bin');
  await button(page, 'Undelete Throw Away').click();
  await button(page.getByRole('dialog', { name: 'Deleted Objects' }), 'Close').last().click();
  await expect(page.getByRole('link', { name: 'Throw Away', exact: true })).toBeVisible();
});

const TYPES: readonly { readonly type: string; readonly fill?: (page: Page) => Promise<void> }[] = [
  { type: 'Auto Number', fill: async (p) => { await box(p, 'Display Format').fill('A-{0000}'); } },
  { type: 'Checkbox' }, { type: 'Currency' }, { type: 'Date' }, { type: 'Date/Time' }, { type: 'Email' }, { type: 'Geolocation' }, { type: 'Number' }, { type: 'Percent' }, { type: 'Phone' },
  { type: 'Picklist', fill: async (p) => { await p.getByRole('textbox', { name: /values/i }).last().fill('Good\nBad'); } },
  { type: 'Picklist (Multi-Select)', fill: async (p) => { await p.getByRole('textbox', { name: /values/i }).last().fill('Good\nBad'); } },
  { type: 'Text', fill: async (p) => { await box(p, 'Length').fill('80'); } }, { type: 'Text Area' }, { type: 'Text Area (Long)' }, { type: 'Text Area (Rich)' },
  { type: 'Text (Encrypted)', fill: async (p) => { await box(p, 'Length').fill('80'); } }, { type: 'Time' }, { type: 'URL' },
];
test('a field of every type goes through the wizard onto the layout', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, '/objects/Lead/fields/new');
  await shot(page, 'field-types');
  for (const { type, fill } of TYPES) {
    const label = `Made ${type.replace(/[^A-Za-z]+/g, ' ').trim()}`;
    const name = `${label.replace(/ /g, '_')}__c`;
    await page.getByRole('radio', { name: type, exact: true }).check();
    await button(page, 'Next').first().click();
    await page.getByRole('textbox', { name: 'Field Label' }).fill(label);
    await fill?.(page);
    if (type === 'Picklist') await shot(page, 'field-details');
    await button(page, 'Next').first().click();
    if (type === 'Picklist') await shot(page, 'field-layouts');
    await button(page, 'Save & New').first().click();
    await expect.poll(() => onServer(page, 'field', `Lead.${name}`), `the field ${type}`).not.toBeNull();
    await expect(page.getByRole('radio', { name: type, exact: true })).toBeVisible();
  }
  const layout = JSON.stringify((await onServer(page, 'layout', 'Lead.Lead Layout'))!.body);
  for (const { type } of TYPES) expect(layout).toContain(`Made_${type.replace(/[^A-Za-z]+/g, ' ').trim().replace(/ /g, '_')}__c`);
});

test('a formula field: insert a field, a function, Check Syntax, and a mistake said in words', async ({ page }) => {
  await open(page, '/objects/Lead/fields/new');
  await page.getByRole('radio', { name: 'Formula', exact: true }).check();
  await button(page, 'Next').first().click();
  await page.getByRole('textbox', { name: 'Field Label' }).fill('Revenue per person');
  await page.getByRole('radio', { name: 'Number', exact: true }).check();
  await button(page, 'Next').first().click();
  const source = page.locator('.ob-formula-text textarea, textarea.ob-formula-text').first();
  await source.fill('');
  await page.getByRole('searchbox', { name: 'Search functions' }).fill('addm');
  await expect(button(page, 'Insert Selected Function')).toBeDisabled();
  await page.getByRole('option', { name: 'ADDMONTHS' }).click();
  await button(page, 'Insert Selected Function').click();
  await expect(source).toHaveValue(/^ADDMONTHS\(/);
  await source.fill('AnnualRevenue / ');
  await button(page, 'Check Syntax').click();
  await expect(page.locator('.ob-bad')).toBeVisible();
  await shot(page, 'formula-error');
  await button(page, 'Next').first().click();
  await expect(page.getByText('Error: Invalid Data.', { exact: false })).toBeVisible();
  await source.fill('IF(NumberOfEmployees > 0, AnnualRevenue / NumberOfEmployees, 0)');
  await button(page, 'Check Syntax').click();
  await expect(page.locator('.ob-good')).toContainText('No syntax errors');
  await shot(page, 'formula');
  await button(page, 'Next').first().click();
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'field', 'Lead.Revenue_per_person__c'))?.body['formula']).toContain('IF(NumberOfEmployees');
});

test('a deleted field leaves the layout, waits 15 days, and comes back', async ({ page }) => {
  await open(page, '/objects/Lead/fields/new');
  await page.getByRole('radio', { name: 'Checkbox', exact: true }).check();
  await button(page, 'Next').first().click();
  await page.getByRole('textbox', { name: 'Field Label' }).fill('Throw away');
  await button(page, 'Next').first().click();
  await button(page, 'Save').first().click();
  await page.getByRole('searchbox', { name: 'Quick Find' }).or(page.getByRole('textbox', { name: 'Quick Find' })).fill('Throw away');
  await page.getByRole('link', { name: 'Throw away', exact: true }).click();
  await shot(page, 'field-detail');
  await button(page, 'Delete').first().click();
  const asked = page.getByRole('dialog', { name: 'Delete Custom Field' });
  await shot(page, 'field-delete');
  const agree = asked.getByRole('checkbox');
  if (await agree.count()) await agree.check();
  await button(asked, 'Delete').click();
  await expect.poll(() => onServer(page, 'field', 'Lead.Throw_away__c')).toBeNull();
  await button(page, 'Deleted Fields').click();
  await shot(page, 'field-bin');
  const deleted = page.getByRole('dialog', { name: /Deleted Fields$/ });
  await expect(deleted).toContainText('After 15 days they are erased by themselves, except what your AI deleted.');
  const line = deleted.getByRole('row', { name: /Throw away/ });
  await expect(line).not.toContainText('Never by itself');
  // The same field, deleted by an AI program: it has no day on which it is erased.
  await page.route(/\/api\/crm\/builder\/bin(\?|$)/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: ((await answer.json()) as object[]).map((b) => ({ ...b, expiresAt: null, throughAi: true })) });
  });
  await button(deleted, 'Close').last().click();
  await button(page, 'Deleted Fields').click();
  await expect(line).toContainText('Never by itself');
  await shot(page, 'field-bin-ai');
  await open(page, '/bin');
  await expect(page.getByText('Deleted designs stay here. After 15 days they are erased by themselves, except what your AI deleted.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Throw away/ })).toContainText('Never by itself');
  await shot(page, 'bin-ai');
  await open(page, '/objects/Lead/fields');
  await button(page, 'Deleted Fields').click();
  await button(page, 'Undelete Throw away').click();
  await expect.poll(() => onServer(page, 'field', 'Lead.Throw_away__c')).not.toBeNull();
});

test('Replace puts another value in the records of a picklist', async ({ page, program }) => {
  const normal = async (): Promise<number> => (await program.call<{ records: unknown[] }>('POST', '/query', { object: 'Task', fields: ['Id'], filters: [{ field: 'Priority', operator: 'equals', value: 'Normal' }] })).records.length;
  const before = await normal();
  expect(before).toBeGreaterThan(1);
  await open(page, '/objects/Task/fields/Priority');
  await button(page, 'Replace').click();
  const asked = page.getByRole('dialog', { name: 'Replace a Value of Priority' });
  await button(asked, 'Replace').click();
  await expect(asked.getByText('Complete this field.')).toBeVisible();
  await box(asked, 'Value to replace').fill('Normal');
  await choose(asked, 'New Value', 'High');
  await shot(page, 'field-replace');
  await button(asked, 'Replace').click();
  await expect(asked).toBeHidden();
  await expect(page.getByText(`"Normal" was replaced in ${before} records.`)).toBeVisible();
  expect(await normal()).toBe(0);
});

test('a field that is used says where, and is not deleted', async ({ page }) => {
  await open(page, '/objects/Lead/fields/Rating');
  await button(page, 'Where is this used?').click();
  await expect(page.getByRole('dialog').getByRole('listitem').first()).toBeVisible();
  await shot(page, 'field-uses');
  await button(page.getByRole('dialog'), 'OK').click();
});

test('a field is taken out of a list view beside its line, and a rule says why it has to stay', async ({ page, program }) => {
  await open(page, '/objects');
  await program.call('POST', '/builder/fields/Lead', { name: 'Crate__c', label: 'Crate', body: { type: 'Text', length: 20 } });
  await program.call('POST', '/builder/designs', { kind: 'listView', name: 'Lead.Crates', label: 'Crates', body: { label: 'Crates', columns: ['Name', 'Crate__c'], filters: [], filterScope: 'Everything' } });
  await program.call('POST', '/builder/designs', { kind: 'validationRule', name: 'Lead.Crate_Rule', label: 'Crate Rule', body: { active: true, errorConditionFormula: 'LEN(Crate__c) > 15', errorMessage: 'Too long.' } });
  await page.getByRole('link', { name: 'Lead', exact: true }).click();
  await page.getByRole('link', { name: 'Fields & Relationships', exact: true }).click();
  await page.getByRole('link', { name: 'Crate', exact: true }).click();
  await button(page, 'Delete').click();
  const asked = page.getByRole('dialog', { name: 'Delete Custom Field' });
  await expect(asked.getByRole('listitem').filter({ hasText: 'Crate Rule' })).toContainText('Change or delete the rule itself.');
  await shot(page, 'field-take-out');
  await button(asked, 'Remove it from Crates').click();
  await expect(asked.getByRole('listitem').filter({ hasText: 'Crates' })).toHaveCount(0);
  await expect(page.getByText('"Crate" was removed from "Crates".')).toBeVisible();
  expect((await onServer(page, 'listView', 'Lead.Crates'))!.body['columns']).toEqual(['Name']);
  await expect(asked.getByRole('listitem')).toHaveCount(1);
});

test('the page layout: drag a field, make it required, add a section, undo, save, restore from History', async ({ page }) => {
  await open(page, '/objects/Lead/page-layouts');
  await page.getByRole('link', { name: 'Lead Layout' }).click();
  await expect(page.getByRole('heading', { name: 'Lead Sample' })).toBeVisible();
  await shot(page, 'layout-editor');
  const first = page.locator('.ob-slots').first();
  const before = await first.locator('.ob-slot').count();
  const palette = page.getByRole('complementary', { name: 'Palette' });
  await drag(page, button(palette, 'Blank Space'), first.locator('.ob-slot').first());
  await expect(first.locator('.ob-slot')).toHaveCount(before + 1);
  await button(page, 'Undo').click();
  await expect(first.locator('.ob-slot')).toHaveCount(before);
  await button(page, 'Redo').click();

  await slot(page, 'Website').first().hover();
  await button(page, 'Website properties').click();
  const props = page.getByRole('dialog', { name: 'Field Properties' });
  await props.locator('.slds-checkbox_faux').last().click();
  await expect(props.getByRole('checkbox', { name: 'Required' })).toBeChecked();
  await shot(page, 'layout-field-properties');
  await button(props, 'OK').click();

  await button(palette, 'Section').focus();
  await page.keyboard.press('Enter');
  const section = page.getByRole('dialog', { name: 'Section Properties' });
  await section.getByRole('textbox', { name: 'Section Name' }).fill('My own section');
  await section.getByText('1-Column', { exact: true }).click();
  await expect(section.getByRole('radio', { name: '1-Column' })).toBeChecked();
  await shot(page, 'layout-section-properties');
  await button(section, 'OK').click();
  await expect(page.getByRole('region', { name: 'My own section' })).toBeVisible();
  await button(page, 'Quick Save').click();
  await expect(button(page, 'Quick Save')).toBeDisabled();
  const saved = (await onServer(page, 'layout', 'Lead.Lead Layout'))!;
  const sections = saved.body['layoutSections'] as unknown as { label: string; style: string; layoutColumns: { layoutItems?: { field?: string; behavior?: string }[] }[] }[];
  expect(sections[0]).toMatchObject({ label: 'My own section', style: 'OneColumn' });
  expect(sections.flatMap((s) => s.layoutColumns.flatMap((c) => c.layoutItems ?? [])).find((i) => i.field === 'Website')?.behavior).toBe('Required');

  await button(page, 'Preview').click();
  await expect(page.getByRole('dialog', { name: /Preview/ })).toBeVisible();
  await shot(page, 'layout-preview');
  await button(page.getByRole('dialog'), 'Close').last().click();

  await page.getByRole('button', { name: /^Back/ }).click();
  await page.getByRole('row').filter({ hasText: 'Lead Layout' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Versions' }).click();
  await button(page.getByRole('dialog'), 'Restore').first().click();
  await button(page.getByRole('dialog'), 'Restore version 1').click();
  await expect.poll(async () => ((await onServer(page, 'layout', 'Lead.Lead Layout'))!.body['layoutSections'] as { label: string }[])[0]!.label).not.toBe('My own section');
});

test('a second page layout waits until the object uses it, and the one in use is not deleted', async ({ page }) => {
  await open(page, '/objects/Lead/page-layouts');
  await button(page, 'New').click();
  const made = page.getByRole('dialog', { name: 'Create New Page Layout' });
  await choose(made, 'Existing Page Layout', 'Lead Layout');
  await box(made, 'Page Layout Name').fill('A first layout');
  await button(made, 'Save').click();
  await page.getByRole('button', { name: /^Back/ }).click();
  const row = (name: string): Locator => page.getByRole('row').filter({ hasText: name });
  await expect(row('Lead Layout').getByTitle('Used by the app: yes')).toBeVisible();
  await expect(row('A first layout').getByTitle('Used by the app: yes')).toHaveCount(0);

  await button(page, 'Page Layout Assignment').click();
  const asked = page.getByRole('dialog', { name: 'Page Layout Assignment' });
  await choose(asked, 'Page Layout Used by the App', 'A first layout');
  await shot(page, 'layout-assignment');
  await button(asked, 'Save').click();
  await expect(row('A first layout').getByTitle('Used by the app: yes')).toBeVisible();
  expect((await onServer(page, 'object', 'Lead'))!.body['layoutAssignment']).toBe('A_first_layout');

  await row('A first layout').getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const refused = page.getByRole('dialog', { name: /^Delete/ });
  await expect(refused.getByText(/is used, so it can't be deleted/)).toBeVisible();
  await shot(page, 'layout-in-use');
  await button(refused, 'OK').click();
});

test('a new page layout holds what every record needs, and that stays on it', async ({ page }) => {
  await open(page, '/objects/Opportunity/page-layouts');
  await button(page, 'New').click();
  const made = page.getByRole('dialog', { name: 'Create New Page Layout' });
  await box(made, 'Page Layout Name').fill('Opportunity Layout');
  await button(made, 'Save').click();
  await expect(made.getByText('There is already a page layout named "Opportunity Layout".')).toBeVisible();
  await box(made, 'Page Layout Name').fill('Short');
  await button(made, 'Save').click();
  await expect(slot(page, 'Opportunity Name')).toBeVisible();
  await expect(button(page, 'Remove Opportunity Name')).toHaveCount(0);
  await button(page, 'Remove section Information').click();
  await expect(page.getByText(/which every page layout needs/)).toBeVisible();
  await expect(slot(page, 'Opportunity Name')).toBeVisible();
  await shot(page, 'layout-new-short');
});

test('a two-list window keeps the keyboard on the row that moved', async ({ page }) => {
  await open(page, '/objects/Lead/search-layouts');
  await button(page, 'Edit Lookup Dialogs').click();
  const asked = page.getByRole('dialog', { name: 'Edit Lookup Dialogs' });
  const first = asked.getByRole('listbox').first().getByRole('option').first();
  const name = (await first.textContent())!;
  await first.click();
  await page.keyboard.press('Control+ArrowRight');
  const there = asked.getByRole('listbox').last().getByRole('option', { name, exact: true });
  await expect(there).toBeFocused();
  await page.keyboard.press('Control+ArrowLeft');
  await expect(there).toHaveCount(0);
  await expect(asked.getByRole('listbox').first().getByRole('option', { name, exact: true })).toBeFocused();
});

test('related lists and actions of the layout', async ({ page }) => {
  await open(page, '/objects/Lead/page-layouts/Lead%20Layout');
  const menu = page.getByRole('navigation', { name: 'Categories' });
  await menu.getByText('Related Lists', { exact: true }).click();
  await shot(page, 'layout-related-lists');
  await menu.getByText('All Actions', { exact: true }).click();
  const strip = page.getByRole('list', { name: 'Actions' });
  const count = await strip.locator('.ob-chip').count();
  const tile = page.getByRole('complementary', { name: 'Palette' }).locator('.ob-tile:not([aria-disabled])').first();
  await tile.focus();
  await page.keyboard.press('Enter');
  await expect(strip.locator('.ob-chip')).toHaveCount(count + 1);
  await page.keyboard.press('Control+z');
  await expect(strip.locator('.ob-chip')).toHaveCount(count);

  await button(page, 'Open Activities properties').click();
  const list = page.getByRole('dialog', { name: 'Related List Properties - Open Activities' });
  const shown = list.getByRole('group', { name: 'Standard Buttons' });
  await expect(shown.getByRole('checkbox', { name: 'New' })).toBeChecked();
  await shown.getByText('New', { exact: true }).click();
  await expect(shown.getByRole('checkbox', { name: 'New' })).not.toBeChecked();
  await shot(page, 'layout-list-properties');
  await button(list, 'OK').click();
  await button(page, 'Quick Save').click();
  await expect.poll(async () => ((await onServer(page, 'layout', 'Lead.Lead Layout'))!.body['relatedLists'] as { relatedList: string; excludeButtons?: string[] }[]).find((l) => l.relatedList === 'RelatedActivityList')?.excludeButtons).toEqual(['New']);
});

test('a new action: its information, its layout, a predefined value; a button', async ({ page }) => {
  await open(page, '/objects/Lead/actions');
  await shot(page, 'actions');
  await button(page, 'New Action').click();
  await choose(page, '* Action Type', 'Update a Record');
  await box(page, 'Label').fill('Set the city');
  await shot(page, 'action-new');
  await button(page, 'Save').first().click();
  await expect(page.getByRole('heading', { name: 'Action Layout Editor' })).toBeVisible();
  await button(page.getByRole('complementary', { name: 'Palette' }), 'City').focus();
  await page.keyboard.press('Enter');
  await expect(slot(page, 'City')).toBeVisible();
  await button(page, 'New').click();
  const preset = page.getByRole('dialog', { name: 'Predefined Field Value' });
  await choose(preset, '* Field Name', 'State/Province');
  await preset.getByRole('textbox', { name: 'Value' }).fill('OH');
  await button(preset, 'OK').click();
  await shot(page, 'action-layout');
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'quickAction', 'Lead.Set_the_city'))?.body).toMatchObject({ type: 'Update', fieldOverrides: [{ field: 'State', literalValue: 'OH' }] });

  await open(page, '/objects/Lead/buttons/new');
  await box(page, 'Label').fill('Company search');
  await page.getByRole('textbox', { name: 'URL' }).fill('javascript:alert(1)');
  await button(page, 'Save').first().click();
  await expect(page.getByText('Start with https://')).toBeVisible();
  await page.getByRole('textbox', { name: 'URL' }).fill('https://example.com/?q={!Lead.Company}');
  await shot(page, 'button-new');
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'button', 'Lead.Company_search'))?.body['url']).toBe('https://example.com/?q={!Lead.Company}');
});

test('what is locked opens and says why', async ({ page, program }) => {
  const reason = 'This field belongs to the program.';
  await program.call('POST', '/builder/fields/Lead', { name: 'Fixed__c', label: 'Fixed', body: { type: 'Text', length: 20 } });
  await inDatabase(program.installation, "UPDATE crm_designs SET locked = true, lock_reason = $1 WHERE name IN ('Lead.Fixed__c', 'Task.Defer')", [reason]);
  await program.stop();
  await program.run();
  await open(page, '/objects/Lead/fields/Fixed__c');
  await expect(page.getByText(reason).first()).toBeVisible();
  await expect(button(page, 'Edit')).toBeDisabled();
  await expect(button(page, 'Delete')).toHaveCount(0);
  await shot(page, 'locked-field');
  await open(page, '/objects/Task/actions/Defer');
  await expect(page.getByRole('heading', { name: 'Predefined Field Values' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Predefined Field Values' }).getByRole('button')).toHaveCount(0);
  await expect(page.getByText(reason).first()).toBeVisible();
  await expect(button(page, 'Delete')).toHaveCount(0);
  await shot(page, 'locked-action');
});

test('a validation rule is checked by the server before it is saved', async ({ page }) => {
  await open(page, '/objects/Lead/validation-rules/new');
  await page.getByRole('textbox', { name: 'Rule Label' }).fill('City is needed');
  await page.getByRole('textbox', { name: 'Error Condition Formula' }).fill('ISBLANK(City)');
  await page.getByRole('textbox', { name: 'Error Message' }).fill('Enter the city.');
  await button(page, 'Check Syntax').click();
  await expect(page.locator('.ob-good')).toBeVisible();
  await shot(page, 'validation-rule');
  await button(page, 'Save').first().click();
  await expect.poll(async () => (await onServer(page, 'validationRule', 'Lead.City_is_needed'))?.body['errorMessage']).toBe('Enter the city.');
});

test('the path wizard', async ({ page }) => {
  await open(page, '/objects/Opportunity/path');
  await page.getByRole('button', { name: /^(Edit|New Path)/ }).first().click();
  await shot(page, 'path-1');
  await button(page, 'Next').click();
  await expect(page.getByRole('tablist', { name: 'Steps' })).toBeVisible();
  await button(page, 'Next step of the path').click();
  await shot(page, 'path-2');
  await button(page, 'Next').click();
  await shot(page, 'path-3');
  await expect(button(page, 'Finish')).toBeVisible();
});

test('changes that are not saved are asked about', async ({ page }) => {
  await open(page, '/objects/Lead/compact-layouts/new');
  await page.getByRole('textbox', { name: 'Label' }).first().fill('Half done');
  await page.getByRole('navigation', { name: 'Lead pages' }).getByRole('link', { name: 'Details', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /Leave/ })).toBeVisible();
});
