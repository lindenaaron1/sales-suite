import { expect, programOf, settled, shot, test, type Locator, type Page } from '../support/test';
import { dialog, leadList, make, newLead, open, showAs } from './helpers';

// What happens to typed words when a person leaves, a record that is deleted beside its list, where the cursor goes in a
// cell, and notes opened on a record.
const contacts = (page: Page): Locator => page.getByRole('navigation').getByRole('link', { name: 'Contacts', exact: true });
const action = (page: Page, name: string): Locator => page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name, exact: true });
/** Goes to an address of the program in the same tab, so that Back stays inside the program. */
async function visit(page: Page, to: string): Promise<void> {
  await page.evaluate((path) => {
    window.history.pushState({ idx: (window.history.state as { idx: number }).idx + 1 }, '', path);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, to);
  await settled(page);
}
/** Whether the browser would ask before the tab is closed or loaded again. */
const holdsTab = (page: Page): Promise<boolean> => page.evaluate(() => {
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
});

test('the Edit window and a quick action ask before typed words are lost, and not after Save', async ({ page }) => {
  const id = await newLead(page, 'Typed');
  await open(page, '/sales/o/Lead/list');
  await contacts(page).click();
  await expect(page.getByRole('grid', { name: /Contacts/ })).toBeVisible();
  await visit(page, `/sales/r/Lead/${id}/view`);
  const question = dialog(page, 'Leave without saving?');
  const task = await make(page, 'Task', { Subject: 'Written about', Status: 'Not Started', Priority: 'Normal', WhoId: id });
  for (const [button, box] of [['Edit', 'Title'], ['Edit Comments', 'Comments']] as const) {
    if (button === 'Edit Comments') await visit(page, `/sales/r/Task/${task}/view`);
    await page.locator('.dl-highlights').getByRole('button', { name: button, exact: true }).click();
    const window = page.locator('.slds-modal').filter({ has: page.getByRole('button', { name: 'Save', exact: true }) });
    await expect(window).toBeVisible();
    expect(await holdsTab(page), `${button}: nothing typed yet`).toBe(false);
    await window.getByRole('textbox', { name: box, exact: true }).fill(`Owner ${button}`);
    expect(await holdsTab(page)).toBe(true);
    await page.goBack();
    await expect(question).toBeVisible();
    await shot(page, `window-unsaved-${button.replace(' ', '-').toLowerCase()}`);
    await question.getByRole('button', { name: 'Keep Editing' }).click();
    await expect(window.getByRole('textbox', { name: box, exact: true })).toHaveValue(`Owner ${button}`);
    await window.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window).toHaveCount(0);
    await expect(question).toHaveCount(0);
    expect(await holdsTab(page)).toBe(false);
  }
});

test('a task that is being written stays open from page to page, and only closing the tab asks', async ({ page }) => {
  await open(page, '/sales/o/Lead/list');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'New Task' }).click();
  await settled(page);
  expect(await holdsTab(page)).toBe(false);
  await page.getByRole('combobox', { name: 'Subject' }).fill('Look at the brakes');
  expect(await holdsTab(page)).toBe(true);
  await contacts(page).click();
  await expect(page.getByRole('grid', { name: /Contacts/ })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Subject' })).toHaveValue('Look at the brakes');
});

test('the X of a small window asks before something half written goes, and closes an untouched one at once', async ({ page }) => {
  const id = await newLead(page, 'Written');
  await open(page, `/sales/r/Lead/${id}/view`);
  const question = dialog(page, 'Leave without saving?');
  const task = dialog(page, 'New Task');
  const start = async (): Promise<void> => {
    await page.getByRole('button', { name: 'Global Actions' }).click();
    await page.getByRole('menuitem', { name: 'New Task' }).click();
    await settled(page);
  };
  const cross = task.getByRole('button', { name: /^Close/ });
  await start();
  await cross.click();
  await expect(task).toHaveCount(0);
  await expect(question).toHaveCount(0);

  await start();
  await task.getByRole('combobox', { name: 'Subject' }).fill('Look at the brakes');
  await cross.click();
  await expect(question).toBeVisible();
  await shot(page, 'close-question');
  await expect(question.getByRole('button', { name: 'Keep Editing' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(task.getByRole('combobox', { name: 'Subject' })).toHaveValue('Look at the brakes');
  await cross.click();
  await question.getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(task).toHaveCount(0);
  await expect(question).toHaveCount(0);

  await make(page, 'Note', { Title: 'Paint', Body: 'Red.', ParentId: id });
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('tab', { name: 'Related' }).click();
  await page.getByRole('button', { name: 'Paint' }).click();
  const note = page.getByRole('dialog', { name: 'Note', exact: true });
  await note.getByPlaceholder('Untitled Note').fill('Another title');
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(note.getByPlaceholder('Untitled Note')).toHaveValue('Another title');
  await note.getByRole('button', { name: 'Cancel', exact: true }).click();
  await question.getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(note).toHaveCount(0);
});

test('a changed line of addresses counts as written', async ({ page }) => {
  await open(page, '/sales/page/home');
  const mail = dialog(page, /Email/);
  const question = dialog(page, 'Leave without saving?');
  const start = async (): Promise<void> => {
    await page.getByRole('button', { name: 'Global Actions' }).click();
    await page.getByRole('menuitem', { name: 'Email', exact: true }).click();
    await settled(page);
  };
  const cross = mail.getByRole('button', { name: /^Close/ });
  await start();
  await cross.click();
  await expect(mail).toHaveCount(0);
  await start();
  await mail.getByRole('textbox', { name: 'To', exact: true }).fill('tester@example.com');
  await page.keyboard.press('Enter');
  await cross.click();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await mail.getByRole('button', { name: 'Remove tester@example.com' }).click();
  await cross.click();
  await expect(mail).toHaveCount(0);
  await expect(question).toHaveCount(0);
});

test('a new task: Subject offers its usual words while one types, and Name looks in one kind of record at a time', async ({ page }) => {
  await newLead(page, 'Pickable');
  await open(page, '/sales/o/Lead/list');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'New Task' }).click();
  await settled(page);
  const task = dialog(page, 'New Task');
  const subject = task.getByRole('combobox', { name: 'Subject' });
  await subject.click();
  await expect(page.getByRole('option')).toHaveText(['Call', 'Email', 'Send Quote', 'Other']);
  await subject.fill('send');
  await expect(page.getByRole('option')).toHaveText(['Send Quote']);
  await shot(page, 'task-subject');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(subject).toHaveValue('Send Quote');
  await expect(page.getByRole('option')).toHaveCount(0);

  const name = task.getByRole('combobox', { name: 'Name', exact: true });
  const kind = task.getByRole('button', { name: /^Pick an object/ }).first();
  const pick = async (plural: string): Promise<void> => {
    await kind.click();
    await page.getByRole('menuitemcheckbox', { name: plural, exact: true }).click();
    await expect(name).toHaveAttribute('placeholder', `Search ${plural}...`);
  };
  await pick('Contacts');
  await shot(page, 'task-kinds');
  const offered = page.getByRole('option', { name: /^New / });
  await name.click();
  await expect(offered).toHaveText(['New Contact']);
  await pick('Leads');
  await name.fill('Pickable');
  await expect(offered).toHaveText(['New Lead']);
  await page.getByRole('option', { name: /^Show more results for/ }).click();
  const all = page.getByRole('dialog', { name: 'Advanced Search' });
  await expect(all.getByRole('combobox', { name: 'Object' })).toHaveValue('Leads');
  await expect(all.getByRole('button', { name: 'New Lead' })).toBeVisible();
  await shot(page, 'task-more-results');
  await all.getByRole('row', { name: /Pickable/ }).first().dblclick();
  // The name is chosen, and a lead's task relates to nothing else: no choice of object is left.
  await expect(task.getByRole('button', { name: /^Pick an object/ })).toHaveCount(0);
});

test('a record that is deleted beside its list goes from both sides, and the list stays', async ({ page }) => {
  await newLead(page, 'Aster', { Company: 'Beside' });
  await newLead(page, 'Zinnia', { Company: 'Beside' });
  await open(page, await leadList(page, 'Beside', ['Name', 'Company', 'Status']));
  await showAs(page, 'Split View');
  const row = (name: string): Locator => page.getByRole('option', { name: new RegExp(`^${name} `) });
  await row('Aster').click();
  await settled(page);
  await page.getByRole('group', { name: 'Lead actions' }).getByRole('button', { name: 'Show more actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await dialog(page, 'Delete Lead').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('No record selected')).toBeVisible();
  await expect(page).toHaveURL(/filterName=Beside/);
  await expect(row('Zinnia')).toBeVisible();
  await expect(row('Aster')).toHaveCount(0);
  await shot(page, 'split-deleted');
});

test('a double-click opens a cell, and the cursor goes to the field and not to its help', async ({ page, program }) => {
  await program.call('POST', '/builder/fields/Lead', { name: 'Nickname__c', label: 'Nickname', body: { label: 'Nickname', type: 'Text', length: 80, inlineHelpText: 'What everybody calls them.' }, addToLayouts: ['Lead.Lead Layout'] });
  await newLead(page, 'Aster', { Company: 'Cells' });
  await newLead(page, 'Zinnia', { Company: 'Cells' });
  await open(page, await leadList(page, 'Cells', ['Name', 'Title', 'Nickname__c']));
  await showAs(page, 'Table');
  const cell = (row: number, column: string): Locator => page.getByRole('button', { name: `Edit ${column}: Item ${row}` }).locator('xpath=ancestor::td');
  await cell(1, 'Title').dblclick({ position: { x: 20, y: 10 } });
  await expect(page.locator('.sf-cell-editor input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.sf-cell-editor')).toHaveCount(0);

  await page.locator('th.sf-td-tick .slds-checkbox_faux').click();
  await cell(2, 'Nickname').dblclick({ position: { x: 20, y: 10 } });
  const editor = dialog(page, 'Edit Nickname');
  await expect(editor.getByText('Update 2 selected items')).toBeVisible();
  await expect(editor.locator('.sf-help')).toBeVisible();
  await expect(editor.getByRole('textbox', { name: 'Nickname' })).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await shot(page, 'list-cell-many');
});

test('a field that was changed in a window meanwhile is not written over, another one is no obstacle', async ({ page, errors }) => {
  const id = await newLead(page, 'Twice');
  await open(page, `/sales/r/Lead/${id}/view`);
  const inWindow = async (field: string, text: string): Promise<void> => {
    await action(page, 'Edit').click();
    const window = dialog(page, /^Edit /);
    await window.getByRole('textbox', { name: field, exact: true }).fill(text);
    await window.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(window).toHaveCount(0);
    await settled(page);
  };
  const inPlace = async (text: string): Promise<void> => {
    await page.getByRole('button', { name: 'Edit Title' }).click();
    await page.getByRole('textbox', { name: 'Title' }).fill(text);
  };
  const save = page.locator('.sf-frame-main').getByRole('button', { name: 'Save', exact: true });
  await inPlace('Pat Example');
  await inWindow('Website', 'Owner');
  await save.click();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveCount(0);
  await expect(page.getByText('Pat Example').first()).toBeVisible();

  await inPlace('Sam Example');
  await inWindow('Title', 'Kim Example');
  await save.click();
  await expect(page.getByText(/changed somewhere else while you were editing it/).first()).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Sam Example');
  await shot(page, 'record-changed-meanwhile');
  // The server refused both saves; the first went through on the second try.
  expect(errors.splice(0)).toEqual([expect.stringContaining('409'), expect.stringContaining('409')]);
});

test('the same field can be changed again at once, before the page has read the record anew', async ({ page }) => {
  const id = await newLead(page, 'Again');
  await open(page, `/sales/r/Lead/${id}/view`);
  let slow = false;
  await page.route(/\/api\/crm\/pages\/record\//, async (route) => { if (slow) await new Promise((r) => { setTimeout(r, 2500); }); await route.continue(); });
  const box = page.getByRole('textbox', { name: 'Title' });
  const save = page.locator('.sf-frame-main').getByRole('button', { name: 'Save', exact: true });
  slow = true;
  for (const [before, text] of [['', 'Pat Example'], ['Pat Example', 'Sam Example']] as const) {
    await page.getByRole('button', { name: 'Edit Title' }).click();
    await expect(box).toHaveValue(before);
    await box.fill(text);
    await save.click();
    await expect(box).toHaveCount(0);
  }
  slow = false;
  await expect(page.getByText('Sam Example').first()).toBeVisible();
  await expect(page.getByText(/changed somewhere else/)).toHaveCount(0);
});

test('leaving without saving closes the window, and leaving the Sales asks about a window at the bottom', async ({ page }) => {
  const id = await newLead(page, 'Left');
  await open(page, '/sales/o/Lead/list');
  await visit(page, `/sales/r/Lead/${id}/view`);
  const question = dialog(page, 'Leave without saving?');
  await action(page, 'Edit').click();
  const window_ = dialog(page, /^Edit /);
  await window_.getByRole('textbox', { name: 'Website', exact: true }).fill('https://www.example.com');
  await page.goBack();
  await question.getByRole('button', { name: 'Leave Without Saving' }).click();
  await expect(page.getByRole('grid', { name: /Leads/ })).toBeVisible();
  await expect(window_).toHaveCount(0);

  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'New Task' }).click();
  const subject = page.getByRole('combobox', { name: 'Subject' });
  await subject.fill('Look at the brakes');
  await visit(page, '/builder');
  await expect(question).toContainText('window at the bottom of the page');
  await shot(page, 'leave-sales-with-task');
  await question.getByRole('button', { name: 'Keep Editing' }).click();
  await expect(page).toHaveURL(/\/sales\/o\/Lead\/list/);
  await expect(subject).toHaveValue('Look at the brakes');
});

test('the tab of a deleted record leaves the navigation bar', async ({ page, program }) => {
  await program.call('POST', '/builder/objects', { name: 'Crate__c', label: 'Crate', pluralLabel: 'Crates', nameField: { type: 'Text', label: 'Crate Name' } });
  const crate = await make(page, 'Crate__c', { Name: 'Made up' });
  await open(page, `/sales/r/Crate__c/${crate}/view`);
  const tab = page.getByRole('navigation', { name: 'Global' }).getByRole('link', { name: /Made up/ });
  await expect(tab).toBeVisible();
  await page.getByRole('group', { name: 'Crate actions' }).getByRole('button', { name: /^(Delete|Show more actions)$/ }).first().click();
  const inMenu = page.getByRole('menuitem', { name: 'Delete', exact: true });
  if (await inMenu.isVisible()) await inMenu.click();
  await dialog(page, 'Delete Crate').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(/was deleted/)).toBeVisible();
  await expect(tab).toHaveCount(0);
});

test('a note opened on a record is among the recent ones, and the title of the Notes tab opens its lists', async ({ page }) => {
  const id = await newLead(page, 'Noted');
  await make(page, 'Note', { Title: 'Brakes', Body: 'Squeak.', ParentId: id });
  await open(page, '/sales/o/Note/list');
  await expect(page.getByRole('main').getByText('Brakes')).toHaveCount(0);
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.getByRole('tab', { name: 'Related' }).click();
  const note = page.getByRole('button', { name: 'Brakes' });
  await note.scrollIntoViewIfNeeded();
  const asked = page.waitForResponse((r) => /\/notes\/\w+$/.test(new URL(r.url()).pathname));
  await note.click();
  await asked;
  await page.keyboard.press('Escape');
  await open(page, '/sales/o/Note/list');
  await expect(page.getByRole('main').getByText('Brakes').first()).toBeVisible();

  const title = page.locator('h1.sf-list-title');
  await title.click();
  const menu = page.getByRole('menu', { name: 'Select a List View' });
  await expect(menu).toBeVisible();
  await shot(page, 'notes-lists');
  await title.click();
  await expect(menu).toHaveCount(0);
  await title.click();
  await menu.getByRole('menuitemcheckbox', { name: 'All Notes' }).click();
  await expect(title).toHaveText('All Notes');
});

test('the message of a button that made a record leads to it', async ({ page }) => {
  const id = await newLead(page, 'Linked');
  await page.route('**/api/crm/actions/Task.EditDescription', (route) => (route.request().method() === 'POST'
    ? route.fulfill({ json: { toast: { variant: 'success', title: 'Lead "Linked" was created.', record: { object: 'Lead', id, name: 'Linked' } }, changed: [] } })
    : route.continue()));
  await open(page, `/sales/r/Task/${await make(page, 'Task', { Subject: 'Linking', Status: 'Not Started', Priority: 'Normal' })}/view`);
  await page.locator('.dl-highlights').getByRole('button', { name: 'Edit Comments' }).click();
  await dialog(page, 'Edit Comments').getByRole('button', { name: 'Save', exact: true }).click();
  const link = page.locator('.slds-notify').getByRole('link', { name: 'Linked' });
  await expect(link).toHaveAttribute('href', `/sales/r/Lead/${id}/view`);
  await shot(page, 'toast-link');
});
