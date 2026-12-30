import { expect, settled, shot, test } from '../support/test';
import { change, dialog, make, newLead, open, query, showAs, valueOf } from './helpers';

// What a person does in Sales all day.

test('a new lead: the window, a missing field, saved and opened', async ({ page }) => {
  await open(page, '/sales/o/Lead/list');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const window = dialog(page, /New Lead/);
  await expect(window).toBeVisible();
  await settled(page);
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window.getByText('Complete this field.').first()).toBeVisible();
  await shot(page, 'window-new-lead');
  // Key by key: the first letter takes the field's error away, and the cursor has to stay.
  const company = window.getByRole('textbox', { name: '* Company', exact: true });
  await company.click();
  await page.keyboard.type('Quill Pens');
  await expect(company).toHaveValue('Quill Pens');
  await window.getByLabel('Last Name').fill('Quill');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/sales\/r\/Lead\/\w+\/view/);
  await expect(page.getByRole('heading', { name: 'Lead Quill', exact: true })).toBeVisible();
  await expect(page.getByText(/was created/)).toBeVisible();
});

test('a field changed in its place', async ({ page }) => {
  const id = await newLead(page, 'Inline');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Head of Purchasing');
  await shot(page, 'inline-edit');
  await page.locator('.dl-edit-footer').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.dl-edit-footer')).toHaveCount(0);
  await expect.poll(() => valueOf(page, 'Lead', id, 'Title')).toBe('Head of Purchasing');
});

test('an amount that can\'t be read stops the save, and nothing half read is kept', async ({ page }) => {
  const id = await newLead(page, 'Amount', { AnnualRevenue: 900 });
  const revenue = () => valueOf(page, 'Lead', id, 'AnnualRevenue');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const window = page.getByRole('dialog');
  const box = window.getByRole('textbox', { name: 'Annual Revenue', exact: true });
  await box.click();
  await page.keyboard.type('12abc');
  const save = window.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(window.getByText('Enter a valid value.')).toBeVisible();
  // The list of what is wrong waits for a press, so that it never covers the field it speaks about.
  await expect(page.getByRole('heading', { name: 'This could not be saved.' })).toHaveCount(0);
  await window.getByRole('button', { name: 'This could not be saved.' }).click();
  await expect(page.getByRole('dialog', { name: 'This could not be saved.' })).toContainText('Annual Revenue');
  await page.keyboard.press('Escape');
  expect(await revenue()).toBe(900);
  await box.fill('1250');
  await save.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(revenue).toBe(1250);
});

test('a call is logged from the lead and stands in the timeline', async ({ page }) => {
  const id = await newLead(page, 'Logged');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.locator('.dl-activity-buttons').getByRole('button', { name: 'More options for New Task' }).click();
  await page.getByRole('menuitem', { name: 'Log a Call' }).click();
  await page.getByRole('textbox', { name: 'Comments' }).fill('Rang six times.');
  await shot(page, 'composer-call');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/was created/)).toBeVisible();
  await settled(page);
  await expect(page.locator('.dl-activities').getByText(/Call/).first()).toBeVisible();
  await shot(page, 'lead-after-call');
});

test('the windows of the header buttons', async ({ page }) => {
  const id = await newLead(page, 'Buttons');
  await open(page, `/sales/r/Lead/${id}/view`);
  for (const name of ['Edit', 'Convert', 'Find Duplicates']) {
    await page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await settled(page);
    await shot(page, `window-${name.replace(/\W+/g, '-').toLowerCase()}`);
    await page.getByRole('dialog').getByRole('button', { name: /^(Cancel|Close)$/ }).last().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name: /more actions/i }).click();
  await shot(page, 'lead-more-actions');
});

test('a new task from the activity panel', async ({ page }) => {
  const id = await newLead(page, 'Tasked');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.locator('.dl-activity-buttons').getByRole('button', { name: 'New Task', exact: true }).click();
  await page.getByRole('combobox', { name: '* Subject' }).fill('Send papers');
  await shot(page, 'composer-task');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/was created/)).toBeVisible();
  await page.locator('.dl-activities').getByRole('link', { name: 'Send papers' }).click();

  const header = page.locator('.dl-highlights');
  await expect(header.getByRole('button', { name: 'Mark Complete' })).toBeVisible();
  await shot(page, 'task');
  await header.getByRole('button', { name: 'Edit Comments' }).click();
  await page.getByRole('textbox', { name: 'Comments' }).fill('Both forms.');
  await shot(page, 'window-edit-comments');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.dl-record').or(page.locator('#sf-main')).getByText('Both forms.').first()).toBeVisible();
  await header.getByRole('button', { name: 'Mark Complete' }).click();
  await expect(header.getByRole('button', { name: 'Completed' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Related' }).click();
  await settled(page);
  await shot(page, 'task-related');
  await header.getByRole('button', { name: 'Create Follow-Up Task' }).click();
  const follow = dialog(page, 'Follow Up');
  await expect(follow).toBeVisible();
  await expect(follow.getByRole('combobox', { name: 'Subject' }).or(follow.getByRole('textbox', { name: 'Subject' })).first()).toHaveValue('Send papers');
  await shot(page, 'window-follow-up');
});

test('list views: pick, sort, filter panel, charts, Kanban, split view', async ({ page }) => {
  await open(page, '/sales/o/Lead/list');
  await page.getByRole('button', { name: /Select a List View/i }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.dl-picker')).toHaveCount(0);
  await page.locator('h1.sf-list-title').click();
  await shot(page, 'list-picker');
  await page.getByRole('option').or(page.locator('.dl-picker-row')).filter({ hasText: /All Open Leads/i }).first().click();
  await settled(page);
  await shot(page, 'list-open-leads');
  await page.getByRole('button', { name: 'Show filters' }).click();
  await shot(page, 'list-filters');
  await page.getByRole('button', { name: 'Show charts' }).click();
  await settled(page);
  await shot(page, 'list-charts');
  await page.getByRole('button', { name: 'Hide charts' }).first().click();
  await page.getByRole('button', { name: 'List View Controls' }).click();
  await shot(page, 'list-controls');
  await page.keyboard.press('Escape');
  for (const display of ['Kanban', 'Split View', 'Table']) {
    await showAs(page, display);
    await shot(page, `list-${display.replace(' ', '-').toLowerCase()}`);
  }
});

test('opportunities as cards, and what Tasks opens with', async ({ page }) => {
  for (const [name, StageName, Amount] of [['Board small', 'Qualification', 1200], ['Board large', 'Qualification', 9000], ['Board agreed', 'Closed Won', 500]] as const) {
    await open(page, `/sales/r/Opportunity/${await make(page, 'Opportunity', { Name: name, StageName, Amount, CloseDate: '2027-03-01' })}/view`);
  }
  await open(page, '/sales/o/Opportunity/list?filterName=RecentlyViewedOpportunities');
  await showAs(page, 'Kanban');
  const column = page.locator('.sf-kanban-column').filter({ hasText: 'Qualification' });
  const cards = column.locator('.sf-kanban-card').filter({ hasText: 'Board' });
  await expect(cards).toHaveCount(2);
  await shot(page, 'opportunity-kanban');
  await showAs(page, 'Table');
  await open(page, '/sales/o/Task/list');
  await expect(page.getByRole('heading', { name: /Recently Viewed/ })).toBeVisible();
  await shot(page, 'tasks');
});

test('the pages and windows of accounts, contacts and campaigns', async ({ page }) => {
  for (const [object, values] of [['Account', { Name: 'Quill Pens Ltd' }], ['Contact', { LastName: 'Quillman' }], ['Campaign', { Name: 'Autumn Mailing' }]] as const) {
    await open(page, `/sales/r/${object}/${await make(page, object, values)}/view`);
    await shot(page, `page-${object}`);
    await page.getByRole('tab', { name: 'Related' }).first().click();
    await settled(page);
    await shot(page, `page-${object}-related`);
    await open(page, `/sales/o/${object}/new`);
    await expect(dialog(page, `New ${object}`)).toBeVisible();
    await settled(page);
    await shot(page, `window-new-${object}`);
  }
});

test('search, the plus menu and the profile', async ({ page }) => {
  await open(page, '/sales/o/Lead/list');
  const box = page.getByRole('combobox', { name: /Search/ }).or(page.getByRole('searchbox', { name: /^Search/ })).first();
  await box.fill('Harbor');
  await expect(page.getByRole('option', { name: /Harbor/ }).nth(1)).toBeVisible();
  await shot(page, 'search-suggestions');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/sales\/search\?q=Harbor/);
  await settled(page);
  await shot(page, 'search-results');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await shot(page, 'plus-menu');
  await page.getByRole('menuitem', { name: 'New Contact' }).click();
  await settled(page);
  await shot(page, 'composer-contact');
  await page.getByRole('button', { name: 'View profile' }).click();
  await shot(page, 'profile');
  await page.getByText('Compact', { exact: true }).click();
  await page.keyboard.press('Escape');
  await shot(page, 'compact');
  await page.getByRole('button', { name: 'App Builder', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('textbox', { name: 'Last name' })).toHaveValue('Owner');
});

test('an e-mail from the plus menu: related to, merge field, template, preview, and where it is written down', async ({ page }) => {
  const id = await newLead(page, 'Mailed', { Email: 'tester@example.com' });
  await open(page, '/sales/page/home');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'Email', exact: true }).click();
  await page.getByPlaceholder('Enter Subject...').fill('For {{{Recipient.Company}}}');
  await page.getByRole('button', { name: 'Write Down', exact: true }).click();
  await expect(page.getByText(/Choose the record this e-mail is about/)).toBeVisible();
  const about = page.getByRole('combobox', { name: /Related To/ });
  await about.click();
  await about.fill('Mailed');
  await page.getByRole('option', { name: /Mailed/ }).first().click();
  const to = page.getByRole('list', { name: 'To: addresses' });
  await expect(to).toContainText('Mailed <tester@example.com>');
  await page.getByRole('textbox', { name: 'To', exact: true }).fill('nobody');
  await page.keyboard.press('Enter');
  await expect(page.getByText('"nobody" is not an e-mail address.')).toBeVisible();
  await to.getByRole('button', { name: 'Remove nobody' }).click();
  await page.getByRole('textbox', { name: 'Email Body' }).click();
  await page.keyboard.type('Hello ');
  await page.getByRole('button', { name: 'Insert merge field' }).click();
  const merge = dialog(page, 'Insert Merge Field');
  await merge.getByRole('combobox', { name: 'Merge Field' }).click();
  await page.keyboard.type('Company');
  await page.getByRole('option', { name: 'Recipient: Company', exact: true }).click();
  await merge.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Email Body' })).toHaveText('Hello {{{Recipient.Company}}}');
  await shot(page, 'composer-email');
  const templates = page.getByRole('button', { name: 'Insert, create, or update template' });
  await templates.click();
  await page.getByRole('menuitem', { name: 'Save as New Template' }).click();
  await dialog(page, 'Save as New Template').getByRole('textbox', { name: /Email Template Name/ }).fill('Hello there');
  await dialog(page, 'Save as New Template').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('The template "Hello there" was saved.')).toBeVisible();
  await page.getByPlaceholder('Enter Subject...').fill('Something else');
  await templates.click();
  await page.getByRole('menuitem', { name: 'Insert Template' }).click();
  await shot(page, 'window-email-template');
  await dialog(page, 'Insert Email Template').getByRole('button', { name: 'Hello there', exact: true }).click();
  await expect(page.getByPlaceholder('Enter Subject...')).toHaveValue('Something else');
  await dialog(page, 'Insert Template').getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(page.getByPlaceholder('Enter Subject...')).toHaveValue('For {{{Recipient.Company}}}');
  await expect(page.getByRole('textbox', { name: 'Email Body' })).toHaveText('Hello {{{Recipient.Company}}}');
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(dialog(page, 'Preview Email').getByText('Hello Mailed Company')).toBeVisible();
  await shot(page, 'window-email-preview');
  await dialog(page, 'Preview Email').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Write Down', exact: true }).click();
  await expect.poll(async () => (await query(page, { object: 'EmailMessage', fields: ['Subject', 'WhoId'], filters: [{ field: 'WhoId', operator: 'equals', value: id }] })).map((m) => m.values['Subject'])).toEqual(['For Mailed Company']);
  await shot(page, 'email-written');
  await open(page, '/settings/not-sent');
  await expect(page.getByText('For Mailed Company').first()).toBeVisible();
  await shot(page, 'settings-written-emails');
});

test('a new event with an attendee', async ({ page }) => {
  const id = await newLead(page, 'Attending');
  await open(page, '/sales/page/home');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'New Event' }).click();
  await page.getByRole('combobox', { name: '* Subject' }).fill('Plan review');
  const people = page.getByRole('combobox', { name: 'Attendees' });
  await people.click();
  await people.fill('Attending');
  await page.getByRole('option', { name: /Attending/ }).first().click();
  await shot(page, 'composer-event');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/was created/)).toBeVisible();
  const [event] = await query(page, { object: 'Event', fields: ['Subject'], filters: [{ field: 'Subject', operator: 'equals', value: 'Plan review' }] });
  const guests = await query(page, { object: 'EventRelation', fields: ['RelationId'], filters: [{ field: 'EventId', operator: 'equals', value: event!.id }] });
  expect(guests.map((g) => g.values['RelationId'])).toEqual([id]);
});

test('an e-mail address opens the Email window, never the mail program of the computer; opted out it is plain text', async ({ page }) => {
  const email = 'written@example.com';
  const id = await newLead(page, 'Written', { Email: email });
  await open(page, `/sales/r/Lead/${id}/view`);
  const address = page.getByRole('link', { name: email, exact: true }).first();
  await expect(address).toHaveAttribute('href', `/sales/r/Lead/${id}/view`);
  await address.click();
  await expect(page.getByRole('list', { name: 'To: addresses' })).toContainText(email);
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);

  await change(page, 'Lead', id, { HasOptedOutOfEmail: true });
  await open(page, `/sales/r/Lead/${id}/view`);
  await expect(page.getByText(email, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: email, exact: true })).toHaveCount(0);
});

test('a change that is not saved is asked about before it is lost', async ({ page }) => {
  const id = await newLead(page, 'Unsaved');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Buyer');
  const question = dialog(page, 'Leave without saving?');
  const builder = page.getByRole('navigation', { name: 'Apps', exact: true }).getByRole('link', { name: 'App Builder' });
  await builder.click();
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Buyer');
  // The browser's own "Leave site?": for closing the tab, not for a phone link. The link is stopped here, so that nothing dials.
  const asks = (phone: boolean): Promise<boolean> => page.evaluate((withLink) => {
    if (withLink) {
      const link = document.body.appendChild(Object.assign(document.createElement('a'), { href: 'tel:555-0100' }));
      link.addEventListener('click', (e) => e.preventDefault(), { once: true });
      link.click();
    }
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    return leaving.defaultPrevented;
  }, phone);
  expect(await asks(false)).toBe(true);
  expect(await asks(true)).toBe(false);
  await builder.click();
  await question.getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(page).toHaveURL(/\/builder/);
});

test('a page asks for no more than it needs when it opens', async ({ page }) => {
  const id = await newLead(page, 'Counted');
  const asked: string[] = [];
  page.on('request', (r) => { const url = new URL(r.url()); if (url.pathname.startsWith('/api/')) asked.push(`${r.method()} ${url.pathname.replace(id, ':id')}`); });
  for (const path of [`/sales/r/Lead/${id}/view`, '/sales/o/Lead/list', '/sales/page/home']) {
    asked.length = 0;
    await open(page, path);
    expect(asked.length, `${path}: ${asked.join(', ')}`).toBeLessThan(60);
  }
});

test('an address with /new opens the window, and one that leads nowhere says so', async ({ page }) => {
  await open(page, '/sales/o/Account/new');
  await expect(dialog(page, /New Account/)).toBeVisible();
  await open(page, '/sales/o/Nothing/list');
  await shot(page, 'nowhere');
  await expect(page.getByRole('navigation', { name: 'Global' })).toBeVisible();
});
