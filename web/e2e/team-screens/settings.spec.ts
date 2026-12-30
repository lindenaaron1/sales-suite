import { dialog, open } from '../sales/helpers';
import { expect, settled, shot, tick, type Locator, type Page } from '../support/test';
import { ANN, BEN, CODE, CODES, FROM_BACKUP_ASK, labelled, MARA, NO_OPEN_INVITATION, OLD, OTHER_NETWORK, PASSWORD, PASSWORD_NOT_RIGHT, provoked, SAME_COMPUTER_ASK, test, type World, ZOE } from './world';

const button = (at: Page | Locator, name: string | RegExp): Locator => at.getByRole('button', { name, exact: true });
const secret = (at: Page | Locator, name: string): Locator => at.getByLabel(labelled(name));
async function choose(page: Page, box: Locator, option: string | RegExp): Promise<void> {
  await box.click();
  await page.getByRole('option', { name: option }).first().click();
}
const said = (page: Page, text: string | RegExp): Promise<void> => expect(page.locator('.slds-notify_toast').filter({ hasText: text }).first()).toBeVisible();
const card = (page: Page, title: string): Locator => page.locator('.slds-card').filter({ has: page.getByRole('heading', { name: title }) });
const row = (page: Page, name: string): Locator => page.getByRole('row').filter({ hasText: name });
async function fromMenu(page: Page, name: string, entry: string): Promise<void> {
  // The name of a manager stands in the lines of others too.
  await page.getByRole('row').filter({ has: button(page, name) }).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: entry, exact: true }).click();
}
const side = (page: Page): Locator => page.getByRole('navigation', { name: 'Settings' });
const asRep = (world: World): void => world.as(['Lead.see', 'Lead.create', 'Lead.edit'], ['Sales']);

test('the settings of an admin, of a sales rep, and of a server', async ({ page, world }) => {
  await open(page, '/settings');
  await expect(side(page).getByRole('link')).toHaveText(['General', 'My sign-in', 'AI connection', 'Written E-Mails', 'People', 'Roles', 'Sharing', 'Giving out leads', 'Activity log', 'Office']);
  await shot(page, 'settings-admin');
  world.mode = 'server';
  await open(page, '/settings/team');
  await expect(side(page).getByRole('link').last()).toHaveText('Server');
  await expect(button(page, 'Turn Off Team Mode')).toHaveCount(0);
  await shot(page, 'settings-server');
  asRep(world);
  await open(page, '/settings/people');
  await expect(side(page).getByRole('link')).toHaveText(['General', 'My sign-in', 'AI connection', 'Written E-Mails']);
  await expect(page.getByText('There is nothing at this address.')).toBeVisible();
  // The clock and the currency are the whole team's.
  await open(page, '/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'General' })).toBeVisible();
  // An admin keeps the names of everybody, so there is nothing to type and nothing to save.
  const mine = card(page, 'Your name and e-mail address');
  await expect(mine.getByText('ann@example.com')).toBeVisible();
  await expect(mine.getByText('An admin changes them in Settings, under People.')).toBeVisible();
  await expect(mine.getByRole('textbox')).toHaveCount(0);
  await expect(button(mine, 'Save')).toHaveCount(0);
  await shot(page, 'settings-general-rep');
  await expect(page.getByRole('combobox')).toHaveCount(0);
  expect(world.asked.some((a) => a.path === '/team/people')).toBe(false);
});

test('my sign-in: a new password, new recovery codes, and ending where one is signed in', async ({ page, world, errors }) => {
  await open(page, '/settings/sign-in');
  await secret(page, 'Present password').fill('wrong');
  await secret(page, 'New password').fill('orange anchor quiet meadow');
  await secret(page, 'The same password again').fill('orange anchor quiet meadow');
  await shot(page, 'settings-sign-in');
  await button(page, 'Change Password').click();
  await expect(page.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await secret(page, 'Present password').fill(PASSWORD);
  await button(page, 'Change Password').click();
  await said(page, 'Your password was changed.');
  await expect(secret(page, 'New password')).toHaveValue('');
  expect(world.sent('PUT', '/password').at(-1)!.body).toEqual({ old: PASSWORD, next: 'orange anchor quiet meadow' });

  await button(page, 'Make New Codes').click();
  const codes = page.getByRole('dialog');
  await expect(secret(codes, 'Your password')).toBeFocused();
  await secret(codes, 'Your password').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(codes.getByText('Type your password and the six figures that the app shows.')).toBeVisible();
  await secret(codes, 'The six figures that the app shows now').fill('123 456');
  await page.keyboard.press('Enter');
  await expect(codes.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveText([...CODES].reverse());
  // The old ones have stopped, so this window can't be lost by a slip.
  await page.keyboard.press('Escape');
  await expect(codes).toBeVisible();
  await shot(page, 'settings-new-codes');
  await tick(codes.getByRole('checkbox', { name: 'I have saved them' }));
  await button(codes, 'Done').click();
  await expect(codes).toHaveCount(0);

  const places = card(page, 'Where you are signed in');
  await expect(places.getByRole('row')).toHaveCount(4);
  await expect(places.getByRole('row').filter({ hasText: 'This one' }).getByRole('button')).toHaveCount(0);
  await places.getByRole('button', { name: /^End: Safari on a Mac/ }).click();
  await said(page, 'It was signed out there.');
  await expect(places.getByRole('row')).toHaveCount(3);
  await button(places, 'End All Others').click();
  await button(page.getByRole('dialog'), 'End').click();
  await expect(places.getByRole('row')).toHaveCount(2);
  expect(world.sent('POST', '/recovery-codes')[0]!.body).toEqual({ password: PASSWORD, code: CODE });
  provoked(errors, 400);
});

test('my sign-in: a new phone, with the password and a code of the old one', async ({ page, world, errors }) => {
  await open(page, '/settings/sign-in');
  await button(page, 'Set Up a New Phone').click();
  const first = dialog(page, 'Set up a new phone');
  await expect(secret(first, 'Your password')).toBeFocused();
  await secret(first, 'Your password').fill('wrong');
  await first.getByRole('textbox', { name: 'A code from the old phone, or a recovery code' }).fill('123 456');
  await button(first, 'Go On').click();
  await expect(first.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await shot(page, 'settings-new-phone');
  await secret(first, 'Your password').fill(PASSWORD);
  await first.getByRole('textbox', { name: 'A code from the old phone, or a recovery code' }).fill('123 456');
  await button(first, 'Go On').click();
  expect(world.sent('POST', '/authenticator').at(-1)!.body).toEqual({ password: PASSWORD, code: CODE });
  const second = dialog(page, 'Set up your new phone');
  await expect(second.getByRole('img', { name: /The picture for your authenticator app/ })).toBeVisible();
  await expect(second.getByText('the old one goes on working', { exact: false })).toBeVisible();
  await shot(page, 'settings-new-phone-picture');
  await second.getByRole('textbox', { name: 'The six figures that the app shows now' }).fill(CODE);
  await button(second, 'Go On').click();
  const codes = dialog(page, 'Your new recovery codes');
  await tick(codes.getByRole('checkbox', { name: 'I have saved them' }));
  await button(codes, 'Done').click();
  await said(page, 'Your new phone is set up.');
  await expect(page.getByText('Everywhere else you were signed out, and the key of your AI program ended.')).toBeVisible();
  provoked(errors, 400);
});

test('what only the person may do asks for the password first, and a refusal leaves the window open', async ({ page, world, errors }) => {
  world.proof = ['password', 'code'];
  await open(page, '/settings/people');
  await fromMenu(page, 'Mara Quist', 'Reset Password');
  await button(page.getByRole('dialog'), 'Reset').click();
  const question = dialog(page, 'Is it you?');
  await expect(secret(question, 'Your password')).toBeFocused();
  await shot(page, 'settings-is-it-you');
  await button(question, 'Go On').click();
  await expect(question.getByText('Type your password and the code from your phone.')).toBeVisible();
  await secret(question, 'Your password').fill('wrong');
  await secret(question, 'The code from your phone').fill('123 456');
  await button(question, 'Go On').click();
  await expect(question.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await expect(secret(question, 'The code from your phone')).toHaveValue('');
  await secret(question, 'Your password').fill(PASSWORD);
  await secret(question, 'The code from your phone').fill('123 456');
  await page.keyboard.press('Enter');
  await expect(dialog(page, 'An invitation for Mara Quist')).toBeVisible();
  expect(world.sent('POST', `/team/people/${MARA}/reset`).map((a) => a.body)).toEqual([{ what: 'password' }, { what: 'password', password: 'wrong', code: CODE }, { what: 'password', password: PASSWORD, code: CODE }]);
  provoked(errors, 400);
});

test('AI connection: a key of one\'s own, shown once and put into the steps, and the keys of everybody for an admin', async ({ page, world }) => {
  world.keys = [{ id: 'k0', label: 'Claude on the laptop', person: { id: BEN, name: 'Ben Carver' }, madeAt: '2026-12-01T10:00:00Z', lastUsedAt: '2026-12-20T10:00:00Z', lastClient: 'Claude Desktop' }];
  await open(page, '/settings/ai');
  await page.getByRole('radio', { name: 'Build only' }).check({ force: true });
  const mine = card(page, 'Your keys');
  await expect(mine.getByText('You have no key yet.')).toBeVisible();
  await button(mine, 'Make a Key').click();
  const window = dialog(page, /key/i);
  await button(window, 'Make the Key').click();
  await expect(window.getByText('Give the key a name.')).toBeVisible();
  await window.getByRole('textbox', { name: 'Name of the key' }).fill('Claude at the front desk');
  await button(window, 'Make the Key').click();
  await expect(window.getByLabel('Text to copy')).toHaveText('ssk_example_4f7a9c2e8b1d6035');
  await shot(page, 'settings-new-key');
  await button(window, 'Done').click();
  await expect(mine.getByRole('rowheader', { name: 'Claude at the front desk' })).toBeVisible();
  await page.getByText('Claude Code', { exact: true }).click();
  await expect(page.getByLabel('Text to copy').filter({ hasText: 'claude mcp add' })).toContainText('ssk_example_4f7a9c2e8b1d6035');
  await expect(page.getByLabel('Text to copy').filter({ hasText: 'claude mcp add' })).toContainText('"C:\\Sales Suite\\node.exe" "C:\\Sales Suite\\mcp.mjs"');
  await shot(page, 'settings-ai');
  const all = card(page, 'Keys of the whole team');
  await all.getByRole('button', { name: 'Cancel the key Claude on the laptop of Ben Carver' }).click();
  await button(page.getByRole('dialog'), 'Cancel Key').click();
  await said(page, 'The key Claude on the laptop was cancelled.');
  await expect(all.getByText('Ben Carver')).toHaveCount(0);
  asRep(world);
  // A computer that doesn't know its own files never shows those of the main computer.
  world.here = null;
  await open(page, '/settings/ai');
  await expect(card(page, 'Your keys')).toBeVisible();
  await page.getByText('Claude Code', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Where is mcp.mjs now? Type the whole path' }).fill('D:\\tools\\server\\mcp.mjs');
  // The line is for the computer that shows the page: PowerShell on Windows, the Terminal elsewhere.
  await expect(page.getByLabel('Text to copy').filter({ hasText: 'claude mcp add' })).toContainText(process.platform === 'win32' ? '"--" node "D:\\tools\\server\\mcp.mjs"' : "-- node 'D:\\tools\\server\\mcp.mjs'");
  await expect(card(page, 'Keys of the whole team')).toHaveCount(0);
});

test('people: add and invite, edit, deactivate and give the records away, switch on again', async ({ page, world, errors, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/settings/people');
  // Who is switched off is not in the way.
  await expect(page.getByRole('grid', { name: 'People' }).getByRole('row')).toHaveCount(5);
  await shot(page, 'settings-people');
  await button(page, 'Add a Person').click();
  const window = page.getByRole('dialog');
  await expect(window.getByRole('textbox', { name: 'First name' })).toBeFocused();
  await button(window, 'Save and Invite').click();
  await expect(window.getByText('Complete this field.')).toHaveCount(3);
  await window.getByRole('textbox', { name: 'First name' }).fill('Nils');
  await window.getByRole('textbox', { name: 'Last name' }).fill('Berg');
  await window.getByRole('textbox', { name: 'E-mail' }).fill('mara@example.com');
  await expect(window.getByRole('textbox', { name: 'Sign-in name' })).toHaveValue('mara@example.com');
  await expect(window.getByRole('combobox', { name: 'Role' })).toHaveValue('Rep');
  await choose(page, window.getByRole('combobox', { name: 'Manager' }), /Mara Quist/);
  await window.getByText('Only these').click();
  await tick(window.getByRole('checkbox', { name: 'App Builder' }), false);
  await shot(page, 'settings-person');
  await button(window, 'Save and Invite').click();
  await expect(window.getByText('Somebody else has this sign-in name. Choose another one.')).toBeVisible();
  await window.getByRole('textbox', { name: 'E-mail' }).fill('nils@example.com');
  await button(window, 'Save and Invite').click();
  expect(world.sent('POST', '/team/people').at(-1)!.body).toMatchObject({ firstName: 'Nils', loginName: 'nils@example.com', role: 'rep', managerId: MARA, apps: ['Sales'] });
  const invitation = dialog(page, 'An invitation for Nils Berg');
  await expect(invitation.getByText('they copy the whole text, choose File, "Join a team…", and press Join.', { exact: false })).toBeVisible();
  await button(invitation, 'Copy the invitation').click();
  // Windows ends the lines of what is copied in its own way.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n')).toBe(await invitation.getByLabel('Text to copy').textContent());
  await shot(page, 'settings-invitation');
  await button(invitation, 'Done').click();
  await expect(row(page, 'Nils Berg')).toContainText('Invited');

  await button(page, 'Ben Carver').click();
  await expect(window.getByRole('combobox', { name: 'Role' })).toBeVisible();
  await window.getByRole('textbox', { name: 'Title' }).fill('Inside Sales');
  await page.keyboard.press('Escape');
  await button(dialog(page, 'Leave without saving?'), 'Keep Editing').click();
  await button(window, 'Save').click();
  await said(page, 'Ben Carver was saved.');
  expect(world.people.find((p) => p.id === BEN)!.title).toBe('Inside Sales');

  await fromMenu(page, 'Ben Carver', 'Deactivate');
  await expect(window.getByText('They own 31 records. What happens to them?')).toBeVisible();
  await button(window, 'Deactivate').click();
  await expect(window.getByText('Choose a person.')).toBeVisible();
  await choose(page, window.getByRole('combobox', { name: 'Give their records to' }), 'Mara Quist');
  await shot(page, 'settings-deactivate');
  await button(window, 'Deactivate').click();
  await said(page, "Ben Carver can't sign in any more.");
  expect(world.sent('POST', `/team/people/${BEN}/off`)[0]!.body).toEqual({ giveTo: MARA });
  await expect(row(page, 'Ben Carver')).toHaveCount(0);
  await choose(page, page.getByRole('combobox', { name: 'Show' }), 'Switched off');
  await expect(row(page, 'Ben Carver')).toContainText('Switched off');
  await fromMenu(page, 'Ben Carver', 'Switch On Again');
  await button(window, 'Switch On').click();
  await said(page, 'Ben Carver can sign in again.');
  await choose(page, page.getByRole('combobox', { name: 'Show' }), 'Everybody');

  // Nobody locks themself out from their own line. It leads to the page of their own sign-in.
  await row(page, 'ann@example.com').getByRole('button').last().click();
  await expect(page.getByRole('menuitem')).toHaveText(['Edit', 'Change My Password', 'Set Up a New Phone', 'Where I Am Signed In']);
  await shot(page, 'settings-people-own-line');
  await page.getByRole('menuitem', { name: 'Set Up a New Phone' }).click();
  await expect(page).toHaveURL(/\/settings\/sign-in$/);

  // The server has the last word about the last admin.
  world.people = world.people.map((p) => (p.id === MARA ? { ...p, role: 'admin' } : p));
  await open(page, '/settings/people');
  await fromMenu(page, 'Mara Quist', 'Deactivate');
  await window.getByText('Leave them with Mara Quist').click();
  await button(window, 'Deactivate').click();
  await expect(window.getByText('This is the only admin who can sign in. Make somebody else an admin first, and let them finish their sign-in.')).toBeVisible();
  await button(window, 'Cancel').click();
  provoked(errors, 400);
  provoked(errors, 409);
});

test('people: the records of somebody who is off already, and a question before a role changes', async ({ page, world }) => {
  await open(page, '/settings/people');
  const window = page.getByRole('dialog');
  await choose(page, page.getByRole('combobox', { name: 'Show' }), 'Switched off');
  await fromMenu(page, 'Kurt Blom', 'Give Their Records to…');
  await expect(window.getByText('Kurt Blom is switched off and still owns 4 records.', { exact: false })).toBeVisible();
  await choose(page, window.getByRole('combobox', { name: 'Give their records to' }), 'Mara Quist');
  await shot(page, 'settings-give-records');
  await button(window, 'Give Them Away').click();
  await said(page, 'Mara Quist has the records of Kurt Blom now.');
  expect(world.sent('POST', `/team/people/${OLD}/off`)[0]!.body).toEqual({ giveTo: MARA });
  await row(page, 'Kurt Blom').getByRole('button').last().click();
  await expect(page.getByRole('menuitem')).toHaveText(['Edit', 'Switch On Again']);
  await page.keyboard.press('Escape');

  await choose(page, page.getByRole('combobox', { name: 'Show' }), 'At work');
  await button(page, 'Ben Carver').click();
  await choose(page, dialog(page, 'Edit Ben Carver').getByRole('combobox', { name: 'Role' }), /^Admin/);
  await button(dialog(page, 'Edit Ben Carver'), 'Save').click();
  const question = dialog(page, 'Make Ben Carver an admin');
  await expect(question.getByText('An admin sees and changes every record of everybody.', { exact: false })).toBeVisible();
  await expect(button(question, 'Cancel')).toBeFocused();
  await shot(page, 'settings-make-admin');
  await button(question, 'Cancel').click();
  expect(world.sent('PATCH', `/team/people/${BEN}`)).toHaveLength(0);
  await button(dialog(page, 'Edit Ben Carver'), 'Save').click();
  await button(question, 'Make an Admin').click();
  await said(page, 'Ben Carver was saved.');
  // Only what is different goes out.
  expect(world.sent('PATCH', `/team/people/${BEN}`)[0]!.body).toEqual({ role: 'admin' });

  // Giving up one's own rights is asked with stronger words.
  await button(page, ANN).click();
  await choose(page, dialog(page, `Edit ${ANN}`).getByRole('combobox', { name: 'Role' }), /^Manager/);
  await button(dialog(page, `Edit ${ANN}`), 'Save').click();
  await expect(dialog(page, 'Give up being an admin').getByText("You can't take this back yourself.", { exact: false })).toBeVisible();
  await button(dialog(page, 'Give up being an admin'), 'Cancel').click();
  expect(world.sent('PATCH', `/team/people/${world.me.id}`)).toHaveLength(0);
});

test('people: resetting the password and the second step, taking an invitation back, and where somebody is signed in', async ({ page, world, errors }) => {
  world.mode = 'server';
  await open(page, '/settings/people');
  const window = page.getByRole('dialog');
  for (const [entry, what] of [['Reset Password', 'password'], ['Reset Second Step', 'authenticator']] as const) {
    await fromMenu(page, 'Mara Quist', entry);
    await expect(window.getByText('Mara Quist is signed out everywhere at once', { exact: false })).toBeVisible();
    await button(window, 'Reset').click();
    await expect(window.getByLabel('Text to copy')).toHaveText(`https://suite.example.com/invitation#tok-${MARA}`);
    await expect(window.getByText('They open it in their browser.', { exact: false })).toBeVisible();
    await button(window, 'Done').click();
    expect(world.sent('POST', `/team/people/${MARA}/reset`).at(-1)!.body).toEqual({ what });
  }
  // In an office their program has joined already, so they give it the new text.
  world.mode = 'office';
  await page.reload();
  await fromMenu(page, 'Mara Quist', 'Reset Password');
  await button(window, 'Reset').click();
  await expect(window.getByText('choose File, "New text from the admin…", and press "Use it".', { exact: false })).toBeVisible();
  await button(window, 'Done').click();
  await fromMenu(page, 'Zoe Varga', 'New Invitation');
  await button(window, 'Invite').click();
  await button(window, 'Done').click();
  // An invitation that is open can be taken back, one that is over can't.
  await fromMenu(page, 'Zoe Varga', 'Take Back the Invitation');
  await expect(window.getByText('From now on nobody gets in with the invitation of Zoe Varga.', { exact: false })).toBeVisible();
  await shot(page, 'settings-take-back');
  await button(window, 'Take Back').click();
  await said(page, 'The invitation of Zoe Varga was taken back.');
  expect(world.sent('DELETE', `/team/people/${ZOE}/invite`)).toHaveLength(1);
  await expect(row(page, 'Zoe Varga')).toContainText('No invitation');
  await row(page, 'Zoe Varga').getByRole('button').last().click();
  await expect(page.getByRole('menuitem', { name: 'New Invitation' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Take Back the Invitation' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Used in the meantime: the server has the last word.
  await fromMenu(page, 'Mara Quist', 'Take Back the Invitation');
  world.people = world.people.map((p) => (p.id === MARA ? { ...p, invitedUntil: null } : p));
  await button(window, 'Take Back').click();
  await expect(window.getByText(NO_OPEN_INVITATION)).toBeVisible();
  await button(window, 'Cancel').click();
  provoked(errors, 409);
  await fromMenu(page, 'Mara Quist', 'Where They Are Signed In');
  await expect(window.getByRole('row').filter({ hasText: 'The Sales Suite program on RECEPTION' })).toBeVisible();
  // Each person ends their own.
  await expect(window.getByRole('button', { name: /^End/ })).toHaveCount(0);
  await shot(page, 'settings-their-sessions');
  await button(window, 'Close').last().click();
});

test('people: two hundred of them, with long names, in a window of 1,024 pixels', async ({ page, world }) => {
  const long = 'Maximiliane-Theodora Wetherington-Featherstonehaugh of the Northern Region';
  world.people = [...world.people, ...Array.from({ length: 200 }, (_, i) => ({ ...world.people[2]!, id: `p${i}`, firstName: i === 0 ? long : `Person ${String(i).padStart(3, '0')}`, lastName: 'Example', loginName: `person.${i}@${i === 0 ? 'a-very-long-department-name.' : ''}example.com`, managerId: MARA }))];
  await page.setViewportSize({ width: 1024, height: 700 });
  await open(page, '/settings/people');
  await expect(page.getByRole('heading', { name: 'People (204)' })).toBeVisible();
  await shot(page, 'settings-people-200');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('searchbox', { name: 'Search the people' }).fill('person 17');
  await expect(page.getByRole('heading', { name: 'People (12)' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search the people' }).fill('wetherington');
  await expect(page.getByRole('heading', { name: 'People (1)' })).toBeVisible();
  await button(page, `${long} Example`).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, 'settings-person-long');
  // Nobody can be their own manager.
  await page.getByRole('dialog').getByRole('combobox', { name: 'Manager' }).fill('wetherington');
  await expect(page.getByRole('option', { name: /Wetherington/ })).toHaveCount(0);
});

test('roles: one role at a time, "See" carries the others, and nothing is lost by a slip', async ({ page, world }) => {
  await open(page, '/settings/roles');
  await expect(page.getByRole('radio', { name: 'Manager' })).toBeChecked();
  await page.getByText('Rep', { exact: true }).click();
  const tick = (right: string): Locator => page.getByRole('checkbox', { name: `Leads: ${right}` });
  await expect(tick('Delete')).not.toBeChecked();
  await shot(page, 'settings-roles');
  await tick('See').press('Space');
  for (const right of ['See', 'Create', 'Edit']) await expect(tick(right)).not.toBeChecked();
  await tick('Export').press('Space');
  await expect(tick('See')).toBeChecked();
  await page.getByText('Admin', { exact: true }).click();
  const question = page.getByRole('dialog');
  await expect(question).toBeVisible();
  await shot(page, 'settings-roles-leave');
  await page.keyboard.press('Escape');
  await expect(tick('Export')).toBeChecked();
  await button(page, 'Save').first().click();
  await said(page, 'The role Rep was saved.');
  expect(world.roles[2]!.objects['lead']).toEqual({ see: true, create: false, edit: false, delete: false, import: false, export: true });
  await page.getByText('Admin', { exact: true }).click();
  await expect(page.getByText('Admin may do everything and sees every record.', { exact: false })).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.getByText('Manager', { exact: true }).click();
  await shot(page, 'settings-roles-small');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('sharing: opening an object asks first, and closing it again too', async ({ page, world }) => {
  await open(page, '/settings/sharing');
  const accounts = page.getByRole('combobox', { name: 'Who sees records of Accounts' });
  await expect(accounts).toHaveValue('Only the owner and those above');
  await expect(page.locator('.st-fact').filter({ hasText: 'Contact Roles' })).toContainText('Opportunities');
  await shot(page, 'settings-sharing');
  await choose(page, accounts, /Everybody can read and change/);
  await expect(dialog(page, 'Open Accounts to everybody')).toBeVisible();
  await button(page.getByRole('dialog'), 'Cancel').click();
  expect(world.sharing['Account']).toBe('private');
  await choose(page, accounts, /Everybody can read and change/);
  await button(page.getByRole('dialog'), 'Open').click();
  await said(page, 'Saved for Accounts.');
  await expect(accounts).toHaveValue('Everybody can read and change');
  await choose(page, accounts, /Only the owner/);
  await expect(dialog(page, 'Close Accounts again').getByText('everybody else stops seeing these records', { exact: false })).toBeVisible();
  expect(world.sharing['Account']).toBe('edit');
  await button(page.getByRole('dialog'), 'Close').click();
  await expect.poll(() => world.sharing['Account']).toBe('private');
});

test('giving out leads: the order of the people, by keyboard too, and by themselves', async ({ page, world }) => {
  await open(page, '/settings/turns');
  const people = page.getByRole('list', { name: 'Who gets leads, in this order' }).getByRole('listitem');
  await expect(people).toHaveText([/Mara Quist/, /Ben Carver.*Next/]);
  await button(page, 'Move Ben Carver up').press('Enter');
  await choose(page, page.getByRole('combobox', { name: 'Add a person' }), ANN);
  await expect(people).toHaveText([/Ben Carver/, /Mara Quist/, new RegExp(ANN)]);
  await page.getByText('Give out new leads by themselves').click();
  await shot(page, 'settings-turns');
  await button(page, 'Take Mara Quist out').click();
  await button(page, 'Save').click();
  await said(page, 'Saved.');
  expect(world.turns).toMatchObject({ people: [BEN, world.me.id], newOnes: true });
});

test('activity log: filters, and older lines', async ({ page, world }) => {
  await open(page, '/settings/log');
  const lines = page.getByRole('table').getByRole('row');
  await expect(lines).toHaveCount(51);
  await expect(lines.nth(6)).toContainText('Something new');
  await shot(page, 'settings-log');
  await button(page, 'Show Older Lines').click();
  await expect(lines).toHaveCount(101);
  await button(page, 'Show Older Lines').click();
  await expect(lines).toHaveCount(121);
  await expect(button(page, 'Show Older Lines')).toHaveCount(0);
  await choose(page, page.getByRole('combobox', { name: 'What' }), 'Export');
  await expect(lines).toHaveCount(21);
  await choose(page, page.getByRole('combobox', { name: 'Who' }), 'Zoe Varga');
  await expect(page.getByText('Nothing here.')).toBeVisible();
  expect(world.lines).toHaveLength(120);
});

test('the office: keeping awake, the text for another computer, the backup, and turning team mode off', async ({ page, world, errors }) => {
  await open(page, '/settings/team');
  await expect(page.getByRole('heading', { name: 'The main computer: FRONT-DESK' })).toBeVisible();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  await expect(page.getByText('They copy the whole text, choose File, "Join a team…", and press Join.', { exact: false })).toBeVisible();
  await page.getByText('Keep it awake while it is plugged in').click();
  await expect.poll(() => world.office.keepAwake).toBe(true);
  await choose(page, page.getByRole('combobox', { name: 'Sign out after' }), '1 hour');
  await said(page, 'Everybody is signed out after 1 hour now.');
  expect(world.sent('PUT', '/settings').at(-1)!.body).toMatchObject({ value: 60 });
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/');
  await expect(page.getByText('There is no backup yet. Choose a folder', { exact: false })).toBeVisible();
  await shot(page, 'settings-office');
  await page.getByRole('textbox', { name: 'Folder on FRONT-DESK' }).fill('E:\\Backups');
  await choose(page, page.getByRole('combobox', { name: 'Every day at' }), '7:00 PM');
  await button(page, 'Save').click();
  await said(page, 'Saved.');
  expect(world.sent('PUT', '/team/backup')[0]!.body).toEqual({ folder: 'E:\\Backups', hour: 19, keep: 14 });
  await button(page, 'Back Up Now').click();
  await said(page, 'The backup is done.');
  await expect(page.getByText(/The last backup was made .* \(48\.3 MB\)/)).toBeVisible();
  await expect(card(page, 'Computers of the team').getByRole('rowheader')).toHaveText(['RECEPTION', 'WAREHOUSE-2']);
  await page.locator('.st-page').evaluate((e) => e.scrollIntoView({ block: 'end' }));
  await shot(page, 'settings-office-end');
  await button(page, 'Turn Off Team Mode').click();
  const window = dialog(page, 'Turn off team mode');
  await secret(window, 'Your password').fill('wrong');
  await window.getByRole('textbox', { name: 'The code from your phone' }).fill('123 456');
  await button(window, 'Turn Off').click();
  await expect(window.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await shot(page, 'settings-turn-off');
  await secret(window, 'Your password').fill(PASSWORD);
  await button(window, 'Turn Off').click();
  // One person again, without a sign-in.
  await expect(page.getByRole('heading', { name: 'Work as a team' })).toBeVisible();
  await expect(side(page).getByRole('link')).toHaveText(['General', 'AI connection', 'Written E-Mails', 'Team']);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  provoked(errors, 400);
});

test('the office says what is missing when the others can\'t reach it, and when a backup went wrong', async ({ page, world }) => {
  world.office = { ...world.office, reachable: false, problem: 'The Windows firewall keeps the others out. Open Windows Security, Firewall & network protection, Allow an app through firewall, Change settings. Find Node.js JavaScript Runtime, tick Private, and press OK. Windows asks for an administrator.', backup: { folder: 'E:\\Backups', hour: 18, keep: 14, last: { at: '2026-12-20T18:00:00Z', file: null, bytes: null, problem: "The folder E:\\Backups can't be found. Plug in the disk." } } };
  await open(page, '/settings/team');
  await expect(page.getByText("The other computers can't reach it")).toBeVisible();
  await expect(page.getByText('The Windows firewall keeps the others out.', { exact: false })).toBeVisible();
  await expect(page.getByText(/went wrong\. The folder E:\\Backups can't be found\. Plug in the disk\./)).toBeVisible();
  await shot(page, 'settings-office-problem');
});

test('the office after its data came in a backup: the door waits until an admin says that this is the main computer now', async ({ page, world }) => {
  world.office = { ...world.office, reachable: false, waits: 'main-computer', problem: FROM_BACKUP_ASK, computers: [] };
  await open(page, '/settings/team');
  await expect(page.getByText("The other computers can't reach it")).toBeVisible();
  await expect(page.getByText('two main computers would each keep a part of your work', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is Our Office Network')).toHaveCount(0);
  await button(page, 'This Is the Main Computer Now').click();
  const window = dialog(page, 'This is the main computer now');
  await expect(window.getByText('The old main computer must stay off for good.', { exact: false })).toBeVisible();
  await expect(window.getByText('choose File, "Leave the team…", then File, "Join a team…"', { exact: false })).toBeVisible();
  await expect(window.getByText('Whoever was invited and has not joined yet needs a new invitation: under "People", open the menu beside their name and choose "New Invitation".')).toBeVisible();
  await shot(page, 'settings-office-from-backup');
  // Cancel asks the main computer nothing.
  await button(window, 'Cancel').click();
  await expect(window).toHaveCount(0);
  expect(world.sent('POST', '/team/office/here')).toHaveLength(0);
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/h4Tn9bRe');
  await button(page, 'This Is the Main Computer Now').click();
  await button(dialog(page, 'This is the main computer now'), 'Yes, This Computer').click();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  await expect(page.getByText('copy the text for joining and give it to everybody', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is the Main Computer Now')).toHaveCount(0);
  expect(world.sent('POST', '/team/office/here')).toHaveLength(1);
  expect(world.sent('POST', '/team/office/here')[0]!.body).toEqual({});
  // The text that was shown belongs to the old main computer: the new one is asked for anew.
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/Qm7xW2pK');
});

test('the office that lost what it remembered: an admin says that this is still the main computer, and nobody joins again', async ({ page, world }) => {
  world.office = { ...world.office, reachable: false, waits: 'same-computer', problem: SAME_COMPUTER_ASK };
  await open(page, '/settings/team');
  await expect(page.getByText("The other computers can't reach it")).toBeVisible();
  await expect(page.getByText('What this computer remembered about its office was lost', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is the Main Computer Now')).toHaveCount(0);
  await expect(button(page, 'This Is Our Office Network')).toHaveCount(0);
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/h4Tn9bRe');
  // The other answer leads to the question of a new main computer, and Cancel asks the main computer nothing.
  await button(page, 'The Data Came From Another Computer').click();
  const other = dialog(page, 'This is the main computer now');
  await expect(other.getByText('The old main computer must stay off for good.', { exact: false })).toBeVisible();
  await button(other, 'Cancel').click();
  await button(page, 'This Is Still the Main Computer').click();
  const window = dialog(page, 'This is still the main computer');
  await expect(window.getByText('Then nothing changes for the others, and they work on as before.', { exact: false })).toBeVisible();
  await expect(window.getByText('This answer makes no network a network of your office.', { exact: false })).toBeVisible();
  await expect(window.getByText('press Cancel and choose "The Data Came From Another Computer"', { exact: false })).toBeVisible();
  await shot(page, 'settings-office-same-computer');
  await button(window, 'Cancel').click();
  expect(world.sent('POST', '/team/office/here')).toHaveLength(0);
  await button(page, 'This Is Still the Main Computer').click();
  await button(dialog(page, 'This is still the main computer'), 'Yes, the Same Computer').click();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  await expect(button(page, 'This Is Still the Main Computer')).toHaveCount(0);
  expect(world.sent('POST', '/team/office/here').map((a) => a.body)).toEqual([{ same: true }]);
  // Its connection is the one it had: the text for joining stays, and the computers that joined are still listed.
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/h4Tn9bRe');
  await expect(card(page, 'Computers of the team').getByRole('rowheader')).toHaveText(['RECEPTION', 'WAREHOUSE-2']);
});

test('the office in another network: the door waits until an admin says that this is the office network', async ({ page, world }) => {
  world.office = { ...world.office, reachable: false, waits: 'network', otherNetwork: true, problem: OTHER_NETWORK };
  await open(page, '/settings/team');
  await expect(page.getByText("The other computers can't reach it")).toBeVisible();
  await expect(page.getByText('This computer is in another network than the one of your office', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is the Main Computer Now')).toHaveCount(0);
  await button(page, 'This Is Our Office Network').click();
  const window = dialog(page, 'This is our office network');
  await expect(window.getByText('In a hotel, a café or a Wi-Fi for guests, press Cancel.', { exact: false })).toBeVisible();
  await shot(page, 'settings-office-other-network');
  await button(window, 'Cancel').click();
  expect(world.sent('POST', '/team/office/network')).toHaveLength(0);
  await button(page, 'This Is Our Office Network').click();
  await button(dialog(page, 'This is our office network'), 'Yes, Our Network').click();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  await expect(button(page, 'This Is Our Office Network')).toHaveCount(0);
  expect(world.sent('POST', '/team/office/network')).toHaveLength(1);
  // With the door open in the office, a second network that nobody named is said in one line, and the button stays quiet.
  world.office = { ...world.office, otherNetwork: true };
  await button(page, 'Look Again').click();
  await expect(page.getByText('This computer is also in a network that nobody has called your office network.', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is Our Office Network')).toBeVisible();
});

test('the office in two networks that nobody named: each is named in its question, and one yes is for one network', async ({ page, world }) => {
  const wifi = { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' }, cable = { card: 'Ethernet 2', range: '10.0.5.0/24', address: '10.0.5.7' };
  world.office = { ...world.office, reachable: false, waits: 'network', otherNetwork: true, otherNetworks: [wifi, cable], problem: OTHER_NETWORK };
  await open(page, '/settings/team');
  await expect(button(page, 'This Is Our Office Network')).toHaveCount(0);
  await expect(page.getByText('address 192.168.1.20', { exact: true })).toBeVisible();
  await expect(page.getByText('address 10.0.5.7', { exact: true })).toBeVisible();
  await button(page, 'This Is Our Office Network: Wi-Fi').click();
  const window = dialog(page, 'This is our office network');
  await expect(window.getByText('This is about one network: the one of "Wi-Fi", in which FRONT-DESK has the address 192.168.1.20.', { exact: false })).toBeVisible();
  await expect(window.getByText('In a hotel, a café or a Wi-Fi for guests, press Cancel.', { exact: false })).toBeVisible();
  await shot(page, 'settings-office-two-networks');
  await button(window, 'Yes, Our Network').click();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  expect(world.sent('POST', '/team/office/network').map((a) => a.body)).toEqual([wifi]);
  // The other one still waits for its own word, now alone and named beside its button.
  await expect(page.getByText('This computer is also in a network that nobody has called your office network.', { exact: false })).toBeVisible();
  await expect(button(page, 'This Is Our Office Network: Wi-Fi')).toHaveCount(0);
  await expect(page.getByText('Ethernet 2, address 10.0.5.7', { exact: true })).toBeVisible();
  await button(page, 'This Is Our Office Network').click();
  await expect(dialog(page, 'This is our office network').getByText('the one of "Ethernet 2", in which FRONT-DESK has the address 10.0.5.7', { exact: false })).toBeVisible();
  await button(dialog(page, 'This is our office network'), 'Yes, Our Network').click();
  await expect(button(page, 'This Is Our Office Network')).toHaveCount(0);
  expect(world.sent('POST', '/team/office/network').map((a) => a.body)).toEqual([wifi, cable]);
});

test('a question about the main computer names the network that the answer takes as the office, and the answer sends that one', async ({ page, world }) => {
  const wifi = { card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' }, cable = { card: 'Ethernet 2', range: '10.0.5.0/24', address: '10.0.5.7' };
  world.office = { ...world.office, reachable: false, waits: 'main-computer', problem: FROM_BACKUP_ASK, computers: [], otherNetwork: true, otherNetworks: [wifi] };
  await open(page, '/settings/team');
  // While the computer itself is asked about, no network has a button of its own.
  await expect(button(page, /This Is Our Office Network/)).toHaveCount(0);
  await button(page, 'This Is the Main Computer Now').click();
  const window = dialog(page, 'This is the main computer now');
  await expect(window.getByText('Your yes also makes the network that FRONT-DESK is in at this moment a network of your office: the one of "Wi-Fi" (address 192.168.1.20).', { exact: false })).toBeVisible();
  await expect(window.getByText('In a hotel, a café or a Wi-Fi for guests, press Cancel.', { exact: false })).toBeVisible();
  await shot(page, 'settings-office-from-backup-network');
  // The computer gets into a second network while the question is open: the answer is about the one that was named.
  world.office = { ...world.office, otherNetworks: [wifi, cable] };
  await button(window, 'Yes, This Computer').click();
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  expect(world.sent('POST', '/team/office/here').map((a) => a.body)).toEqual([{ networks: [wifi] }]);
  await expect(page.getByText('This computer is also in a network that nobody has called your office network.', { exact: false })).toBeVisible();
  await expect(page.getByText('Ethernet 2, address 10.0.5.7', { exact: true })).toBeVisible();
});

test('the office seen from another computer: what is done at the main computer itself is one sentence there, not a button', async ({ page, world }) => {
  world.office = { ...world.office, atMainComputer: false, otherNetwork: true, otherNetworks: [{ card: 'Wi-Fi', range: '192.168.1.0/24', address: '192.168.1.20' }], backup: { folder: 'E:\\Backups', hour: 18, keep: 14, last: null } };
  await open(page, '/settings/team');
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  await expect(page.getByText('FRONT-DESK is also in a network that nobody has called your office network. The door stays shut there.')).toBeVisible();
  await expect(page.getByText('An admin can call it your office network only at the main computer of the team itself, FRONT-DESK.')).toBeVisible();
  await expect(button(page, /This Is Our Office Network/)).toHaveCount(0);
  // The backups: where they go is read, not typed. One can still be made now.
  const backups = card(page, 'Daily backup');
  await expect(backups.getByText('The backups go to E:\\Backups on FRONT-DESK. Where and when they are made is set at the main computer of the team itself, FRONT-DESK.')).toBeVisible();
  await expect(backups.getByRole('textbox', { name: 'Folder on FRONT-DESK' })).toHaveCount(0);
  await expect(button(backups, 'Save')).toHaveCount(0);
  await expect(backups.getByRole('combobox', { name: 'Every day at' })).toBeDisabled();
  await expect(backups.getByRole('combobox', { name: 'Keep the backups of' })).toBeDisabled();
  await button(backups, 'Back Up Now').click();
  await said(page, 'The backup is done.');
  // A new connection: nobody types a password to be told afterwards that it is done elsewhere.
  const part = card(page, 'Make a new connection');
  await expect(part.getByText('A new connection is made at the main computer of the team itself, FRONT-DESK.')).toBeVisible();
  await expect(button(part, 'Make a New Connection')).toHaveCount(0);
  await shot(page, 'settings-office-from-another-computer');
  expect(world.sent('PUT', '/team/backup')).toHaveLength(0);
  expect(world.sent('POST', '/team/office/network')).toHaveLength(0);
});

test('the office asks once more while the main computer is still looking at its network', async ({ page, world }) => {
  world.office = { ...world.office, reachable: false, looking: true, problem: "This computer isn't connected to a network." };
  await open(page, '/settings/team');
  await expect(page.getByText("The other computers can't reach it")).toBeVisible();
  world.office = { ...world.office, reachable: true, looking: false, problem: null };
  // Nobody presses anything.
  await expect(page.getByText('The other computers can reach it')).toBeVisible();
  const asked = world.sent('GET', '/team/office').length;
  await page.waitForTimeout(2500);
  expect(world.sent('GET', '/team/office')).toHaveLength(asked);
});

test('the office: a new connection after a backup was lost, with the password and a code', async ({ page, world, errors }) => {
  await open(page, '/settings/team');
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/h4Tn9bRe');
  const part = card(page, 'Make a new connection');
  await expect(part.getByText('Everybody but you is signed out at once.', { exact: false })).toBeVisible();
  await expect(part.getByText('choose File, "Leave the team…", then File, "Join a team…" with the new text you give them, and sign in again', { exact: false })).toBeVisible();
  await expect(part.getByText('Whoever was invited and has not joined yet needs a new invitation: under "People", open the menu beside their name and choose "New Invitation".', { exact: false })).toBeVisible();
  await expect(part.getByText('After a lost or stolen backup also reset the password and the second step of everybody, under "People"', { exact: false })).toBeVisible();
  await button(part, 'Make a New Connection').click();
  const window = dialog(page, 'Make a new connection');
  await button(window, 'Make It').click();
  await expect(window.getByText('Type your password and the code from your phone.')).toBeVisible();
  await secret(window, 'Your password').fill('wrong');
  await window.getByRole('textbox', { name: 'The code from your phone' }).fill('123 456');
  await button(window, 'Make It').click();
  await expect(window.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await shot(page, 'settings-new-connection');
  expect(world.connections).toBe(0);
  await secret(window, 'Your password').fill(PASSWORD);
  await button(window, 'Make It').click();
  await said(page, 'The new connection is made. Give everybody the new text.');
  await expect(window).toHaveCount(0);
  expect(world.sent('POST', '/team/office/new-connection').at(-1)!.body).toEqual({ password: PASSWORD, code: CODE });
  // Nobody has joined with the new connection yet, and the text that was shown is the old one: it is gone.
  await expect(page.getByText('No other computer has joined yet.')).toBeVisible();
  await button(page, 'Show the Text').click();
  await expect(page.getByLabel('Text to copy')).toContainText('SalesSuiteTeam1/Qm7xW2pK');
  provoked(errors, 400);
});

test('one person: what a team is, turning it on, and the first sign-in', async ({ page, world }) => {
  world.mode = 'solo';
  await open(page, '/settings/team');
  await expect(side(page).getByRole('link')).toHaveText(['General', 'AI connection', 'Written E-Mails', 'Team']);
  await expect(page.getByText('It never opens to the internet.', { exact: false })).toBeVisible();
  await shot(page, 'settings-solo-team');
  await button(page, 'Turn On Team Mode').click();
  const window = dialog(page, 'Turn on team mode');
  await expect(window.getByRole('textbox', { name: 'Name of the team' })).toBeFocused();
  await expect(window.getByRole('textbox', { name: 'Your name' })).toHaveValue(ANN);
  await expect(window.getByText('Who of your team before may sign in again?')).toHaveCount(0);
  await button(window, 'Go On').click();
  await expect(window.getByText('Fill in every box.')).toBeVisible();
  await window.getByRole('textbox', { name: 'Name of the team' }).fill('Harbor Supplies');
  await window.getByRole('textbox', { name: 'Your sign-in name' }).fill('ann@example.com');
  await secret(window, 'Password').fill(PASSWORD);
  await secret(window, 'The same password again').fill(PASSWORD);
  await button(window, 'Go On').click();
  await expect(window.getByText('Tick the box at the end to confirm.')).toBeVisible();
  await tick(window.getByRole('checkbox', { name: /FRONT-DESK shall hold the data for the team/ }));
  await shot(page, 'settings-turn-on');
  await button(window, 'Go On').click();
  const phone = dialog(page, 'Set up your second step');
  await expect(phone.getByRole('textbox', { name: 'The six figures that the app shows now' })).toBeFocused();
  await shot(page, 'settings-turn-on-phone');
  // One step back, and what was typed is still there.
  await button(phone, 'Back').click();
  await expect(window.getByRole('textbox', { name: 'Name of the team' })).toHaveValue('Harbor Supplies');
  await button(window, 'Go On').click();
  await phone.getByRole('textbox', { name: 'The six figures that the app shows now' }).fill(CODE);
  await button(phone, 'Go On').click();
  const codes = dialog(page, 'Your recovery codes');
  await expect(codes.getByText("Team mode isn't on yet.", { exact: false })).toBeVisible();
  await expect(button(codes, 'Turn On Team Mode')).toBeDisabled();
  await tick(codes.getByRole('checkbox', { name: 'I have saved them' }));
  await shot(page, 'settings-turn-on-codes');
  // Nothing has changed until now.
  expect(world.mode).toBe('solo');
  await button(codes, 'Turn On Team Mode').click();
  await expect(side(page).getByRole('link', { name: 'Office' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(world.sent('POST', '/team/office/on')[0]!.body).toMatchObject({ team: 'Harbor Supplies', again: [] });
});

test('one person who had a team before: nobody of it comes back without a tick', async ({ page, world }) => {
  world.mode = 'solo';
  world.earlier = [
    { id: BEN, name: 'Ben Carver', loginName: 'ben@example.com', role: 'Manager', admin: false, state: 'active' },
    { id: MARA, name: 'Mara Quist', loginName: 'mara@example.com', role: 'Admin', admin: true, state: 'active' },
    { id: ZOE, name: 'Zoe Varga', loginName: 'zoe@example.com', role: 'Rep', admin: false, state: 'invited' },
  ];
  await open(page, '/settings/team');
  await button(page, 'Turn On Team Mode').click();
  const window = dialog(page, 'Turn on team mode');
  const before = window.getByRole('group', { name: 'Who of your team before may sign in again?' });
  await expect(before.getByRole('checkbox')).toHaveCount(3);
  await expect(before.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await tick(before.getByRole('checkbox', { name: 'Ben Carver (ben@example.com), Manager' }));
  await shot(page, 'settings-turn-on-before');
  await window.getByRole('textbox', { name: 'Name of the team' }).fill('Harbor Supplies');
  await window.getByRole('textbox', { name: 'Your sign-in name' }).fill('ann@example.com');
  await secret(window, 'Password').fill(PASSWORD);
  await secret(window, 'The same password again').fill(PASSWORD);
  await tick(window.getByRole('checkbox', { name: /FRONT-DESK shall hold the data for the team/ }));
  await button(window, 'Go On').click();
  await expect(dialog(page, 'Set up your second step')).toBeVisible();
  expect(world.sent('POST', '/team/office/on')[0]!.body).toMatchObject({ again: [BEN] });
});

test('one person in the installed program joins the team of somebody else', async ({ page, world }) => {
  world.mode = 'solo';
  await open(page, '/settings/team');
  const join = card(page, "Join somebody else's team");
  await expect(join.getByText('choose File, "Join a team…", and press Join.', { exact: false })).toBeVisible();
  await expect(button(join, 'Join a Team')).toHaveCount(0);
  // The window of the program offers the question itself.
  await page.addInitScript(() => { const w = window as unknown as { asked: number; salesSuite: object }; w.asked = 0; w.salesSuite = { joinTeam: async () => { w.asked += 1; return true; } }; });
  await page.reload();
  await button(join, 'Join a Team').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
  await shot(page, 'settings-solo-join');
});

test('one person, not in the installed program: one sentence', async ({ page, world }) => {
  world.mode = 'solo';
  world.office = { ...world.office, canTurnOn: false };
  await open(page, '/settings/team');
  await expect(page.getByText("It can't be turned on here.", { exact: false })).toBeVisible();
  await expect(button(page, 'Turn On Team Mode')).toHaveCount(0);
  await expect(card(page, "Join somebody else's team")).toHaveCount(0);
  await shot(page, 'settings-solo-elsewhere');
});

test('the pages of the settings look the same with dark colors switched on', async ({ page, world }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const at of ['people', 'sharing', 'team']) {
    await open(page, `/settings/${at}`);
    // The browser draws the edge of the round picture a trace differently the first time.
    await page.screenshot({ animations: 'disabled' });
    for (const colorScheme of ['dark', 'light'] as const) await page.emulateMedia({ colorScheme });
    const light = await page.screenshot({ animations: 'disabled' });
    await page.emulateMedia({ colorScheme: 'dark' });
    const dark = await page.screenshot({ animations: 'disabled' });
    await shot(page, `settings-dark-${at}`);
    expect(light.equals(dark), at).toBe(true);
    await page.emulateMedia({ colorScheme: 'light' });
  }
  expect(world.mode).toBe('office');
  await settled(page);
});
