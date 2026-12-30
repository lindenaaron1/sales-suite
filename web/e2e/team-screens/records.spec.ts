import { change, dialog, leadList, make, newLead, open, showAs, valueOf } from '../sales/helpers';
import { expect, settled, shot, type Locator, type Page } from '../support/test';
import { ANN, BEN, labelled, MARA, provoked, test, type World } from './world';

const button = (at: Page | Locator, name: string | RegExp): Locator => at.getByRole('button', { name, exact: true });
const highlights = (page: Page): Locator => page.locator('.dl-highlights');
const said = (page: Page, text: string | RegExp): Promise<void> => expect(page.locator('.slds-notify_toast').filter({ hasText: text }).first()).toBeVisible();
const line = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name });
const moreOf = (page: Page): Locator => page.getByRole('group', { name: 'Leads actions' }).getByRole('button', { name: /more actions/i });
/** One of the buttons of the list of leads: those that find no room are in the menu at the end. */
async function press(page: Page, name: string): Promise<void> {
  if (await button(page, name).count() > 0) return button(page, name).click();
  await moreOf(page).click();
  return page.getByRole('menuitem', { name, exact: true }).click();
}
const tick = (page: Page, name: string): Promise<void> => line(page, name).locator('label').first().click();
async function pick(page: Page, box: Locator, words: string, name: string | RegExp): Promise<void> {
  await box.click();
  await box.fill(words);
  await page.getByRole('option', { name }).click();
}
/** A sales rep: works with leads and nothing else, and gives nothing of others away. */
const asRep = (world: World): void => world.as(['reports', 'Lead.see', 'Lead.create', 'Lead.edit', 'Account.see', 'Contact.see', 'Opportunity.see', 'Opportunity.create', 'Task.see', 'Event.see', 'Note.see', 'Campaign.see'], ['Sales']);
/** What the program says about a record, as if Mara had saved it. */
const savedByMara = (world: World): void => {
  world.rewrite = (text, path, method) => (method === 'GET' && path.startsWith('/records/') ? text.replace(`"LastModifiedById":"${world.me.id}"`, `"LastModifiedById":"${MARA}"`).replaceAll(`"LastModifiedById":"${ANN}"`, '"LastModifiedById":"Mara Quist"') : text);
};

test('the owner of a record is changed from its page, by keyboard', async ({ page, world }) => {
  const id = await newLead(page, 'Handover');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('tab', { name: 'Details' }).first().click();
  await settled(page);
  const pencil = button(page.locator('.dl-page, main').first(), 'Change Owner').first();
  await pencil.focus();
  await page.keyboard.press('Enter');
  const window = dialog(page, 'Change Lead Owner');
  const owner = window.getByRole('combobox', { name: 'New Owner' });
  await expect(owner).toBeFocused();
  await button(window, 'Change Owner').click();
  await expect(window.getByText('Choose a person.')).toBeVisible();
  for (const key of ['Shift+Tab', 'Shift+Tab', 'ArrowDown']) await page.keyboard.press(key);
  await expect(page.getByRole('listbox').last().getByRole('option')).toHaveText([/Ann Lee \(you\)/, /Mara Quist/, /Ben Carver/, /Zoe Varga/]);
  await shot(page, 'record-owner');
  await owner.fill('mara');
  await expect(page.getByRole('listbox').last().getByRole('option')).toHaveText([/Mara Quist/]);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await button(window, 'Change Owner').click();
  await said(page, 'Mara Quist now owns the record.');
  await settled(page);
  expect(await valueOf(page, 'Lead', id, 'OwnerId')).toBe(MARA);
  await expect(page.getByText('Mara Quist').first()).toBeVisible();
  expect(world.sent('POST', '/team/give')[0]!.body).toEqual({ object: 'Lead', ids: [id], to: MARA });
});

test('the ticked rows of a list go to one person, or to the next in turn', async ({ page, world }) => {
  const ids: string[] = [];
  for (const name of ['Turner A', 'Turner B', 'Turner C']) ids.push(await newLead(page, name, { Company: 'Turners' }));
  await open(page, await leadList(page, 'Turners', ['Name', 'Company', 'Owner.Alias']));
  await press(page, 'Change Owner');
  await said(page, 'Select at least one record and try again.');
  await tick(page, 'Turner A');
  await tick(page, 'Turner B');
  await shot(page, 'list-ticked');
  await press(page, 'Change Owner');
  const window = dialog(page, 'Change Owner (2)');
  await pick(page, window.getByRole('combobox', { name: 'New Owner' }), 'ben', 'Ben Carver');
  await button(window, 'Change Owner').click();
  await said(page, 'Ben Carver now owns 2 leads.');
  await settled(page);
  for (const id of ids.slice(0, 2)) expect(await valueOf(page, 'Lead', id, 'OwnerId')).toBe(BEN);
  await page.getByRole('row').first().locator('label').first().click();
  await press(page, 'Give Out in Turn');
  const turns = dialog(page, 'Give Out in Turn');
  await expect(turns.getByText('leads will go to the people who take turns', { exact: false })).toBeVisible();
  await button(turns, 'Give Out').click();
  await expect(turns.getByRole('listitem')).toHaveCount(2);
  await expect(turns.getByText(/were given out/)).toBeVisible();
  await shot(page, 'list-in-turn');
  await button(turns, 'Done').click();
  expect(world.sent('POST', '/team/give-in-turn')).toHaveLength(1);
  // Without anybody on the list there is nothing to press.
  world.turns = { people: [], newOnes: false, next: null };
  await tick(page, 'Turner C');
  await press(page, 'Give Out in Turn');
  await expect(turns.getByText('Nobody takes turns yet, so nothing can be given out.')).toBeVisible();
  await expect(button(turns, 'Give Out')).toBeDisabled();
});

test('whose records a list shows: one\'s own, the team\'s, or all', async ({ page, world }) => {
  world.as(['reports', 'transfer'], null);
  const mine = await newLead(page, 'Whose Mine', { Company: 'Whose' });
  const maras = await newLead(page, 'Whose Mara', { Company: 'Whose', OwnerId: MARA });
  await newLead(page, 'Whose Other', { Company: 'Whose', OwnerId: '005zoeVarga0000000' });
  expect(mine).not.toBe(maras);
  const address = await leadList(page, 'Whose', ['Name', 'Company', 'Owner.Alias']);
  await open(page, address);
  const rows = page.getByRole('row').filter({ hasText: 'Whose' });
  await expect(rows).toHaveCount(3);
  const choose = async (now: string, next: string): Promise<void> => {
    await button(page, `Show: ${now}`).click();
    await page.getByRole('menuitemcheckbox', { name: next }).click();
    await settled(page);
  };
  await button(page, 'Show: All I can see').click();
  await shot(page, 'list-whose');
  await page.keyboard.press('Escape');
  await choose('All I can see', 'My team');
  await expect(rows).toHaveCount(2);
  await expect(page.getByText(/My team's leads/)).toBeVisible();
  await choose('My team', 'Mine');
  await expect(rows).toHaveCount(1);
  // The board shows the same ones, and the choice is still there after a visit elsewhere.
  await showAs(page, 'Kanban');
  await expect(page.getByText('Whose Mine').first()).toBeVisible();
  await expect(page.getByText('Whose Mara')).toHaveCount(0);
  await shot(page, 'list-whose-board');
  await showAs(page, 'Table');
  await open(page, address);
  await expect(rows).toHaveCount(1);
  // A list that is empty only because of the choice says so.
  await newLead(page, 'Lonely Mara', { Company: 'Lonely', OwnerId: MARA });
  await open(page, await leadList(page, 'Lonely', ['Name', 'Company']));
  await expect(page.getByText('This list shows only the leads of some people. Choose "All I can see" above the list', { exact: false })).toBeVisible();
  await shot(page, 'list-whose-empty');
  await choose('Mine', 'All I can see');
  await expect(page.getByRole('row').filter({ hasText: 'Lonely Mara' })).toHaveCount(1);
  await open(page, address);
  // Somebody with nobody below them has nothing to choose.
  world.below = [];
  asRep(world);
  await open(page, address);
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('button', { name: /^Show: / })).toHaveCount(0);
});

test('a lookup that leads to a closed record says so and leads nowhere', async ({ page, world }) => {
  const account = await make(page, 'Account', { Name: 'Sealed Company' });
  const contact = await make(page, 'Contact', { FirstName: 'Iris', LastName: 'Vale', AccountId: account });
  world.rewrite = (text) => text.replaceAll('Sealed Company', "A record you can't open");
  await open(page, `/sales/r/Contact/${contact}/view`);
  await expect(page.locator('.dl-closed').first()).toHaveText("A record you can't open");
  await expect(page.getByRole('link', { name: "A record you can't open" })).toHaveCount(0);
  await shot(page, 'record-closed');
  await highlights(page).getByRole('button', { name: 'Edit', exact: true }).click();
  const window = page.locator('.slds-modal').filter({ has: button(page, 'Save') });
  await expect(window.getByText("A record you can't open").or(window.locator("input[value=\"A record you can't open\"]")).first()).toBeVisible();
  await shot(page, 'record-closed-edit');
});

test('buttons for what somebody may not do are not there, and the strip and the tabs follow their apps', async ({ page, world }) => {
  const id = await newLead(page, 'Limited');
  await open(page, '/sales/o/Account/list');
  await expect(page.getByRole('navigation', { name: 'Apps' }).getByRole('link', { name: 'App Builder' })).toBeVisible();
  await expect(button(page, 'New')).toBeVisible();
  asRep(world);
  await open(page, '/sales/o/Account/list');
  const strip = page.getByRole('navigation', { name: 'Apps' });
  await expect(strip.getByRole('link')).toHaveText([/Sales/, new RegExp(ANN)]);
  await expect(button(page, 'New')).toHaveCount(0);
  await expect(button(page, 'Import')).toHaveCount(0);
  await expect(button(page, 'Change Owner')).toHaveCount(0);
  // Without the App Builder the wheel leads to the settings.
  await expect(button(page, 'App Builder')).toHaveCount(0);
  await shot(page, 'rep-accounts');
  await page.locator('.sf-global-header').getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings/);
  await open(page, '/sales/o/Account/list');
  await button(page, 'List View Controls').click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Export' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await open(page, '/sales/o/Lead/list?filterName=AllLeads');
  await expect(button(page, 'New')).toBeVisible();
  await moreOf(page).click();
  await expect(page.getByRole('menuitem', { name: 'Change Owner' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Give Out in Turn' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await open(page, `/sales/r/Lead/${id}/view`);
  await expect(button(highlights(page), 'Edit')).toBeVisible();
  await button(page, 'Global Actions').click();
  await expect(page.getByRole('menuitem', { name: 'Email', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'New Task' })).toHaveCount(0);
  await shot(page, 'rep-lead');
});

test('two people change the same record: other fields go together, and for the same field one chooses', async ({ page, world, errors }) => {
  const id = await newLead(page, 'Shared', { Title: 'Buyer', City: 'Dayton' });
  await open(page, `/sales/r/Lead/${id}/view`);
  const window = page.locator('.slds-modal').filter({ has: button(page, 'Save') }).first();
  const edit = async (values: Readonly<Record<string, string>>): Promise<void> => {
    await button(highlights(page), 'Edit').click();
    for (const [name, value] of Object.entries(values)) await window.getByRole('textbox', { name, exact: true }).fill(value);
  };
  savedByMara(world);
  await edit({ Title: 'Head Buyer' });
  await change(page, 'Lead', id, { City: 'Toledo' });
  await button(window, 'Save').click();
  await expect(window).toHaveCount(0);
  expect([await valueOf(page, 'Lead', id, 'Title'), await valueOf(page, 'Lead', id, 'City')]).toEqual(['Head Buyer', 'Toledo']);

  await settled(page);
  await edit({ Title: 'Mine', City: 'My city' });
  await change(page, 'Lead', id, { Title: 'Theirs', City: 'Their city' });
  await button(window, 'Save').click();
  const question = dialog(page, 'Somebody else changed this record');
  await expect(question.getByText('Mara Quist saved it on', { exact: false })).toBeVisible();
  await expect(question.getByRole('radio')).toHaveCount(4);
  await shot(page, 'record-conflict');
  await button(question, 'Save').click();
  await expect(question.getByText('Choose one.')).toHaveCount(2);
  // Back to the form, with everything that was typed.
  await button(question, 'Back to My Changes').click();
  await expect(window.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Mine');
  await button(window, 'Save').click();
  await button(question, 'Take all of Mara Quist').click();
  await question.getByRole('radiogroup', { name: /Title/ }).or(question.getByRole('group', { name: /Title/ })).first().getByText('Yours').click();
  await button(question, 'Save').click();
  await expect(question).toHaveCount(0);
  await expect(window).toHaveCount(0);
  await expect.poll(() => valueOf(page, 'Lead', id, 'Title')).toBe('Mine');
  expect(await valueOf(page, 'Lead', id, 'City')).toBe('Their city');
  provoked(errors, 409);
});

test('the same while somebody writes in the fields of the page itself', async ({ page, world, errors }) => {
  const id = await newLead(page, 'Inline', { Title: 'Buyer' });
  savedByMara(world);
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('tab', { name: 'Details' }).first().click();
  await page.getByRole('button', { name: 'Edit Title' }).first().click();
  await page.locator('.dl-editing').getByRole('textbox', { name: 'Title', exact: true }).fill('Mine');
  await change(page, 'Lead', id, { Title: 'Theirs' });
  await button(page, 'Save').click();
  const question = dialog(page, 'Somebody else changed this record');
  await question.locator('label').filter({ hasText: 'Mara Quist' }).click();
  await button(question, 'Save').click();
  await expect(question).toHaveCount(0);
  await expect(page.getByText('Theirs').first()).toBeVisible();
  expect(await valueOf(page, 'Lead', id, 'Title')).toBe('Theirs');
  provoked(errors, 409);
});

test('a new lead goes without an owner, so that the server can give it to the next in turn; whoever may, chooses one', async ({ page, world }) => {
  asRep(world);
  await open(page, '/sales/o/Lead/list?filterName=AllLeads');
  const create = async (name: string): Promise<Record<string, unknown>> => {
    await button(page, 'New').click();
    const window = page.locator('.slds-modal').filter({ has: button(page, 'Save') });
    await window.getByRole('textbox', { name: 'Last Name' }).fill(name);
    await window.getByRole('textbox', { name: labelled('Company') }).fill(`${name} Company`);
    if (name === 'Chosen') await pick(page, window.getByRole('combobox', { name: 'Lead Owner' }), 'ben', 'Ben Carver');
    await shot(page, `new-lead-${name}`);
    await button(window, 'Save').click();
    await expect(window).toHaveCount(0);
    return (world.asked.filter((a) => a.method === 'POST' && a.path === '/records/Lead').at(-1)!.body as { values: Record<string, unknown> }).values;
  };
  expect(await create('Unowned')).not.toHaveProperty('OwnerId');
  world.as(['transfer']);
  await open(page, '/sales/o/Lead/list?filterName=AllLeads');
  expect((await create('Chosen'))['OwnerId']).toBe(BEN);
});

test('1,024 pixels wide and a long name: the strip, a list and a record still fit', async ({ page, world }) => {
  await world.program.call('PATCH', `/records/User/${world.me.id}`, { values: { FirstName: 'Maximiliane-Theodora', LastName: 'Wetherington-Featherstonehaugh' } });
  try {
    await page.setViewportSize({ width: 1024, height: 700 });
    await open(page, '/sales/o/Lead/list?filterName=AllLeads');
    await shot(page, 'small-list');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport();
    const id = await newLead(page, 'Narrow');
    await open(page, `/sales/r/Lead/${id}/view`);
    await shot(page, 'small-record');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await world.program.call('PATCH', `/records/User/${world.me.id}`, { values: { FirstName: 'Ann', LastName: 'Lee' } });
  }
});
