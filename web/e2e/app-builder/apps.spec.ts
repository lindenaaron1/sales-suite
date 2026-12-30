import { expect, test, shot } from '../support/test';
import { choose, onServer, open } from './helpers';

test.use({ own: true });

test('a new app gets a name, a color, tabs, a utility bar, and an icon in the strip', async ({ page }) => {
  await open(page, '/apps');
  await page.getByRole('button', { name: 'New App' }).click();
  const made = page.getByRole('dialog', { name: 'New App' });
  await made.getByRole('textbox', { name: 'App Name' }).fill('Second app');
  await expect(made.getByRole('textbox', { name: 'API Name' })).toHaveValue('Second_app');
  await made.getByRole('button', { name: 'Save and Open' }).click();

  await page.getByRole('textbox', { name: 'Primary Color Hex Value' }).fill('#112233');
  const strip = page.getByRole('region', { name: 'In the strip at the left' });
  await expect(strip.getByText('SA', { exact: true })).toBeVisible();
  await strip.getByRole('combobox', { name: 'Icon' }).click();
  await strip.getByRole('combobox', { name: 'Icon' }).fill('company');
  await page.getByRole('option', { name: 'company', exact: true }).click();
  await strip.getByRole('textbox', { name: 'Icon Color', exact: true }).fill('#39');
  await expect(strip).toContainText('Enter a color such as #0B5CAB.');
  await strip.getByRole('button', { name: '#396547' }).click();
  await expect(strip.getByRole('textbox', { name: 'Icon Color', exact: true })).toHaveValue('#396547');
  await shot(page, 'app-icon');
  const settings = page.getByRole('navigation', { name: 'App Settings' });
  await settings.getByText('Navigation Items').click();
  await page.getByRole('option', { name: 'Leads', exact: true }).click();
  await page.getByRole('button', { name: /Move selection to Selected Items/ }).click();
  await settings.getByText('Utility Items').click();
  await page.getByRole('button', { name: 'Add Utility Item' }).click();
  await page.getByRole('menuitem', { name: 'Notes' }).click();
  await page.getByRole('button', { name: 'Add Utility Item' }).click();
  await expect(page.getByRole('menuitem', { name: 'Notes' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'List View' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Complete this field.')).toHaveCount(2);
  await choose(page, 'Object', 'Lead');
  await page.getByRole('combobox', { name: 'Filter' }).click();
  await page.getByRole('option').first().click();
  await choose(page, 'Utility Bar Alignment', 'Centered');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  const app = (await onServer(page, 'app', 'Second_app'))!;
  expect(app.body).toMatchObject({ tabs: ['standard-home', 'standard-Lead'], brand: { headerColor: '#112233' }, utilityBar: 'Second_app_UtilityBar', icon: 'utility:company', color: '#396547' });
  const bar = JSON.stringify((await onServer(page, 'page', 'Second_app_UtilityBar'))!.body);
  expect(bar).toContain('flexipage:filterListCard');
  expect(bar).toMatch(/"name":"filterName","value":"Lead\.\w+"/);
});

test('an app is deleted with what was made only for it, and comes back whole', async ({ page, program }) => {
  await open(page, '/apps');
  await program.call('POST', '/builder/objects', { name: 'Room__c', label: 'Room', pluralLabel: 'Rooms', nameField: { type: 'Text', label: 'Room Name' } });
  await program.call('POST', '/builder/designs', { kind: 'app', name: 'Rooms', label: 'Rooms App', body: { tabs: ['standard-Lead', 'Room__c'] } });
  const menu = page.getByRole('navigation', { name: 'App Builder' });
  await menu.getByText('Pages', { exact: true }).click();
  await menu.getByText('Apps', { exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'Rooms App' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const window = page.getByRole('dialog', { name: 'Delete App' });
  await expect(window.getByRole('checkbox', { name: 'Room', exact: true })).toBeChecked();
  await expect(window).toContainText('came with the program');
  await expect(window.getByRole('button', { name: 'Delete' })).toBeDisabled();
  await window.getByText('Yes, I want to delete the app and what is ticked').click();
  await window.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => onServer(page, 'object', 'Room__c')).toBeNull();
  await menu.getByText('Bin', { exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'Rooms App' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await expect.poll(() => onServer(page, 'object', 'Room__c')).not.toBeNull();
});

test('the ticks for deleting an app stay after something was taken out elsewhere, and a changed tick asks once more', async ({ page, program }) => {
  await open(page, '/apps');
  for (const label of ['Cabin', 'Porch', 'Attic']) await program.call('POST', '/builder/objects', { name: `${label}__c`, label, pluralLabel: `${label}s`, nameField: { type: 'Text', label: 'Name' } });
  await program.call('POST', '/builder/designs', { kind: 'app', name: 'Houses', label: 'Houses App', body: { tabs: ['Cabin__c', 'Porch__c', 'Attic__c'] } });
  await program.call('POST', '/builder/designs', { kind: 'app', name: 'Roofs', label: 'Roofs App', body: { tabs: ['standard-Lead', 'Attic__c'] } });
  const menu = page.getByRole('navigation', { name: 'App Builder' });
  await menu.getByText('Pages', { exact: true }).click();
  await menu.getByText('Apps', { exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'Houses App' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const window = page.getByRole('dialog', { name: 'Delete App' });
  const tick = (label: string) => window.getByRole('checkbox', { name: label, exact: true });
  const sure = window.getByRole('checkbox', { name: /^Yes, I want to delete the app/ });
  await window.getByText('Porch', { exact: true }).click();
  await expect(tick('Porch')).not.toBeChecked();
  await window.getByText('Yes, I want to delete the app and what is ticked').click();
  await expect(window.getByRole('button', { name: 'Delete' })).toBeEnabled();
  await window.getByText('Cabin', { exact: true }).click();
  await expect(sure).not.toBeChecked();
  await window.getByText('Cabin', { exact: true }).click();
  await expect(sure).not.toBeChecked();

  await window.getByRole('button', { name: 'Remove it from Roofs App' }).click();
  await expect(tick('Attic')).toBeVisible();
  await expect(tick('Attic')).not.toBeChecked();
  await expect(tick('Porch')).not.toBeChecked();
  await expect(tick('Cabin')).toBeChecked();
  await expect(sure).not.toBeChecked();
  await shot(page, 'app-delete');
  await window.getByText('Yes, I want to delete the app and what is ticked').click();
  await window.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(() => onServer(page, 'object', 'Cabin__c')).toBeNull();
  for (const name of ['Porch__c', 'Attic__c']) expect(await onServer(page, 'object', name), name).not.toBeNull();
});

test('Cancel asks before it loses changes', async ({ page }) => {
  await open(page, '/apps/Sales');
  await page.getByRole('textbox', { name: 'Description' }).fill('Something else');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: /Leave/ })).toBeVisible();
});

test('the frame: menu, history with before and after, restore, and the bin', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'App Builder' })).toBeVisible();
  const menu = page.getByRole('navigation', { name: 'App Builder' });
  await menu.getByText('Pages', { exact: true }).click();
  await page.getByRole('link', { name: 'Lead Page' }).waitFor();
  await page.getByRole('row').filter({ hasText: 'Lead Page' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Clone' }).click();
  const clone = page.getByRole('dialog', { name: /Clone/ });
  await clone.getByRole('textbox').first().fill('A copy to throw away');
  const name = await clone.getByRole('textbox').nth(1).inputValue();
  await clone.getByRole('button', { name: /Save|Clone/ }).last().click();
  await page.getByRole('row').filter({ hasText: 'A copy to throw away' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('link', { name: 'A copy to throw away' })).toHaveCount(0);
  await menu.getByText('Bin', { exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'A copy to throw away' }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: 'Restore' }).click();
  await expect.poll(() => onServer(page, 'page', name)).not.toBeNull();
  await menu.getByText('History', { exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'A copy to throw away' }).first()).toBeVisible();
});
