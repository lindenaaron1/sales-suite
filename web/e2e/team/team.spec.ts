import { test } from '@playwright/test';
import { INSTALLED } from '../support/server';
import { expect, settled, shot, tick, type Locator, type Page } from '../support/test';
import { box, button, choose, fromMenu, line, Person, personLine, said, strip, title } from './people';
import { TeamServer } from './server';

// A whole team on its own server: a browser for each person, the real program, and nothing made up in between.
// The tests build on each other, as the days of an office do.
test.describe.configure({ mode: 'serial', timeout: 240_000 });
test.skip(INSTALLED !== null, 'The installed program is no server for a team.');

const ann = new Person({ first: 'Ann', last: 'Lee', role: 'Admin', manager: null });
const mara = new Person({ first: 'Mara', last: 'Quist', role: 'Manager', manager: null });
const ben = new Person({ first: 'Ben', last: 'Carver', role: 'Rep', manager: 'Mara Quist' });
const cleo = new Person({ first: 'Cleo', last: 'Marsh', role: 'Rep', manager: null });
/** Joins later, and is switched off again. */
const dana = new Person({ first: 'Dana', last: 'Holt', role: 'Rep', manager: null });
const TEAM = [ann, mara, ben, cleo];
let server: TeamServer;
/** Ids of what was made on the way. */
const made: Record<string, string> = {};

const ALL_LEADS = '/sales/o/Lead/list?filterName=AllLeads';
const form = (page: Page): Locator => page.locator('.slds-modal').filter({ has: button(page, 'Save') }).first();
const valueOf = async (person: Person, id: string, field: string): Promise<unknown> =>
  (await person.ask('POST', '/query', { object: 'Lead', fields: [field], filters: [{ field: 'Id', operator: 'equals', value: id }] })).data.records[0]?.values[field];
const signInOver = async (page: Page): Promise<void> => { await expect(page.getByRole('heading', { level: 1, name: /^Sign in( again)?$/ })).toBeVisible(); };

/** Ann opens the window for a new person and fills it in. */
async function adding(person: Person): Promise<Locator> {
  const { page } = ann;
  await ann.go('/settings/people');
  await button(page, 'Add a Person').click();
  const add = page.getByRole('dialog', { name: 'Add a person' });
  await box(add, 'First name').fill(person.about.first);
  await box(add, 'Last name').fill(person.about.last);
  await box(add, 'E-mail').fill(person.loginName);
  await expect(box(add, 'Sign-in name')).toHaveValue(person.loginName);
  await choose(page, add.getByRole('combobox', { name: 'Role' }), new RegExp(`^${person.about.role}`));
  if (person.about.manager) await choose(page, add.getByRole('combobox', { name: 'Manager' }), person.about.manager);
  return add;
}
/** What stands in the window with the invitation, which is closed then. */
async function invitationFor(person: Person): Promise<string> {
  const invitation = ann.page.getByRole('dialog', { name: `An invitation for ${person.name}` });
  await ann.itIsMe(invitation);
  const text = await invitation.getByLabel('Text to copy').textContent() ?? '';
  await button(invitation, 'Done').click();
  return text;
}
/** By how many pixels the page, or the part of it that scrolls, is wider than its place. */
const sideways = (page: Page): Promise<number> => page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll('.lb-main')].map((e) => e.scrollWidth - e.clientWidth)));

test.beforeAll(async () => { server = await TeamServer.start(); });
test.afterEach(() => {
  for (const person of [...TEAM, dana]) expect(person.errors, `errors in the browser of ${person.name}`).toEqual([]);
});
test.afterAll(async () => {
  for (const person of [...TEAM, dana]) await person.close();
  await server?.stop();
});

test('whoever has the code of a new server becomes its first admin, and sets up the second step', async () => {
  await ann.open(server.browser);
  const { page } = ann;
  await page.goto('/');
  await title(page, 'Set up your team');
  ann.password = 'orange anchor quiet meadow 41';
  const claim = async (code: string): Promise<void> => {
    for (const [name, value] of [['Claim code', code], ['Name of the team', 'Harbor Supplies'], ['Your name', ann.name], ['Your sign-in name', ann.loginName], ['Password', ann.password], ['The same password again', ann.password]] as const) await box(page, name).fill(value);
    await button(page, 'Go On').click();
  };
  await claim('AAAA-AAAA-AAAA');
  await expect(page.getByText(/^This code isn't right/)).toBeVisible();
  ann.provoked(400);
  await claim(await server.program.command('claim-code'));
  await ann.setUpPhone();
  await expect(strip(page).getByRole('link', { name: ann.name })).toBeVisible();
});

test('nobody gets anything without signing in', async () => {
  const stranger = new Person({ first: 'Nobody', last: 'Known', role: '', manager: null });
  await stranger.open(server.browser);
  await stranger.page.goto('/sales/o/Lead/list');
  await title(stranger.page, 'Sign in');
  for (const address of ['/session', '/records/Lead/00Q000000000001AAA', '/team/people', '/ai/names']) expect(await stranger.statusOf(address), address).toBe(401);
  // The server's own port, without the web server in front of it, says only that it is there.
  expect((await server.program.ask('GET', '/session')).status).toBe(403);
  await stranger.close();
});

test('invited people choose a password, set up their phones and come in with their own rights', async () => {
  const passwords = new Map([[mara, 'lantern beside the quiet river 27'], [ben, 'seven maple boats in winter 58'], [cleo, 'tall window above green hills 93']]);
  for (const [person, password] of passwords) {
    const { page } = ann;
    await button(await adding(person), 'Save and Invite').click();
    const text = await invitationFor(person);
    await expect(personLine(page, person.name)).toContainText('Invited');

    await person.open(server.browser);
    await person.openInvitation(text);
    await title(person.page, 'Welcome to Sales Suite');
    await person.newPassword(password);
    await button(person.page, 'Go On').click();
    await person.setUpPhone();
    await expect(strip(person.page).getByRole('link', { name: person.name })).toBeVisible();

    // An invitation works once.
    const late = new Person(person.about);
    await late.open(server.browser);
    await late.openInvitation(text);
    await expect(late.page.getByText(/^This invitation can't be used any more\./)).toBeVisible();
    await late.close();
  }
  await ann.go('/settings/people');
  for (const person of TEAM) await expect(personLine(ann.page, person.name)).toContainText('Active');
  await shot(ann.page, 'team-people');
});

test('the password alone lets nobody in, and a code counts once', async () => {
  const { page } = ben;
  await ben.go('/sales/o/Lead/list');
  await button(strip(page), 'Sign out').click();
  await title(page, 'Sign in');
  await ben.typePassword('something else altogether');
  await expect(page.getByText("The name or the password isn't right.")).toBeVisible();
  await ben.typePassword();
  await title(page, 'Type the code from your phone');
  expect(await ben.statusOf('/session')).toBe(401);
  await box(page, 'The six figures that the app shows now').fill(ben.usedCode);
  await button(page, 'Go On').click();
  await expect(page.getByText(/^This code isn't right/)).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  await ben.typeCode();
  await expect(strip(page)).toBeVisible();
  ben.provoked(400, 401);
});

test('each sees their own records, a manager those of the team, and the admin all', async () => {
  for (const person of TEAM) {
    const { page } = person;
    await person.go(ALL_LEADS);
    await button(page, 'New').click();
    await form(page).getByRole('textbox', { name: 'Last Name' }).fill(`Lead ${person.secretWord}`);
    await box(form(page), 'Company').first().fill(`Harbor Works ${person.about.first}`);
    await button(form(page), 'Save').click();
    await expect(form(page)).toHaveCount(0);
    await settled(page);
    const { data } = await person.ask('POST', '/query', { object: 'Lead', fields: ['Id'], filters: [{ field: 'LastName', operator: 'equals', value: `Lead ${person.secretWord}` }] });
    made[person.about.first] = data.records[0].id;
  }
  const SEES = new Map([[ann, TEAM], [mara, [mara, ben]], [ben, [ben]], [cleo, [cleo]]]);
  for (const [person, seen] of SEES) {
    const { page } = person;
    await person.go(ALL_LEADS);
    for (const other of TEAM) await expect(page.getByRole('row').filter({ hasText: other.secretWord }), `${other.name}'s lead in the list of ${person.name}`).toHaveCount(seen.includes(other) ? 1 : 0);
    await shot(page, `team-list-${person.about.first}`);
    // The search finds no more than the list, and an address from somebody else's browser leads nowhere.
    await person.go('/sales/search?q=Harbor%20Works');
    for (const other of seen) await expect(page.getByText(other.secretWord).first()).toBeVisible();
    for (const other of TEAM.filter((o) => !seen.includes(o))) await expect(page.getByText(other.secretWord)).toHaveCount(0);
    for (const other of TEAM.filter((o) => !seen.includes(o))) {
      const id = made[other.about.first]!;
      await person.go(`/sales/r/Lead/${id}/view`);
      const closed = (await page.getByRole('main').innerText()).replaceAll(id, '');
      const never = `${id.slice(0, 6)}${'Z'.repeat(id.length - 6)}`;
      await person.go(`/sales/r/Lead/${never}/view`);
      expect((await page.getByRole('main').innerText()).replaceAll(never, ''), 'the same words as for a record that never was').toBe(closed);
      expect(closed.trim()).not.toBe('');
    }
    person.provoked(404);
  }
});

test('a rep finds no page and no button for what only others may do', async () => {
  const { page } = cleo;
  await cleo.go(ALL_LEADS);
  await expect(strip(page).getByRole('link', { name: 'App Builder' })).toHaveCount(0);
  await expect(button(page, 'Import')).toHaveCount(0);
  for (const address of ['/settings/people', '/settings/roles', '/settings/sharing', '/settings/log', '/settings/team']) {
    await cleo.go(address);
    await expect(page.getByText('There is nothing at this address.'), address).toBeVisible();
  }
  expect((await cleo.ask('GET', '/builder/designs')).status).toBeGreaterThanOrEqual(403);
  cleo.provoked(403, 404);
});

test('two people change the same record at once: other fields go together, and for the same field one chooses', async () => {
  const id = made['Ben']!;
  for (const person of [ben, mara]) await person.go(`/sales/r/Lead/${id}/view`);
  const edit = async ({ page }: Person, values: Readonly<Record<string, string>>): Promise<void> => {
    await page.locator('.dl-highlights').getByRole('button', { name: 'Edit', exact: true }).click();
    for (const [name, value] of Object.entries(values)) await form(page).getByRole('textbox', { name, exact: true }).fill(value);
  };
  const save = ({ page }: Person): Promise<void> => button(form(page), 'Save').click();

  await edit(ben, { Title: 'Head Buyer' });
  await edit(mara, { City: 'Toledo' });
  await save(mara);
  await expect(form(mara.page)).toHaveCount(0);
  await save(ben);
  await expect(form(ben.page)).toHaveCount(0);
  expect([await valueOf(ann, id, 'Title'), await valueOf(ann, id, 'City')]).toEqual(['Head Buyer', 'Toledo']);

  for (const person of [ben, mara]) await person.go(`/sales/r/Lead/${id}/view`);
  await edit(ben, { Title: "Ben's title" });
  await edit(mara, { Title: "Mara's title" });
  await save(mara);
  await expect(form(mara.page)).toHaveCount(0);
  await save(ben);
  const question = ben.page.getByRole('dialog', { name: 'Somebody else changed this record' });
  await expect(question.getByText(`${mara.name} saved it on`, { exact: false })).toBeVisible();
  // Nothing is lost and nothing is written over before one of them has chosen.
  expect(await valueOf(ann, id, 'Title')).toBe("Mara's title");
  await shot(ben.page, 'team-same-field');
  await question.locator('label').filter({ hasText: 'Yours' }).first().click();
  await button(question, 'Save').click();
  await expect(question).toHaveCount(0);
  await expect.poll(() => valueOf(ann, id, 'Title')).toBe("Ben's title");
  ben.provoked(409);
});

test('a record that is given to somebody else is theirs at once', async () => {
  const id = made['Ben']!;
  await ben.go(ALL_LEADS);
  await expect(line(ben.page, ben.secretWord)).toHaveCount(1);
  const { page } = ann;
  await ann.go(`/sales/r/Lead/${id}/view`);
  await page.getByRole('tab', { name: 'Details' }).first().click();
  await settled(page);
  await button(page, 'Change Owner').first().click();
  const change = page.getByRole('dialog', { name: 'Change Lead Owner' });
  await change.getByRole('combobox', { name: 'New Owner' }).fill('cleo');
  await page.getByRole('option', { name: /Cleo Marsh/ }).click();
  await button(change, 'Change Owner').click();
  await said(page, 'Cleo Marsh now owns the record.');

  await cleo.go(ALL_LEADS);
  await expect(line(cleo.page, ben.secretWord)).toHaveCount(1);
  await ben.go(ALL_LEADS);
  await expect(line(ben.page, ben.secretWord)).toHaveCount(0);
  await ben.go(`/sales/r/Lead/${id}/view`);
  await expect(ben.page.getByText(ben.secretWord)).toHaveCount(0);
  ben.provoked(404);
});

test('a new password from the admin ends every session, and the one before opens nothing', async () => {
  await ben.go(ALL_LEADS);
  const { page } = ann;
  await ann.go('/settings/people');
  await fromMenu(page, ben.name, 'Reset Password');
  await button(page.getByRole('dialog', { name: 'Reset the password' }), 'Reset').click();
  const text = await invitationFor(ben);

  await ben.page.goto(ALL_LEADS);
  await signInOver(ben.page);
  await ben.typePassword();
  await expect(ben.page.getByText("The name or the password isn't right.")).toBeVisible();

  await ben.openInvitation(text);
  await title(ben.page, 'Choose a new password');
  await ben.newPassword('copper kettle on a windy hill 63');
  await button(ben.page, 'Go On').click();
  // The phone stays as it is.
  await title(ben.page, 'Type the code from your phone');
  await ben.typeCode();
  await expect(strip(ben.page)).toBeVisible();
  ben.provoked(400, 401);
});

test('somebody who is switched off is out at once, and their records go to the one who was chosen', async () => {
  await ben.go(ALL_LEADS);
  await button(ben.page, 'New').click();
  await form(ben.page).getByRole('textbox', { name: 'Last Name' }).fill(`Last ${ben.secretWord}`);
  await box(form(ben.page), 'Company').first().fill('Harbor Works Ben');
  await button(form(ben.page), 'Save').click();
  await expect(form(ben.page)).toHaveCount(0);
  await ben.go(ALL_LEADS);
  const { page } = ann;
  await ann.go('/settings/people');
  await fromMenu(page, ben.name, 'Deactivate');
  const off = page.getByRole('dialog', { name: `Deactivate ${ben.name}` });
  await choose(page, off.getByRole('combobox', { name: 'Give their records to' }), mara.name);
  await button(off, 'Deactivate').click();
  await said(page, "Ben Carver can't sign in any more.");

  await button(ben.page, 'Refresh').click();
  await signInOver(ben.page);
  await ben.typePassword();
  await expect(ben.page.getByText("The name or the password isn't right.")).toBeVisible();
  // What the page of somebody who is out still waits for is refused too, whenever it ends.
  await ben.page.goto('about:blank');
  ben.provoked(400, 401);
  await mara.go(ALL_LEADS);
  await expect(line(mara.page, `Last ${ben.secretWord}`)).toHaveCount(1);
});

test('a wrong present password is said once, stays in its box, and is not sent again after a new sign-in', async () => {
  const { page } = cleo;
  let sent = 0;
  page.on('request', (asked) => { if (asked.method() === 'PUT' && new URL(asked.url()).pathname === '/api/team/password') sent += 1; });
  await cleo.go('/settings/sign-in');
  await box(page, 'Present password').fill('something else altogether');
  await box(page, 'New password').fill('silver lanterns over a quiet lake 85');
  await box(page, 'The same password again').fill('silver lanterns over a quiet lake 85');
  await button(page, 'Change Password').click();
  await expect(page.getByText("The password isn't right.")).toHaveCount(1);
  await expect(box(page, 'Present password')).toHaveValue('something else altogether');
  await expect(box(page, 'New password')).toHaveValue('silver lanterns over a quiet lake 85');
  await expect(strip(page)).toBeVisible();
  expect(sent).toBe(1);

  // The same while the person is not signed in any more.
  await page.context().clearCookies();
  await button(page, 'Change Password').click();
  const over = page.getByRole('dialog', { name: 'Sign in' });
  await expect(over).toBeVisible();
  await box(over, 'Password').fill(cleo.password);
  await box(over, 'Sign-in name').fill(cleo.loginName);
  await button(over, 'Sign In').click();
  await title(page, 'Type the code from your phone');
  await cleo.typeCode();
  await expect(over).toHaveCount(0);
  await expect(page.getByText('You were signed out, so nothing was changed.', { exact: false })).toBeVisible();
  await expect(box(page, 'Present password')).toHaveValue('something else altogether');
  await settled(page);
  expect(sent).toBe(2);
  await shot(page, 'team-password-once');
  // The page is left without the question about what was typed.
  for (const name of ['Present password', 'New password', 'The same password again']) await box(page, name).fill('');
  cleo.provoked(400, 401);
});

test('somebody without an app sees their name and the way out, and comes in once an admin has opened one', async () => {
  const { page } = ann;
  const add = await adding(dana);
  await add.getByText('Only these').click();
  const others = add.getByRole('group', { name: 'Apps' }).getByRole('checkbox', { name: /^(?!App Builder)/ });
  for (let i = 0; i < await others.count(); i += 1) await tick(others.nth(i), false);
  await expect(add.getByText("With these ticks this person can't open anything", { exact: false })).toBeVisible();
  await button(add, 'Save and Invite').click();
  const text = await invitationFor(dana);
  await dana.open(server.browser);
  await dana.openInvitation(text);
  await dana.newPassword('eleven copper bells at dawn 76');
  await button(dana.page, 'Go On').click();
  await dana.setUpPhone(dana.page.getByRole('heading', { level: 1, name: "You can't open any app yet" }));
  await expect(dana.page.getByText(`You are signed in as ${dana.name}, but no app is switched on for you.`, { exact: false })).toBeVisible();
  await shot(dana.page, 'team-no-app');
  await button(dana.page, 'Sign Out').click();
  await title(dana.page, 'Sign in');
  await dana.typePassword();
  await title(dana.page, 'Type the code from your phone');
  await dana.typeCode();
  await title(dana.page, "You can't open any app yet");

  await button(page, dana.name).click();
  const edit = page.getByRole('dialog', { name: `Edit ${dana.name}` });
  await edit.getByText('Every app, also those that are made later').click();
  await button(edit, 'Save').click();
  await said(page, `${dana.name} was saved.`);
  await button(dana.page, 'Look Again').click();
  await expect(strip(dana.page).getByRole('link', { name: dana.name })).toBeVisible();
  // 401: the page can be asking for a name in the very moment the person signs out.
  dana.provoked(403, 401);
});

test('on their own line an admin finds the way to their own sign-in, and nothing that locks them out', async () => {
  const { page } = ann;
  await ann.go('/settings/people');
  await personLine(page, ann.name).getByRole('button').last().click();
  await expect(page.getByRole('menuitem')).toHaveText(['Edit', 'Change My Password', 'Set Up a New Phone', 'Where I Am Signed In']);
  await page.getByRole('menuitem', { name: 'Change My Password' }).click();
  await expect(page).toHaveURL(/\/settings\/sign-in$/);
  await expect(box(page, 'Present password')).toBeVisible();
  await expect(button(page, 'Set Up a New Phone')).toBeVisible();
});

test('the records of somebody who is off already go to somebody else later', async () => {
  await dana.go(ALL_LEADS);
  await button(dana.page, 'New').click();
  await form(dana.page).getByRole('textbox', { name: 'Last Name' }).fill(`Left ${dana.secretWord}`);
  await box(form(dana.page), 'Company').first().fill('Harbor Works Dana');
  await button(form(dana.page), 'Save').click();
  await expect(form(dana.page)).toHaveCount(0);
  const { page } = ann;
  await ann.go('/settings/people');
  await fromMenu(page, dana.name, 'Deactivate');
  const off = page.getByRole('dialog', { name: `Deactivate ${dana.name}` });
  await off.getByText(`Leave them with ${dana.name}`).click();
  await button(off, 'Deactivate').click();
  await said(page, `${dana.name} can't sign in any more.`);
  // What the page of somebody who is out still asks for has no answer any more.
  await dana.page.goto('about:blank');
  dana.provoked(401);

  await choose(page, page.getByRole('combobox', { name: 'Show' }), 'Switched off');
  await fromMenu(page, dana.name, 'Give Their Records to…');
  const give = page.getByRole('dialog', { name: `Give away the records of ${dana.name}` });
  await choose(page, give.getByRole('combobox', { name: 'Give their records to' }), mara.name);
  await shot(page, 'team-give-records');
  await button(give, 'Give Them Away').click();
  await said(page, `${mara.name} has the records of ${dana.name} now.`);
  await expect(personLine(page, dana.name)).toContainText('Switched off');
  await mara.go(ALL_LEADS);
  await expect(line(mara.page, `Left ${dana.secretWord}`)).toHaveCount(1);
});

test('in a window as narrow as a phone no page has to be pushed sideways', async () => {
  const PAGES: readonly (readonly [Person, readonly string[]])[] = [
    [ann, ['/settings', '/settings/sign-in', '/settings/ai', '/settings/people', '/settings/roles', '/settings/sharing', '/settings/turns', '/settings/log', '/settings/team', ALL_LEADS]],
    [cleo, ['/settings', '/settings/sign-in', '/settings/ai', ALL_LEADS]],
  ];
  for (const [person, addresses] of PAGES) {
    const { page } = person;
    const before = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    for (const address of addresses) {
      await person.go(address);
      expect.soft(await sideways(page), `${address} of ${person.name}`).toBeLessThanOrEqual(0);
      await shot(page, `team-390-${person.about.first}${address.split('?')[0]!.replaceAll('/', '-')}`);
      if (address === '/settings/ai') { await page.getByText('Which AI do you use?').scrollIntoViewIfNeeded(); await shot(page, `team-390-${person.about.first}-programs`); }
    }
    await page.setViewportSize(before);
  }
  // The window of a person, with its buttons.
  const { page } = ann;
  await page.setViewportSize({ width: 390, height: 844 });
  await ann.go('/settings/people');
  await button(page, 'Add a Person').click();
  const add = page.getByRole('dialog', { name: 'Add a person' });
  await expect(button(add, 'Save and Invite')).toBeInViewport({ ratio: 1 });
  expect.soft(await sideways(page), 'the window of a person').toBeLessThanOrEqual(0);
  await button(add, 'Cancel').click();
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('after signing out nothing of a person stays in the browser', async () => {
  const { page } = cleo;
  await cleo.go(ALL_LEADS);
  await expect(line(page, cleo.secretWord)).toHaveCount(1);
  await button(strip(page), 'Sign out').click();
  await title(page, 'Sign in');
  await page.goBack();
  await signInOver(page);
  await expect(page.getByText(cleo.secretWord)).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain(cleo.secretWord);
  expect(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (name) => (await (await caches.open(name)).keys()).map((r) => r.url)))).flat().filter((url) => url.includes('/api/')))).toEqual([]);
  cleo.provoked(401);
});

test('in all of this no browser was told a word of somebody who is closed to its person', () => {
  expect(ann.got.length).toBeGreaterThan(50);
  expect(cleo.heardOf([ann, mara])).toEqual([]);
  expect(ben.heardOf([ann, mara, cleo])).toEqual([]);
  expect(mara.heardOf([ann, cleo])).toEqual([]);
});
