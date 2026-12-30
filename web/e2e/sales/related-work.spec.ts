import { expect, programOf, settled, shot, test, type Locator, type Page } from '../support/test';
import { dialog, make, newLead, open, query, valueOf } from './helpers';

// Convert, campaigns, actionable lists, the intelligence view, Find Duplicates, the feed and notes.
const lead = (page: Page, name: string): Promise<string> => newLead(page, name, { FirstName: 'Test', Company: name, Email: `${name.toLowerCase()}@example.com` });
/** Clicks the box that is drawn: the real one is hidden, and a click on it lands beside it. */
const tick = async (row: Locator): Promise<void> => {
  await row.locator('.slds-checkbox_faux').click();
  await expect(row.getByRole('checkbox')).toBeChecked();
};
/** Finds the lead in the list, ticks it, and loads the list again: the tick has to stay. */
const tickInList = async (page: Page, name: string): Promise<void> => {
  await open(page, '/sales/o/Lead/list?filterName=AllLeads');
  await page.getByRole('searchbox', { name: /Search this list/ }).fill(name);
  await page.keyboard.press('Enter');
  const row = page.getByRole('row', { name: new RegExp(name) });
  await tick(row);
  const again = page.waitForResponse((r) => r.url().includes('/lists/') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Refresh', exact: true }).first().click();
  await again;
  await settled(page);
  await expect(row.getByRole('checkbox')).toBeChecked();
};
const choose = async (page: Page, box: Locator, text: string): Promise<void> => {
  await box.click();
  await box.fill(text);
  await page.getByRole('option', { name: new RegExp(`^(?!Show more results).*${text}`) }).first().click();
};

test('Convert: an account that is there, the finished screen, and the old address', async ({ page }) => {
  const id = await lead(page, 'Convertible');
  await make(page, 'Account', { Name: 'Convertible', BillingCity: 'Springfield' });
  await open(page, `/sales/o/Lead/convert?id=${id}`);
  const window = dialog(page, /Convert Lead/);
  await expect(window.getByText('1 Account Match')).toBeVisible();
  await shot(page, 'work-convert');
  const accountPart = window.getByRole('region', { name: 'Account' });
  await accountPart.locator('.slds-radio__label', { hasText: 'Choose Existing' }).click();
  await expect(accountPart.getByRole('radio', { name: 'Choose Existing' })).toBeChecked();
  await expect(accountPart.getByRole('radio', { name: 'Convertible' })).toBeChecked();
  await window.getByRole('textbox', { name: /Opportunity Name/ }).fill('');
  await window.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(window.getByText('Complete this field.')).toBeVisible();
  await window.getByRole('textbox', { name: /Opportunity Name/ }).fill('Plan review');
  await shot(page, 'work-convert-chosen');
  await window.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText('Your lead has been converted')).toBeVisible();
  await settled(page);
  await shot(page, 'work-converted');
  const [account, ...others] = await query(page, { object: 'Account', fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: 'Convertible' }], limit: 5 });
  expect(others).toEqual([]);
  expect(await query(page, { object: 'Opportunity', fields: ['Name'], filters: [{ field: 'AccountId', operator: 'equals', value: account!.id }], limit: 5 })).toHaveLength(1);
  await open(page, `/sales/r/Lead/${id}/view`);
  await expect(page).toHaveURL(/\/sales\/r\/Contact\//);
});

test('campaigns: from a lead to the campaign, its members and the lead again', async ({ page }) => {
  const [one, two] = [await lead(page, 'Mailable'), await lead(page, 'Postal')];
  const parent = await make(page, 'Campaign', { Name: 'Year of mail', IsActive: true });
  const campaign = await make(page, 'Campaign', { Name: 'Spring mailing', IsActive: true, ParentId: parent });
  await tickInList(page, 'Mailable');
  await page.getByRole('button', { name: 'Add to Campaign', exact: true }).click();
  const window = dialog(page, /Add to Campaign/);
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByText('Complete this field.')).toBeVisible();
  await choose(page, window.getByRole('combobox', { name: /^\*? ?Campaign/ }), 'Spring mailing');
  await shot(page, 'work-add-to-campaign');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('1 lead was added to Spring mailing.')).toBeVisible();

  await open(page, `/sales/r/Campaign/${campaign}/view`);
  await shot(page, 'work-campaign');
  await open(page, `/sales/r/Campaign/${campaign}/related/CampaignMember.CampaignId/view`);
  await expect(page.getByText(/Mailable/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Add Leads', exact: true }).click();
  const add = dialog(page, /Add Leads to Campaign/);
  await add.getByRole('searchbox').fill('Postal');
  await page.keyboard.press('Enter');
  await tick(add.getByRole('row', { name: /Postal/ }));
  await shot(page, 'work-add-leads');
  await add.getByRole('button', { name: 'Next', exact: true }).click();
  await add.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByText(/1 lead was added/)).toBeVisible();
  await expect(page.getByText(/Postal/).first()).toBeVisible();
  await shot(page, 'work-members');
  const members = await query(page, { object: 'CampaignMember', fields: ['LeadId', 'Status'], filters: [{ field: 'CampaignId', operator: 'equals', value: campaign }], limit: 10 });
  expect(members.map((m) => m.values['LeadId']).sort()).toEqual([one, two].sort());

  await page.getByRole('button', { name: /more actions/i }).first().click();
  await page.getByRole('menuitem', { name: 'Manage Campaign Members' }).click();
  const manage = dialog(page, /Manage Campaign Members/);
  await expect(manage.getByText('2 campaign members')).toBeVisible();
  await shot(page, 'work-manage-members');
});

test('actionable lists: a new list from a lead\'s row, and its page', async ({ page }) => {
  await lead(page, 'Actionable');
  await tickInList(page, 'Actionable');
  const direct = page.getByRole('button', { name: 'Add to an Actionable List', exact: true });
  if (!(await direct.isVisible())) await page.getByRole('button', { name: /more actions/i }).first().click();
  await page.getByText('Add to an Actionable List', { exact: true }).last().click();
  const window = dialog(page, /Add to an Actionable List/);
  await settled(page);
  await window.getByText('New Actionable List', { exact: true }).click();
  await window.getByRole('textbox', { name: /Name/ }).fill('Calls');
  await shot(page, 'work-add-to-list');
  await window.getByRole('button', { name: 'Create List', exact: true }).click();
  await expect(page.getByText('List Calls was created.')).toBeVisible();
  await page.getByRole('link', { name: 'Calls' }).first().click();
  await expect(page).toHaveURL(/\/sales\/r\/ActionableList\//);
  await settled(page);
  await page.getByRole('tab', { name: 'Related', exact: true }).click();
  await expect(page.getByText(/Members/).first()).toBeVisible();
  await settled(page);
  await expect(page.getByRole('link', { name: 'Test Actionable' }).first()).toBeVisible();
  await shot(page, 'work-actionable-list');
});

test('Intelligence View: tiles, a mark, and a change in a cell', async ({ page }) => {
  const id = await lead(page, 'Insightful');
  await make(page, 'Task', { Subject: 'Send the brochure', WhoId: id, ActivityDate: '2020-01-02', Status: 'Not Started', Priority: 'Normal' });
  await open(page, '/sales/o/Lead/pipelineInspection');
  await expect(page.getByRole('button', { name: /^Total Leads\s*\d/ })).toBeVisible();
  await shot(page, 'work-intelligence');
  await page.getByRole('button', { name: /^Overdue\s*\d/ }).click();
  const row = page.getByRole('row', { name: /Insightful/ });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^Mark Important/ }).click();
  await expect(row.getByRole('button', { name: /^Important:/ })).toBeVisible();
  await page.getByText('Important Leads', { exact: true }).click();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^View Activity/ }).click();
  await expect(page.getByText('Send the brochure')).toBeVisible();
  await shot(page, 'work-intelligence-activity');
});

test('a contact: its buttons, Add to Campaign and Find Duplicates', async ({ page }) => {
  const twin = { FirstName: 'Test', LastName: 'Twin', Email: 'twin@example.com' };
  const id = await make(page, 'Contact', twin);
  await make(page, 'Contact', twin);
  await make(page, 'Campaign', { Name: 'Contact mailing', IsActive: true });
  await open(page, `/sales/r/Contact/${id}/view`);
  await shot(page, 'work-contact');
  await page.getByRole('group', { name: 'Contact actions' }).getByRole('button', { name: /more actions/i }).click();
  await page.getByRole('menuitem', { name: 'Add to Campaign' }).click();
  const window = dialog(page, /Add to Campaign/);
  await choose(page, window.getByRole('combobox', { name: /^\*? ?Campaign/ }), 'Contact mailing');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('1 contact was added to Contact mailing.')).toBeVisible();
  await page.getByRole('group', { name: 'Contact actions' }).getByRole('button', { name: 'Find Duplicates', exact: true }).click();
  await expect(dialog(page, /Find Duplicates/).getByText(/1 potential duplicate/)).toBeVisible();
  await shot(page, 'work-duplicates');
});

test('Feed: a post on the tab', async ({ page }) => {
  await open(page, '/sales/n/Feed');
  await page.getByRole('textbox', { name: 'Share an update' }).click();
  await page.keyboard.type('A made-up update');
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const posts = page.getByRole('article', { name: /^Post by/ });
  await expect(posts.filter({ hasText: 'A made-up update' })).toBeVisible();
  await shot(page, 'work-feed');
  await page.getByRole('searchbox', { name: 'Search this feed' }).fill('made-up update');
  await page.keyboard.press('Enter');
  await expect(posts).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search this feed' }).fill('no such words');
  await page.keyboard.press('Enter');
  await expect(page.getByText('No posts match.')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search this feed' }).fill('');
  await expect(posts.first()).toBeVisible();
  await page.getByRole('button', { name: 'Filter Feed' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Polls' }).click();
  await expect(page.getByText('No posts match.')).toBeVisible();
  await page.getByRole('button', { name: 'Filter Feed' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'All Updates' }).click();

  const mine = posts.filter({ hasText: 'A made-up update' });
  const askToDelete = async (): Promise<void> => {
    await mine.getByRole('button', { name: /more actions/i }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
  };
  await askToDelete();
  await dialog(page, 'Delete Post').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(mine).toBeVisible();
  await askToDelete();
  await dialog(page, 'Delete Post').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(mine).toHaveCount(0);
});

test('Follow: a contact, an account and a lead, and the feed of what is followed', async ({ page }) => {
  const contact = await make(page, 'Contact', { FirstName: 'Test', LastName: 'Followed' });
  await open(page, `/sales/r/Contact/${contact}/view`);
  const follow = page.getByRole('button', { name: 'Follow', exact: true });
  await expect(follow).toBeVisible();
  await shot(page, 'work-follow');
  await follow.click();
  const unfollow = page.getByRole('button', { name: 'Unfollow', exact: true });
  await page.mouse.move(0, 0);
  await expect(unfollow).toBeVisible();
  await shot(page, 'work-following');
  await open(page, `/sales/r/Contact/${contact}/view`);
  await expect(unfollow).toBeVisible();

  await programOf(page).call('POST', `/feed/${contact}`, { html: 'A followed update' });
  await open(page, '/sales/n/Feed');
  await page.getByRole('combobox', { name: 'Feed', exact: true }).click();
  await page.getByRole('option', { name: 'What I Follow' }).click();
  await expect(page.getByRole('article', { name: /^Post by/ }).filter({ hasText: 'A followed update' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort by:' })).toHaveValue('Most Recent Activity');
  await shot(page, 'work-what-i-follow');

  await open(page, `/sales/r/Contact/${contact}/view`);
  await unfollow.click();
  await expect(follow).toBeVisible();
  const account = await make(page, 'Account', { Name: 'Followed' });
  await open(page, `/sales/r/Account/${account}/view`);
  await expect(follow).toBeVisible();
  await open(page, `/sales/r/Lead/${await lead(page, 'Unfollowed')}/view`);
  await expect(follow).toBeVisible();
});

test('Notes: written, saved by itself, and put on a lead', async ({ page }) => {
  await lead(page, 'Notable');
  const second = await lead(page, 'Quotable');
  await open(page, '/sales/o/Note/list');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByPlaceholder('Untitled Note').fill('Plan facts');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Compose text', exact: true }).click();
  await page.keyboard.type('Forty chairs in the hall.');
  await page.getByRole('button', { name: 'Add to Records' }).click();
  await choose(page, page.getByRole('combobox', { name: 'Add to Records' }), 'Notable');
  const records = page.getByRole('list', { name: 'Related to' }).getByRole('link');
  await expect(records).toHaveCount(1);
  await expect(page.getByText('Private', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await query(page, { object: 'Note', fields: ['Title', 'Body', 'ParentId'], filters: [{ field: 'Title', operator: 'equals', value: 'Plan facts' }], limit: 5 })).map((n) => [String(n.values['Body']).includes('Forty chairs'), typeof n.values['ParentId']])).toEqual([[true, 'string']]);

  const editor = page.getByRole('textbox', { name: 'Compose text', exact: true });
  const chooser = page.waitForEvent('filechooser');
  await editor.click();
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') });
  await expect.poll(() => editor.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await page.getByRole('button', { name: 'Add to Records' }).click();
  await choose(page, page.getByRole('combobox', { name: 'Add to Records' }), 'Quotable');
  await expect(records).toHaveCount(2);
  await shot(page, 'work-notes');

  await open(page, '/sales/o/Note/list');
  await expect.poll(() => editor.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await expect(records).toHaveCount(2);
  expect((await query(page, { object: 'Note', fields: ['Title'], filters: [{ field: 'ParentId', operator: 'equals', value: second }], limit: 5 })).map((n) => n.values['Title'])).toEqual(['Plan facts']);

  await page.getByRole('button', { name: 'View Version History' }).click();
  await expect(dialog(page, 'Version History').getByText('Current version')).toBeVisible();
  await settled(page);
  await shot(page, 'work-note-versions');
  await dialog(page, 'Version History').getByRole('button', { name: 'Close', exact: true }).click();
});
