import { readFileSync } from 'node:fs';
import { expect, settled, shot, test, type Page } from '../support/test';
import { drag } from '../app-builder/helpers';

// What a new person does first, on a new installation: one long day in Sales, then a file in and out, and the test lead gone.
test.use({ start: 'empty', own: true });

const strip = (page: Page) => page.getByRole('navigation', { name: 'Apps', exact: true });
const tab = async (page: Page, name: string): Promise<void> => {
  // With wide letters the last tabs stand under "More", as they do for a person.
  const bar = page.getByRole('navigation', { name: 'Global' });
  const own = bar.getByRole('link', { name, exact: true }).first();
  if (await own.isVisible()) await own.click();
  else {
    await bar.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).or(page.getByRole('menuitemcheckbox', { name, exact: true })).click();
  }
  await settled(page);
};
const plus = async (page: Page, name: string): Promise<void> => {
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
  await settled(page);
};
async function pickList(page: Page, name: string): Promise<void> {
  await page.locator('h1.sf-list-title').click();
  await page.getByRole('option').or(page.locator('.dl-picker-row')).filter({ hasText: name }).first().click();
  await settled(page);
}

test('a day in Sales: a lead on its path, converted, the board, a task, an event, a report and the dashboard', async ({ page, program }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await settled(page);
  await expect(strip(page).getByRole('link')).toHaveText([/App Builder$/, /Sales$/]);
  await shot(page, 'proof-1-first-page');

  await strip(page).getByRole('link', { name: 'Sales', exact: true }).click();
  await settled(page);
  await tab(page, 'Leads');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const made = page.getByRole('dialog', { name: /New Lead/ });
  await made.getByLabel('First Name').fill('Petra');
  await made.getByLabel('Last Name').fill('Quill');
  await made.getByRole('textbox', { name: /Company/ }).fill('Quill Pens');
  await made.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lead Petra Quill', exact: true })).toBeVisible();
  await settled(page);

  const step = page.locator('.slds-path').getByRole('option', { name: /Contacted/ });
  await step.click();
  await page.getByRole('button', { name: 'Mark as Current Lead Status' }).click();
  await expect(step).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Mark Lead Status as Complete' })).toBeVisible();
  await settled(page);
  await shot(page, 'proof-2-path');

  const bar = page.getByRole('group', { name: 'Lead actions' });
  const convert = bar.getByRole('button', { name: 'Convert', exact: true });
  if (await convert.isVisible()) await convert.click();
  else {
    await bar.getByRole('button', { name: /more actions/i }).click();
    await page.getByRole('menuitem', { name: 'Convert', exact: true }).click();
  }
  const window = page.getByRole('dialog', { name: /Convert Lead/ });
  await settled(page);
  await window.getByRole('textbox', { name: /Opportunity Name/ }).fill('Quill Pens - First order');
  await window.getByRole('button', { name: 'Convert', exact: true }).click();
  const done = page.getByRole('dialog', { name: 'Lead Converted' });
  await expect(done.getByRole('article', { name: 'Account' }).getByRole('link', { name: 'Quill Pens' })).toBeVisible();
  await expect(done.getByRole('article', { name: 'Contact' }).getByRole('link', { name: 'Petra Quill' })).toBeVisible();
  await expect(done.getByRole('article', { name: 'Opportunity' }).getByRole('link', { name: 'Quill Pens - First order' })).toBeVisible();
  await shot(page, 'proof-3-converted');
  await done.getByRole('button', { name: 'Go to Account' }).click();
  await settled(page);
  await expect(page.getByRole('heading', { name: 'Account Quill Pens', exact: true })).toBeVisible();
  for (const [name, record] of [['Contacts', 'Petra Quill'], ['Opportunities', 'Quill Pens - First order']] as const) {
    await tab(page, name);
    await pickList(page, `All ${name}`);
    await expect(page.getByRole('grid').getByRole('link', { name: record })).toBeVisible();
  }

  await page.getByRole('button', { name: 'Select list display' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Kanban' }).click();
  await settled(page);
  const card = page.locator('.sf-kanban-card').filter({ hasText: 'Quill Pens - First order' });
  const proposal = page.locator('.sf-kanban-column').filter({ hasText: 'Proposal' });
  await drag(page, card.locator('.sf-kanban-line').first(), proposal.locator('.sf-kanban-cards'));
  await expect(proposal.locator('.sf-kanban-card')).toHaveCount(1);
  await settled(page);
  await shot(page, 'proof-4-board');
  const [opportunity] = (await program.call<{ records: { values: Record<string, unknown> }[] }>('POST', '/query', { object: 'Opportunity', fields: ['Name', 'StageName'] })).records;
  expect(opportunity!.values).toMatchObject({ Name: 'Quill Pens - First order', StageName: 'Proposal' });

  await plus(page, 'New Task');
  const task = page.getByRole('dialog', { name: 'New Task' });
  await task.getByRole('combobox', { name: 'Subject' }).fill('Send the samples');
  await page.keyboard.press('Escape');
  await task.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(task).toHaveCount(0);
  await plus(page, 'New Event');
  const event = page.getByRole('dialog', { name: 'New Event' });
  await event.getByRole('combobox', { name: 'Subject' }).fill('Visit the shop');
  await page.keyboard.press('Escape');
  await event.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(event).toHaveCount(0);
  await tab(page, 'Tasks');
  await pickList(page, 'Open Tasks');
  await expect(page.getByText('Send the samples').first()).toBeVisible();
  await tab(page, 'Calendar');
  await expect(page.getByRole('button', { name: /^Visit the shop, / }).first()).toBeVisible();
  await shot(page, 'proof-5-calendar');

  await tab(page, 'Reports');
  await page.getByRole('link', { name: 'Pipeline by stage' }).first().click();
  await settled(page);
  await expect(page.getByText('Total Records')).toBeVisible();
  await expect(page.getByText('Proposal').filter({ visible: true }).first()).toBeVisible();
  await shot(page, 'proof-6-report');
  await tab(page, 'Dashboards');
  await page.getByRole('link', { name: 'Sales overview' }).first().click();
  await settled(page);
  await expect(page.getByText('Pipeline by stage').first()).toBeVisible();
  await shot(page, 'proof-7-dashboard');
});

test('a hundred rows from a file come in, and go out as they came', async ({ page }) => {
  test.setTimeout(120_000);
  const head = ['First Name', 'Last Name', 'Company', 'Phone', 'Email', 'City', 'No. of Employees', 'Description'];
  const rows = Array.from({ length: 100 }, (_, i) => [`First${i}`, `Last${i}`, i % 10 === 0 ? `Company "${i}", Ltd` : `Company ${i}`, `555-01${String(i).padStart(2, '0')}`, `person${i}@example.com`, i % 7 === 0 ? 'Zürich' : 'Springfield', String(i + 1), i % 9 === 0 ? 'Two\nlines' : `Note ${i}`]);
  const cell = (text: string): string => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  const file = [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');

  await page.goto('/builder/data/import');
  await page.getByRole('button', { name: 'Leads', exact: true }).click();
  await page.getByText('Add new records', { exact: true }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'hundred.csv', mimeType: 'text/csv', buffer: Buffer.from(file, 'utf8') });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  // A text that people write themselves is only taken when it is chosen.
  await expect(page.getByText('7 columns mapped')).toBeVisible();
  await page.getByRole('button', { name: 'Map Description' }).click();
  await page.getByRole('dialog', { name: 'Map Your Field' }).getByRole('button', { name: /^Description/ }).click();
  await expect(page.getByText('8 columns mapped')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'to create' })).toHaveText('100 to create');
  await page.locator('.dt-confirm').getByText(/^(Change|Fill|Write|Yes)/).first().click();
  await page.getByRole('button', { name: 'Start Import', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'created' })).toHaveText('100 created');
  await shot(page, 'proof-8-import');

  await page.goto('/sales/o/Lead/list?filterName=AllLeads');
  await settled(page);
  await page.goto('/builder/data');
  await page.getByRole('tab', { name: 'Export' }).click();
  await page.getByRole('combobox', { name: 'Object' }).click();
  await page.getByRole('option', { name: 'Leads', exact: true }).click();
  await page.locator('.slds-card').filter({ has: page.getByRole('heading', { name: 'Export an object', exact: true }) }).getByRole('button', { name: 'Export', exact: true }).click();
  const waiting = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download Leads .*\.csv$/ }).click();
  const out = parse(readFileSync(await (await waiting).path(), 'utf8'));
  const columns = head.map((name) => out[0]!.indexOf(name));
  expect(columns, out[0]!.join(' | ')).not.toContain(-1);
  const back = out.slice(1).map((r) => columns.map((c) => r[c]!.replaceAll('\r\n', '\n'))).filter((r) => r[1]!.startsWith('Last'));
  const byName = (a: readonly string[], b: readonly string[]): number => a[1]!.localeCompare(b[1]!, 'en', { numeric: true });
  expect(back.sort(byName)).toEqual(rows.sort(byName));
});

/** The cells of a CSV file. */
function parse(text: string): string[][] {
  const lines: string[][] = [[]];
  for (const [, quoted, plain, end] of text.replace(/^\uFEFF/, '').matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
    lines.at(-1)!.push(quoted === undefined ? plain! : quoted.replaceAll('""', '"'));
    if (end === '') break;
    if (end !== ',') lines.push([]);
  }
  return lines.filter((l) => l.length > 1);
}

test('the test lead is deleted for good, and what a person made is still there after a restart', async ({ page, program }) => {
  await page.goto('/sales/o/Lead/list?filterName=AllLeads');
  await settled(page);
  await expect(page.getByRole('link', { name: /TEST LEAD/ })).toBeVisible();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const made = page.getByRole('dialog', { name: /New Lead/ });
  await made.getByLabel('Last Name').fill('Quill');
  await made.getByRole('textbox', { name: /Company/ }).fill('Quill Pens');
  await made.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lead Quill', exact: true })).toBeVisible();

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Delete the Test Lead' }).click();
  await shot(page, 'proof-9-delete-test-lead');
  await page.getByRole('dialog', { name: 'Delete the test lead' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('The test lead was deleted.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete the Test Lead' })).toHaveCount(0);

  await page.goto('about:blank');
  await program.stop();
  await program.run();
  await page.goto('/sales/o/Lead/list?filterName=AllLeads');
  await settled(page);
  await expect(page.getByRole('link', { name: 'Quill', exact: true })).toBeVisible();
  await expect(page.getByText(/TEST LEAD/)).toHaveCount(0);
  await page.goto('/settings');
  await settled(page);
  await expect(page.getByRole('heading', { name: 'Time zone and currency' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete the Test Lead' })).toHaveCount(0);
});

test('the time zone and the currency of the settings are used on the pages', async ({ page, program }) => {
  const { id } = await program.call<{ id: string }>('POST', '/records/Opportunity', { values: { Name: 'Pens', StageName: 'Prospecting', Amount: 1250, CloseDate: '2027-03-01' } });
  await page.goto('/settings');
  const zone = page.getByRole('combobox', { name: 'Time zone' });
  await zone.click();
  await zone.fill('Berlin');
  await page.getByRole('option', { name: 'Europe/Berlin' }).click();
  await expect(page.getByText('Your settings were saved.').first()).toBeVisible();
  await page.getByRole('combobox', { name: 'Currency' }).click();
  await page.getByRole('option', { name: /^Euro/ }).click();
  await expect(page.getByRole('combobox', { name: 'Currency' })).toHaveValue(/^Euro/);
  await settled(page);
  await page.goto(`/sales/r/Opportunity/${id}/view`);
  await settled(page);
  await expect(page.getByText('€1,250.00').first()).toBeVisible();
  await expect(page.locator('#sf-main').getByText('$')).toHaveCount(0);
  expect((await program.call<{ user: { timeZone: string } }>('GET', '/session')).user.timeZone).toBe('Europe/Berlin');
  await shot(page, 'proof-10-currency');
});
