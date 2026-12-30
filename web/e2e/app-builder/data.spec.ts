import { readFileSync } from 'node:fs';
import { expect, settled, shot, test, type Download, type Locator, type Page } from '../support/test';
import type { Program } from '../support/server';
import { choose, open } from './helpers';

test.use({ own: true });

const csv = (name: string, rows: readonly (readonly string[])[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(rows.map((r) => r.join(',')).join('\r\n')) });
const next = (page: Page): Promise<void> => page.getByRole('button', { name: 'Next', exact: true }).click();
const startImport = (page: Page): Locator => page.getByRole('button', { name: 'Start Import', exact: true });
const textOf = async (download: Download): Promise<string> => readFileSync(await download.path(), 'utf8');
/** The list of all leads in Sales, whose buttons open the same windows without the App Builder around them. */
async function openLeads(page: Page): Promise<void> {
  await page.goto('/sales/o/Lead/list?filterName=AllLeads');
  await settled(page);
}
const card = (page: Page, title: string): Locator => page.locator('.slds-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

async function chooseLeads(page: Page, action: string, file: ReturnType<typeof csv>): Promise<void> {
  await page.getByRole('button', { name: 'Leads', exact: true }).click();
  await page.getByText(action, { exact: true }).click();
  await page.locator('input[type=file]').setInputFiles(file);
}
type Lead = Readonly<Record<string, unknown>>;
const leads = async (program: Program): Promise<readonly Lead[]> =>
  (await program.call<{ records: { values: Lead }[] }>('POST', '/query', { object: 'Lead', fields: ['Name', 'Company', 'Phone', 'Email', 'Website', 'Status'], limit: 200 })).records.map((r) => r.values);
const leadOf = async (program: Program, name: string): Promise<Lead> => (await leads(program)).find((l) => l['Name'] === name)!;

test('adds 25 leads: the preview counts them, a row with a problem fails alone, and Undo takes them out', async ({ page, program }) => {
  await open(page, '/data');
  await page.getByRole('button', { name: 'Launch Wizard' }).click();
  await shot(page, 'import-1-start');
  const rows = Array.from({ length: 25 }, (_, i) => [`Testfirst${i}`, `Testlast${i}`, `Sample Company ${i}`, i === 3 ? 'no-address' : `t${i}@example.com`, `note ${i}`]);
  await chooseLeads(page, 'Add new records', csv('new leads.csv', [['First Name', 'Last Name', 'Company', 'Email', 'Something else'], ...rows]));
  await shot(page, 'import-2-chosen');
  await next(page);

  await expect(page.getByText('4 columns mapped')).toBeVisible();
  await expect(page.getByRole('row', { name: /Something else/ })).toContainText('Unmapped');
  await shot(page, 'import-3-mapping');
  await next(page);

  await expect(page.getByRole('heading', { name: 'What the import will do' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'to create' })).toHaveText('24 to create');
  await expect(page.getByRole('region', { name: 'Rows that will fail' })).toContainText('this is not an e-mail address');
  await expect(page.getByText('Nothing has been changed yet.')).toBeVisible();
  expect(await leads(program)).toHaveLength(8);
  await shot(page, 'import-4-review');
  await startImport(page).click();

  await expect(page.getByRole('listitem').filter({ hasText: 'created' })).toHaveText('24 created');
  expect(await leads(program)).toHaveLength(32);
  await shot(page, 'import-5-done');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Failed Rows' }).click();
  expect((await download).suggestedFilename()).toBe('new leads - failed.csv');

  await page.getByRole('button', { name: 'Undo Import' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo Import' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'taken out again' })).toHaveText('24 taken out again');
  expect(await leads(program)).toHaveLength(8);
  await page.getByRole('link', { name: '« Back to Data' }).click();
  await expect(page.getByRole('row', { name: /new leads\.csv/ })).toContainText('Undone');
  await shot(page, 'import-6-list');
});

test('updates by e-mail: blanks keep the old value, a guarded field asks first, and the backup comes before the change', async ({ page, program }) => {
  await open(page, '/data/import');
  const file = csv('update.csv', [['Email', 'Company', 'Phone', 'Lead state'], ['nora@bakery.example.com', '', '555-0150', 'Contacted'], ['nobody@example.com', 'Nobody Inc', '', '']]);
  await chooseLeads(page, 'Update existing records', file);
  await choose(page, 'Match Lead by', 'Email');
  await next(page);
  await page.getByText('Show only unmapped columns').click();
  await expect(page.getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Map Lead state' }).click();
  await shot(page, 'update-1-field');
  await page.getByRole('searchbox', { name: 'Search fields' }).fill('Status');
  await page.getByRole('dialog').getByRole('button', { name: /^Lead Status|^Status/ }).first().click();
  // Nothing is unmapped any more, so the whole table is back.
  await expect(page.getByRole('row')).toHaveCount(5);
  await next(page);

  const start = startImport(page);
  await expect(page.getByRole('listitem').filter({ hasText: 'to update' })).toHaveText('1 to update');
  await expect(page.getByRole('region', { name: 'Rows that will fail' })).toContainText('No lead has this Email, so nothing was changed');
  await expect(start).toBeDisabled();
  await page.locator('.dt-confirm').getByText(/^Change /).click();
  await shot(page, 'update-2-review');
  await start.click();
  await expect(page.getByRole('listitem').filter({ hasText: 'updated' })).toHaveText('1 updated');
  expect(await leadOf(program, 'Nora Field')).toMatchObject({ Company: 'Field Bakery', Phone: '555-0150', Status: 'Contacted' });
});

test('fills only empty fields', async ({ page, program }) => {
  await open(page, '/data/import');
  await chooseLeads(page, 'Update existing records', csv('fill.csv', [['Email', 'Company', 'Website'], ['omar@roofing.example.com', 'Other Name', 'https://example.com']]));
  await choose(page, 'Match Lead by', 'Email');
  await page.getByText('Fill only empty fields').click();
  await expect(page.getByRole('radio', { name: /^Fill only empty fields/ })).toBeChecked();
  await next(page);
  await next(page);
  await startImport(page).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'updated' })).toHaveText('1 updated');
  expect(await leadOf(program, 'Omar Reyes')).toMatchObject({ Company: 'Reyes Roofing', Website: 'https://example.com' });
});

test('an import whose backup fails shows no results and can be previewed and started again', async ({ page, program }) => {
  await open(page, '/data/import');
  await chooseLeads(page, 'Update existing records', csv('no backup.csv', [['Email', 'Website'], ['omar@roofing.example.com', 'https://example.com']]));
  await choose(page, 'Match Lead by', 'Email');
  await next(page);
  await next(page);
  await expect(page.getByRole('listitem').filter({ hasText: 'to update' })).toHaveText('1 to update');
  // The answer of a program whose disk is full.
  const view = /\/api\/crm\/data\/imports\/[\w-]+$/;
  const failed = async (): Promise<object> => ({ ...(await program.call<{ id: string }[]>('GET', '/data/imports'))[0]!, status: 'failed', counts: null, progress: 0, problems: [], canUndo: false, startedAt: new Date().toISOString(), message: 'The backup copy could not be written. Nothing was changed. Start it again.' });
  await page.route(/\/imports\/[\w-]+\/run$/, async (route) => route.fulfill({ json: await failed() }));
  await page.route(view, async (route) => route.fulfill({ json: await failed() }));
  await startImport(page).click();
  await expect(page.getByText(/Nothing was changed\. Start it again\./)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'updated' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download Results' })).toHaveCount(0);
  await shot(page, 'import-failed');
  await page.unrouteAll();
  await page.getByRole('button', { name: 'Preview Again' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'to update' })).toHaveText('1 to update');
  expect((await leadOf(program, 'Omar Reyes'))['Website']).not.toBe('https://example.com');
  await startImport(page).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'updated' })).toHaveText('1 updated');
  expect(await leadOf(program, 'Omar Reyes')).toMatchObject({ Website: 'https://example.com' });
});

test('keeps a mapping by name for the next file', async ({ page }) => {
  await open(page, '/data/import');
  await chooseLeads(page, 'Add new records', csv('a.csv', [['Surname', 'Company'], ['Testlast', 'Sample Co']]));
  await next(page);
  await expect(page.getByText(/Last Name is required/)).toBeVisible();
  await page.getByRole('button', { name: 'Map Surname' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Last Name/ }).click();
  await page.getByRole('button', { name: 'Save Mapping' }).click();
  await page.getByRole('textbox', { name: 'Mapping Name' }).fill('Bought file');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Change Surname' }).click();
  await page.getByRole('button', { name: "Don't Import This Column" }).click();
  await expect(page.getByRole('row', { name: /Surname/ })).toContainText('Unmapped');
  await choose(page, 'Saved Mapping', 'Bought file');
  await expect(page.getByRole('row', { name: /Surname/ })).toContainText('Last Name');
});

test('exports an object with chosen fields, and everything', async ({ page }) => {
  await open(page, '/data');
  await page.route('**/api/crm/builder/health', (route) => route.fulfill({ json: { automations: [], jobs: [{ job: 'weekly-export', schedule: 'Every Sunday', ok: true, runs: [{ startedAt: '2026-12-20T11:00:00.000Z', finishedAt: '2026-12-20T11:03:00.000Z', ok: true, counts: { records: 2100 }, error: null }] }] } }));
  await page.getByRole('tab', { name: 'Export' }).click();
  await expect(page.getByText(/^12\/\d+\/2026, .*: 2,100 records, took 3 minutes$/)).toBeVisible();
  await expect(card(page, 'Export all data').getByText('Off', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Schedule Export' }).click();
  await page.getByRole('dialog').getByText('Export all data every week').click();
  await choose(page, 'Day', 'Wednesday');
  await shot(page, 'export-schedule');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Every Wednesday', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Schedule Export' }).click();
  await page.getByRole('dialog').getByText('Export all data every week').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card(page, 'Export all data').getByText('Off', { exact: true })).toBeVisible();
  await choose(page, 'Object', 'Leads');
  await page.getByText('Choose fields', { exact: true }).click();
  await card(page, 'Export an object').getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByText('Choose at least one field.')).toBeVisible();
  await page.getByText('All fields', { exact: true }).click();
  await card(page, 'Export an object').getByRole('button', { name: 'Export', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download Leads .*\.csv$/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^Leads \d{4}-\d\d-\d\d\.csv$/);
  await page.getByRole('button', { name: 'Export Now' }).click();
  await page.getByRole('button', { name: 'Start Export' }).click();
  await expect(page.getByRole('button', { name: /^Download All data.*\.zip$/ })).toBeVisible();
  await shot(page, 'export');
});

test('opens the Import window over a list, without the App Builder around it', async ({ page }) => {
  await openLeads(page);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import your Data' });
  await expect(dialog.getByRole('button', { name: 'Leads', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByText('Add new records', { exact: true }).click();
  await dialog.locator('input[type=file]').setInputFiles(csv('one.csv', [['Last Name', 'Company', 'Fax Line'], ['Testlast', 'Sample Co', '555-0144']]));
  await shot(page, 'window-import');
  await next(page);
  await expect(dialog.getByText('2 columns mapped')).toBeVisible();
  await dialog.getByRole('button', { name: 'Map Fax Line' }).click();
  await page.getByRole('dialog', { name: 'Map Your Field' }).getByRole('button', { name: 'New Field' }).click();
  const field = page.getByRole('dialog', { name: 'New Custom Field: Lead' });
  await field.getByRole('radio', { name: 'Text', exact: true }).check({ force: true });
  await field.getByRole('button', { name: 'Next' }).click();
  await field.getByLabel('Field Label').fill('Fax Line');
  await field.getByLabel('Length').fill('40');
  await field.getByRole('button', { name: 'Next' }).click();
  await shot(page, 'window-new-field');
  await field.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(field).toHaveCount(0);
  await expect(dialog.getByText('3 columns mapped')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Change Fax Line' })).toBeVisible();
  await next(page);
  await startImport(page).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'created' })).toHaveText('1 created');
  await shot(page, 'window-import-done');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('opens the Export window over a list and gives the file of the ticked rows', async ({ page }) => {
  await openLeads(page);
  await page.getByRole('row').filter({ hasText: 'Nora Field' }).locator('.slds-checkbox_faux').click();
  await page.getByRole('button', { name: 'List View Controls' }).click();
  await page.getByRole('menuitem', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export All Leads' });
  await expect(dialog.getByRole('radio', { name: /^Only the selected record/ })).toBeChecked();
  await shot(page, 'window-export');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const text = await textOf(await download);
  expect(text).toContain('Nora Field');
  expect(text).not.toContain('Omar Reyes');
  await expect(dialog.getByText(/is ready: 1 row/)).toBeVisible();
});
