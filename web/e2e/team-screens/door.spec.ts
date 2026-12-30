import { newLead, open } from '../sales/helpers';
import { expect, settled, shot, tick, type Page } from '../support/test';
import { ANN, ASLEEP, BEN, CODE, CODE_NOT_RIGHT, CODES, labelled, NOT_RIGHT, PASSWORD, PASSWORD_NOT_RIGHT, provoked, SECRET, test, TOO_MANY, type World } from './world';

const box = (page: Page, name: string) => page.getByRole('textbox', { name: labelled(name) });
const press = (page: Page, name: string): Promise<void> => page.getByRole('button', { name, exact: true }).click();
const title = (page: Page, name: string): Promise<void> => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
/** Passwords have no role of their own. */
const secret = (page: Page, name: string) => page.getByLabel(labelled(name));
const inside = (page: Page) => page.getByRole('navigation', { name: 'Apps' });
async function signIn(page: Page, loginName = 'ann@example.com', password = PASSWORD): Promise<void> {
  await box(page, 'Sign-in name').fill(loginName);
  await secret(page, 'Password').fill(password);
  await press(page, 'Sign In');
}
const invite = (world: World, token: string, what: 'join' | 'password' | 'authenticator' = 'join'): void => {
  world.invitations.set(token, { team: 'Harbor Supplies', name: 'Zoe Varga', loginName: 'zoe@example.com', what, expiresAt: new Date(Date.now() + 3 * 24 * 3600_000).toISOString() });
};

test('somebody signs in with a password and the code from their phone, by keyboard alone', async ({ page, world }) => {
  world.signOut();
  await page.goto('/sales/o/Lead/list');
  await title(page, 'Sign in');
  await expect(page).toHaveTitle('Sign in | Sales Suite');
  await expect(page.getByText('Harbor Supplies')).toBeVisible();
  await expect(box(page, 'Sign-in name')).toBeFocused();
  await expect(inside(page)).toHaveCount(0);
  await shot(page, 'team-sign-in');
  await page.keyboard.type('ann@example.com');
  await page.keyboard.press('Tab');
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await title(page, 'Type the code from your phone');
  await expect(box(page, 'The six figures that the app shows now')).toBeFocused();
  await shot(page, 'team-second-step');
  await page.keyboard.type('123 456');
  await page.keyboard.press('Enter');
  // The address they came for is still there.
  await expect(page.getByRole('grid', { name: /Leads/ })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/sales/o/Lead/list');
  expect(world.sent('POST', '/second-step')[0]!.body).toEqual({ code: CODE });
  await expect(inside(page).getByRole('link', { name: ANN })).toBeVisible();
});

test('a wrong password says one sentence, and after too many the page counts down', async ({ page, world, errors }) => {
  world.signOut();
  world.waitSeconds = 3;
  await page.goto('/');
  await press(page, 'Sign In');
  await expect(page.getByText('Type your sign-in name and your password.')).toBeVisible();
  expect(world.sent('POST', '/sign-in')).toHaveLength(0);
  for (const [name, password] of [['nobody@example.com', PASSWORD], ['ann@example.com', 'something else']] as const) {
    await signIn(page, name, password);
    await expect(page.getByText(NOT_RIGHT)).toBeVisible();
    await expect(secret(page, 'Password')).toHaveValue('');
  }
  await signIn(page, 'ann@example.com', 'something else');
  await expect(page.getByText(TOO_MANY)).toBeVisible();
  await expect(page.locator('.tm-countdown')).toHaveText(/^\d seconds?$/);
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeDisabled();
  await shot(page, 'team-too-many');
  await expect(page.getByRole('button', { name: 'Sign In' })).toBeEnabled();
  await signIn(page);
  await title(page, 'Type the code from your phone');
  provoked(errors, 400, 429);
});

test('a recovery code takes the place of the phone, once', async ({ page, world, errors }) => {
  world.signOut();
  await page.goto('/');
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill('12');
  await press(page, 'Go On');
  await expect(page.getByText('Type the six figures that the app shows.')).toBeVisible();
  await box(page, 'The six figures that the app shows now').fill('999999');
  await press(page, 'Go On');
  await expect(page.getByText(CODE_NOT_RIGHT)).toBeVisible();
  await press(page, 'Use a recovery code');
  await title(page, 'Use a recovery code');
  await expect(box(page, 'Recovery code')).toBeFocused();
  await expect(page.getByText(CODE_NOT_RIGHT)).toHaveCount(0);
  await shot(page, 'team-recovery');
  await box(page, 'Recovery code').fill('aaaa-bbbb');
  await press(page, 'Go On');
  await expect(page.getByText(/That recovery code isn't right/)).toBeVisible();
  await box(page, 'Recovery code').fill(CODES[0]!);
  await press(page, 'Go On');
  await expect(inside(page)).toBeVisible();
  provoked(errors, 400);
});

test('"Start again" goes back to the name and the password', async ({ page, world }) => {
  world.signOut();
  await page.goto('/');
  await signIn(page);
  await press(page, 'Start again');
  await title(page, 'Sign in');
  expect(world.step).toBe('sign-in');
});

test('an invitation: a password with its meter, the app on the phone, and codes that have to be saved', async ({ page, world, errors, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  world.signOut();
  invite(world, 'tok-1');
  await page.goto('/invitation#tok-1');
  await title(page, 'Welcome to Sales Suite');
  await expect(page.getByText('Hello Zoe Varga. You were invited to work in "Harbor Supplies".', { exact: false })).toBeVisible();
  await expect(page.getByText('zoe@example.com')).toBeVisible();
  // Nobody finds it in the address any more.
  expect(new URL(page.url()).hash).toBe('');
  const meter = page.getByRole('meter', { name: 'How good the password is' });
  const first = secret(page, 'Password');
  const second = secret(page, 'The same password again');
  await expect(first).toBeFocused();
  await first.fill('short');
  await expect(meter).toHaveAttribute('aria-valuenow', '0');
  await second.fill('short');
  await press(page, 'Go On');
  await expect(page.getByText(/The password is too short/)).toBeVisible();
  await first.fill('password1234');
  await expect(meter).toHaveAttribute('aria-valuenow', '1');
  await shot(page, 'team-invitation-weak');
  await first.fill(PASSWORD);
  await expect(meter).toHaveAttribute('aria-valuenow', '3');
  await expect(page.getByText('The two passwords are not the same.')).toBeVisible();
  await second.fill(PASSWORD);
  await expect(page.getByText('The two passwords are not the same.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show: Password', exact: true }).click();
  await expect(first).toHaveAttribute('type', 'text');
  await shot(page, 'team-invitation');
  await press(page, 'Go On');

  await title(page, 'Set up your second step');
  await expect(page.getByRole('img', { name: /The picture for your authenticator app/ })).toBeVisible();
  await page.getByText("The camera doesn't work: type a text instead").click();
  await expect(page.getByLabel('Text to copy')).toHaveText(SECRET.replace(/(.{4})(?=.)/g, '$1 '));
  await shot(page, 'team-authenticator');
  await box(page, 'The six figures that the app shows now').fill('000000');
  await press(page, 'Go On');
  await expect(page.getByText(CODE_NOT_RIGHT)).toBeVisible();
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');

  await title(page, 'Your recovery codes');
  await expect(page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem')).toHaveText(CODES);
  await expect(page.getByRole('button', { name: 'Open Sales Suite' })).toBeDisabled();
  await press(page, 'Copy');
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/)).toEqual(CODES);
  await shot(page, 'team-codes');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.tm-print')).toBeVisible();
  await expect(page.locator('.tm-door')).toBeHidden();
  await shot(page, 'team-codes-print');
  await page.emulateMedia({ media: 'screen' });
  await tick(page.getByRole('checkbox', { name: 'I have saved them' }));
  await press(page, 'Open Sales Suite');
  await expect(inside(page)).toBeVisible();
  expect(new URL(page.url()).pathname).not.toBe('/invitation');
  expect(world.accepted).toBe('zoe@example.com');
  provoked(errors, 400);
});

test('an invitation that was used, is too old or was cut off says so', async ({ page, world, errors }) => {
  world.signOut();
  await page.goto('/invitation#used');
  await expect(page.getByText("This invitation can't be used any more. It was used already, is too old, or was taken back. Ask your admin for a new one.")).toBeVisible();
  await shot(page, 'team-invitation-used');
  await press(page, 'To the Sign-In');
  await title(page, 'Sign in');
  await page.goto('/invitation');
  await expect(page.getByText('Open the invitation again from the message your admin sent, with its whole address.', { exact: false })).toBeVisible();
  // Taken back while the person was choosing a password.
  invite(world, 'tok-2', 'password');
  await page.goto('/invitation#tok-2');
  await title(page, 'Choose a new password');
  world.invitations.clear();
  await secret(page, 'Password').fill(PASSWORD);
  await secret(page, 'The same password again').fill(PASSWORD);
  await press(page, 'Go On');
  await expect(page.getByText(/This invitation can't be used any more/)).toBeVisible();
  provoked(errors, 404);
});

test('a reset second step asks for the password that stays', async ({ page, world, errors }) => {
  world.signOut();
  invite(world, 'tok-3', 'authenticator');
  await page.goto('/invitation#tok-3');
  await title(page, 'Set up your second step again');
  await expect(page.getByRole('meter')).toHaveCount(0);
  await secret(page, 'Your password').fill('something else');
  await press(page, 'Go On');
  await expect(page.getByText(PASSWORD_NOT_RIGHT)).toBeVisible();
  await secret(page, 'Your password').fill(PASSWORD);
  await press(page, 'Go On');
  await title(page, 'Set up your second step');
  provoked(errors, 400);
});

test('a reset password goes on with the code from the phone, which stays', async ({ page, world }) => {
  world.signOut();
  invite(world, 'tok-4', 'password');
  await page.goto('/invitation#tok-4');
  await title(page, 'Choose a new password');
  await secret(page, 'Password').fill(PASSWORD);
  await secret(page, 'The same password again').fill(PASSWORD);
  await press(page, 'Go On');
  await title(page, 'Type the code from your phone');
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await expect(inside(page)).toBeVisible();
});

test('the first admin of a new server', async ({ page, world, errors }) => {
  world.mode = 'server';
  world.step = 'claim';
  await page.goto('/');
  await title(page, 'Set up your team');
  await press(page, 'Go On');
  await expect(page.getByText('Fill in every box.')).toBeVisible();
  await box(page, 'Claim code').fill('QUAY-0000');
  await box(page, 'Name of the team').fill('Harbor Supplies');
  await box(page, 'Your name').fill('Ann Lee');
  await box(page, 'Your sign-in name').fill('ann@example.com');
  await secret(page, 'Password').fill(PASSWORD);
  await secret(page, 'The same password again').fill(PASSWORD);
  await shot(page, 'team-claim');
  await press(page, 'Go On');
  await expect(page.getByText("This code isn't right, or a newer one was made since.", { exact: false })).toBeVisible();
  await box(page, 'Claim code').fill('QUAY-7731');
  await press(page, 'Go On');
  await title(page, 'Set up your second step');
  await expect(page.getByText('Harbor Supplies')).toBeVisible();
  provoked(errors, 400);
});

test('signed out in the middle of a form: the sign-in comes over it, and what was typed is still there and is saved', async ({ page, world, errors }) => {
  const id = await newLead(page, 'Interrupted');
  await open(page, `/sales/r/Lead/${id}/view`);
  await page.locator('.dl-highlights').getByRole('button', { name: 'Edit', exact: true }).click();
  const window = page.locator('.slds-modal').filter({ has: page.getByRole('button', { name: 'Save', exact: true }) });
  await window.getByRole('textbox', { name: 'Title', exact: true }).fill('Typed before the sign-in');
  world.signOutAt('PATCH');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  const over = page.getByRole('dialog', { name: 'Sign in' });
  await expect(over).toBeVisible();
  await title(page, 'Sign in again');
  await expect(over.getByText(`sign in as ${ANN} and go on`, { exact: false })).toBeVisible();
  await expect(window).toBeHidden();
  await shot(page, 'team-over');
  // Escape belongs to the sign-in page now, and the keyboard stays in it.
  await page.keyboard.press('Escape');
  await expect(over).toBeVisible();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('.tm-over') !== null)).toBe(true);
  }
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await expect(over).toHaveCount(0);
  // The same save went out once more by itself.
  await expect(window).toHaveCount(0);
  await expect(page.getByText('Typed before the sign-in').first()).toBeVisible();
  provoked(errors, 401);
});

test('text that is not sent yet stays behind the sign-in too, and comes back with the focus', async ({ page, world, errors }) => {
  await open(page, '/sales/o/Lead/list');
  await page.getByRole('button', { name: 'Global Actions' }).click();
  await page.getByRole('menuitem', { name: 'New Task' }).click();
  await settled(page);
  const subject = page.getByRole('combobox', { name: 'Subject' });
  await subject.fill('Look at the brakes');
  world.signOut();
  // A question the page asks by itself; its answer comes only after the sign-in.
  await page.evaluate(() => { void fetch('/api/crm/notices'); });
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(subject).toHaveValue('Look at the brakes');
  await expect(subject).toBeFocused();
  await expect(page).toHaveTitle(/Leads/);
  provoked(errors, 401);
});

test('somebody else signs in over a page: nothing of the person before stays', async ({ page, world, errors }) => {
  await open(page, '/sales/o/Lead/list');
  world.signOutAt('POST');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await signIn(page, 'ben@example.com');
  // From here on the program answers for Ben.
  await page.context().route('**/api/crm/session', async (route) => {
    const res = await route.fetch();
    const found = await res.json() as { user: { id: string; name: string } };
    await route.fulfill({ response: res, json: { ...found, user: { ...found.user, id: BEN, name: 'Ben Carver', firstName: 'Ben' } } });
  });
  await box(page, 'The six figures that the app shows now').fill(CODE);
  const loaded = page.waitForEvent('load');
  await press(page, 'Go On');
  await loaded;
  await expect(inside(page).getByRole('link', { name: 'Ben Carver' })).toBeVisible();
  provoked(errors, 401);
});

test('"Sign out" at the foot of the strip, and the other tab hears of it', async ({ page, world }) => {
  await open(page, '/sales/o/Lead/list');
  const other = await page.context().newPage();
  await other.goto('/sales/o/Account/list');
  await expect(inside(other)).toBeVisible();
  await inside(page).getByRole('link', { name: ANN }).focus();
  await page.keyboard.press('Tab');
  await expect(inside(page).getByRole('button', { name: 'Sign out' })).toBeFocused();
  await page.keyboard.press('Enter');
  await title(page, 'Sign in');
  expect(world.sent('POST', '/sign-out')).toHaveLength(1);
  // It is loaded anew, so that nothing of the person stays in it.
  await title(other, 'Sign in');
  await expect(inside(other)).toHaveCount(0);
  await shot(other, 'team-other-tab');
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await expect(inside(page)).toBeVisible();
  await expect(inside(other)).toBeVisible();
  await other.close();
});

test('somebody without an app sees who they are and what to do, and comes in as soon as one is open', async ({ page, world, errors }) => {
  world.as([], []);
  await page.goto('/');
  await title(page, "You can't open any app yet");
  await expect(page.getByText(`You are signed in as ${ANN}, but no app is switched on for you. Ask an admin of your team.`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign Out' })).toBeVisible();
  await shot(page, 'team-no-app');
  // Their password and their phone are theirs without an app too.
  await press(page, 'My Sign-In');
  await title(page, 'My sign-in');
  await expect(page.getByRole('button', { name: 'Set Up a New Phone' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Chrome on Windows/ }).or(page.getByRole('rowheader', { name: /Chrome on Windows/ }))).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, 'team-no-app-sign-in');
  await press(page, 'Back');
  await title(page, "You can't open any app yet");
  world.as(['Lead.see'], ['Sales']);
  await press(page, 'Look Again');
  await expect(inside(page)).toBeVisible();
  provoked(errors, 403);
});

test('after a restore an admin sees the people before anything else, and switches off who must not come back', async ({ page, world }) => {
  world.restored = true;
  world.signOut();
  await page.goto('/sales/o/Lead/list');
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await title(page, 'A backup was restored');
  await expect(inside(page)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: new RegExp(ANN) })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Let Everybody In' })).toBeVisible();
  await tick(page.getByRole('checkbox', { name: /^Switch off Ben Carver / }));
  await shot(page, 'team-after-restore');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, 'team-after-restore-narrow');
  await press(page, 'Switch Off 1 and Let the Others In');
  await expect(page.getByRole('grid', { name: /Leads/ })).toBeVisible();
  expect(world.sent('POST', '/team/after-restore/seen')[0]!.body).toEqual({ off: [BEN] });
  expect(world.people.find((p) => p.id === BEN)!.state).toBe('off');
});

test('a password that was typed over a session that is over is not sent again', async ({ page, world, errors }) => {
  await open(page, '/settings/sign-in');
  await secret(page, 'Present password').fill('something else');
  await secret(page, 'New password').fill('orange anchor quiet meadow');
  await secret(page, 'The same password again').fill('orange anchor quiet meadow');
  // The server ends the session after too many wrong ones.
  let asked = 0;
  await page.context().route('**/api/team/password', (route) => { asked += 1; world.signOut(); return route.fulfill({ status: 401, json: { message: 'Sign in first.' } }); });
  await press(page, 'Change Password');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible();
  await signIn(page);
  await box(page, 'The six figures that the app shows now').fill(CODE);
  await press(page, 'Go On');
  await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
  await expect(page.getByText('You were signed out, so nothing was changed.', { exact: false })).toBeVisible();
  await expect(secret(page, 'Present password')).toHaveValue('something else');
  expect(asked).toBe(1);
  provoked(errors, 401);
});

test('the main computer is off: a page of its own at the start, a line over an open page, and both go away by themselves', async ({ page, world, errors }) => {
  await open(page, '/sales/o/Lead/list');
  world.main = 'off';
  await page.getByRole('button', { name: 'Refresh' }).click();
  const line = page.getByText("The main computer doesn't answer. It may be switched off or asleep.", { exact: false });
  await expect(line.first()).toBeVisible();
  await shot(page, 'team-away-line');
  world.main = 'on';
  await expect(page.locator('.tm-away')).toHaveCount(0, { timeout: 20_000 });
  world.main = 'asleep';
  await page.goto('/sales/o/Lead/list');
  await title(page, "Waiting for your team's computer");
  await expect(page.getByText(ASLEEP)).toBeVisible();
  await shot(page, 'team-away');
  world.main = 'on';
  await press(page, 'Look Now');
  await expect(page.getByRole('grid', { name: /Leads/ })).toBeVisible();
  provoked(errors);
  provoked(errors, 503);
});

test('the pages before the sign-in look the same with dark colors switched on, and fit a small window', async ({ page, world }) => {
  world.signOut();
  await page.goto('/');
  await title(page, 'Sign in');
  await settled(page);
  const light = await page.screenshot();
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(light.equals(await page.screenshot())).toBe(true);
  invite(world, 'tok-4');
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/invitation#tok-4');
  await title(page, 'Welcome to Sales Suite');
  await shot(page, 'team-invitation-small');
  await page.getByRole('button', { name: 'Go On' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: 'Go On' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
