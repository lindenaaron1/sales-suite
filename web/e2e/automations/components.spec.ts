import { expect, test, type Page } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { add, choose, combo, left, named, newFlow, onServer, panel, saveFirst, setLabel, tick, tool } from './helpers';

const editor = (page: Page) => page.getByRole('dialog', { name: /Edit Screen/ });
const put = (page: Page, component: string) => editor(page).getByRole('complementary', { name: 'Components' }).getByRole('button', { name: component, exact: true }).dblclick();
const props = (page: Page) => editor(page).getByRole('complementary', { name: 'Properties' });

test('Email, Phone, Address, File Upload and Data Table: their settings, and a run with them', async ({ page }) => {
  test.setTimeout(120_000);
  await newFlow(page, 'Screen Automation');
  await add(page, 'Get Records');
  await setLabel(panel(page), 'Get Leads');
  await choose(panel(page), 'Object', /^Lead/);
  await panel(page).getByText('All records', { exact: true }).click();

  await add(page, 'Screen', 1);
  await put(page, 'Email');
  await props(page).getByRole('textbox', { name: named('Label') }).fill('Your e-mail');
  await tick(props(page), /^\s*Require\s*$/);
  await put(page, 'Phone');
  await props(page).getByRole('textbox', { name: named('Placeholder Text') }).fill('(202) 555-0100');
  await put(page, 'Address');
  await props(page).getByRole('textbox', { name: named('Label') }).fill('Office');
  await put(page, 'File Upload');
  await props(page).getByRole('textbox', { name: named('Accepted Formats') }).fill('.pdf');
  await tick(props(page), 'Allow Multiple Files');

  await put(page, 'Data Table');
  await expect(props(page).getByText('Choose a source collection to choose its columns.')).toBeVisible();
  await tick(props(page), 'Use Label as the table title');
  await combo(props(page), 'Source Collection').click();
  await page.getByRole('option', { name: /Leads? from Get Leads/ }).click();
  await tick(props(page), 'Show search bar');
  await choose(props(page), 'Row Selection Mode', 'Single');
  await tick(props(page), 'Require user to make a selection');
  for (const [i, field] of ['Company', 'Phone'].entries()) {
    await props(page).getByRole('button', { name: 'Add Column' }).click();
    const column = props(page).getByRole('group', { name: `Column ${i + 1}`, exact: true });
    await combo(column, 'Source Field').fill(field);
    await page.getByRole('option', { name: new RegExp(`^${field}`) }).first().click();
  }
  await props(page).getByRole('textbox', { name: 'Column Label' }).first().fill('Business');
  await expect(editor(page).locator('.fb-still-table')).toHaveText('BusinessPhone');
  await expect(props(page).getByRole('button', { name: 'Add Validation' })).toBeVisible();
  await editor(page).getByRole('button', { name: 'Done', exact: true }).click();
  await setLabel(panel(page), 'Ask');

  await saveFirst(page, 'Ask For Things');

  const { body } = (await onServer(page, 'Ask_For_Things'))!;
  const fields = (body['screens'] as { fields: JsonObject[] }[])[0]!.fields;
  expect(fields.map((f) => f['extensionName'])).toEqual(['flowruntime:email', 'flowruntime:phone', 'flowruntime:address', 'forceContent:fileUpload', 'flowruntime:datatable']);
  const inputs = (i: number) => Object.fromEntries((fields[i]!['inputParameters'] as { name: string; value: JsonObject }[]).map((p) => [p.name, Object.values(p.value)[0]]));
  expect(inputs(0)).toEqual({ label: 'Your e-mail', required: true });
  expect(inputs(1)).toEqual({ label: 'Phone', placeholder: '(202) 555-0100' });
  expect(inputs(3)).toEqual({ label: 'File Upload', accept: '.pdf', multiple: true });
  expect(inputs(4)).toMatchObject({ label: 'Data Table', shouldDisplayLabel: true, isShowSearchBar: true, selectionMode: 'SINGLE_SELECT', required: true, tableData: 'Get_Leads' });
  expect(JSON.parse(String(inputs(4)['columns']))).toMatchObject([{ apiName: 'Company', hasCustomHeaderLabel: true, customHeaderLabel: 'Business', order: 0 }, { apiName: 'Phone', order: 1 }]);

  await tool(page, 'Run').click();
  await left(page).getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByRole('region', { name: 'The automation' });
  await run.getByRole('textbox', { name: /Your e-mail/ }).fill('one@example.com');
  await run.getByRole('textbox', { name: /^Phone/ }).fill('(202) 555-0102');
  await run.getByRole('textbox', { name: /City/ }).fill('Springfield');
  await run.getByRole('combobox', { name: /State\/Province/ }).click();
  await page.getByRole('option', { name: 'Oregon' }).click();
  await expect(run.getByText('Ontario')).toHaveCount(0);
  await run.locator('input[type=file]').setInputFiles([{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('made up') }, { name: 'more.pdf', mimeType: 'application/pdf', buffer: Buffer.from('made up') }]);
  await expect(run.getByText('plan.pdf', { exact: true })).toBeVisible();
  await expect(run.getByText('more.pdf', { exact: true })).toBeVisible();
  await expect(run.getByRole('textbox', { name: /City/ })).toHaveValue('Springfield');

  const table = run.getByRole('grid', { name: 'Data Table' });
  await expect(run.getByRole('heading', { name: /Data Table/ })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Business' })).toBeVisible();
  const radios = table.getByRole('radio');
  expect(await radios.count()).toBeGreaterThan(1);
  expect(new Set(await radios.evaluateAll((all) => all.map((r) => (r as HTMLInputElement).name))).size).toBe(1);
  const first = (await radios.first().getAttribute('aria-label'))!.replace(/^Select /, '');
  // Two leads can be of the same company, also one that another test makes meanwhile: every row that stays has it, and no other stays.
  const rows = table.getByRole('row').filter({ has: page.getByRole('radio') });
  const texts = async () => (await rows.allInnerTexts()).map((row) => row.toLowerCase());
  const others = (await texts()).filter((row) => !row.includes(first.toLowerCase()));
  expect(others.length).toBeGreaterThan(0);
  await run.getByPlaceholder('Search this table...').fill(first);
  await expect.poll(async () => { const shown = await texts(); return shown.length > 0 && shown.every((row) => row.includes(first.toLowerCase())); }).toBe(true);
  await expect(table).toContainText(first);
  await radios.first().check();
  await expect(radios.first()).toBeChecked();
  await expect(run.locator('a')).toHaveCount(0);
  await run.getByRole('button', { name: /Next|Finish/ }).click();
  await expect(left(page)).toContainText('The automation finished.');
});
