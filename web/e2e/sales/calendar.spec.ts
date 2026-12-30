import { expect, programOf, settled, shot, test, type Locator, type Page } from '../support/test';
import { dialog, make, open, row } from './helpers';

// The Calendar tab.
/** A Wednesday far enough ahead that the made-up records leave it empty. */
const WEDNESDAY = new Date(Date.UTC(2031, 0, 8));
const day = (more = 0): string => new Date(WEDNESDAY.getTime() + more * 86_400_000).toISOString().slice(0, 10);
const words = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

const at = (view: string, date = day()): string => `/sales/o/Event/home?startDate=${date}&view=${view}`;
/** Hours of a day by the clock of the browser. */
const moment = (page: Page, iso: string, hour: number, minute = 0): Promise<string> => page.evaluate(([d, h, m]) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString(), [iso, hour, minute] as const);
const event = async (page: Page, subject: string, from: number, to: number, more: object = {}, iso = day()): Promise<string> =>
  make(page, 'Event', { Subject: subject, StartDateTime: await moment(page, iso, from), EndDateTime: await moment(page, iso, to), ...more });
const choose = async (page: Page, box: Locator, text: string): Promise<void> => {
  await box.click();
  await page.getByRole('option', { name: text, exact: true }).click();
};

test.beforeEach(async ({ program }) => {
  await program.call('PUT', '/calendars/settings', { hidden: [], people: [] });
  for (const { id } of (await program.call<{ own: { id: string }[] }>('GET', '/calendars')).own) await program.call('DELETE', `/calendars/${id}`);
});

test('the tab opens this week; the buttons, the view menu and the small month lead on', async ({ page }) => {
  await open(page, '/sales/page/home');
  await page.getByRole('link', { name: 'Calendar', exact: true }).first().click();
  await expect(page).toHaveURL(/\/sales\/o\/Event\/home$/);
  await settled(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^\w+ \d+, \d{4}–\w+ \d+, \d{4}$/);
  await expect(page.getByText('8am', { exact: true })).toBeInViewport();
  await expect(page.getByText('6am', { exact: true })).not.toBeInViewport();
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeDisabled();
  await shot(page, 'calendar-now');

  const title = await page.getByRole('heading', { level: 1 }).textContent();
  await page.getByRole('button', { name: 'Next Week' }).click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(title!);
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title!);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(title!);

  await page.getByRole('button', { name: 'Calendar View' }).click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Day', 'Week', 'Month', 'Table']);
  await expect(page.getByRole('menuitemcheckbox', { name: 'Week' })).toBeChecked();
  await page.getByRole('menuitemcheckbox', { name: 'Table' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('All Events');
  await expect(page.getByRole('button', { name: 'New Event' })).toBeVisible();
  await page.getByRole('button', { name: 'Select list display' }).click();
  await expect(page.getByRole('menuitemcheckbox')).toHaveText(['Table', 'Calendar']);
  await page.getByRole('menuitemcheckbox', { name: 'Calendar' }).click();
  await expect(page).toHaveURL(/\/o\/Event\/home$/);

  await open(page, at('day'));
  await page.getByRole('complementary', { name: 'Calendars' }).getByRole('button', { name: words(day(1)) }).click();
  await expect(page).toHaveURL(new RegExp(`startDate=${day(1)}&view=day`));
  await page.getByRole('button', { name: 'Hide Sidebar' }).click();
  await expect(page.getByRole('complementary', { name: 'Calendars' })).toHaveCount(0);
  await page.reload();
  await settled(page);
  await page.getByRole('button', { name: 'Show Sidebar' }).click();
  await expect(page.getByRole('complementary', { name: 'Calendars' })).toBeVisible();
});

test('a click on the grid makes an event; its card opens, changes and deletes it', async ({ page }) => {
  await open(page, at('week'));
  const slot = page.getByRole('button', { name: `New event, ${words(day())}, 9:00 AM` });
  await slot.click();
  const window = dialog(page, 'New Event');
  await expect(window.getByRole('combobox', { name: /Subject/ })).toBeVisible();
  await expect(window.getByRole('combobox', { name: 'Time' }).or(window.getByRole('textbox', { name: 'Time' })).first()).toHaveValue('9:00 AM');
  await window.getByRole('combobox', { name: /Subject/ }).fill('Plan review');
  await shot(page, 'calendar-event');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(window).toHaveCount(0);
  const block = page.getByRole('button', { name: `Plan review, ${words(day())}, 9:00 AM – 10:00 AM` });
  await expect(block).toBeVisible();

  await block.click();
  const card = dialog(page, 'Plan review');
  await expect(card.getByText(`${words(day())}, 9:00 AM – 10:00 AM`)).toBeVisible();
  await expect(card.getByRole('link', { name: 'Plan review' })).toHaveAttribute('href', /\/sales\/r\/Event\/00U/);
  await shot(page, 'calendar-card');
  await card.getByRole('link', { name: 'Plan review' }).click();
  await expect(page.locator('.dl-highlights').getByRole('button')).toHaveText(['Edit', 'Delete', 'Clone']);
  await page.goBack();
  await block.click();
  await card.getByRole('button', { name: 'Delete' }).click();
  await dialog(page, 'Delete Event').getByRole('button', { name: 'Delete' }).click();
  await expect(block).toHaveCount(0);

  await slot.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: `New event, ${words(day(1))}, 9:30 AM` })).toBeFocused();
});

test('dragging moves an event and stretches it', async ({ page }) => {
  await open(page, at('week'));
  let saves = 0;
  page.on('response', (r) => { if (r.request().method() === 'PATCH' && r.ok()) saves++; });
  const id = await event(page, 'Moving', 9, 10);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const item = page.getByRole('button', { name: /^Moving/ });
  await item.scrollIntoViewIfNeeded();
  const box = (await item.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 20 + box.width, box.y + 60, { steps: 5 });
  await page.mouse.move(box.x + 20 + box.width, box.y + 100, { steps: 5 });
  await page.mouse.up();
  await expect(item).toHaveAccessibleName(`Moving, ${words(day(1))}, 10:00 AM – 11:00 AM`);
  await expect(dialog(page, 'Moving')).toHaveCount(0);

  const moved = (await item.boundingBox())!;
  await page.mouse.move(moved.x + 20, moved.y + moved.height - 2);
  await page.mouse.down();
  await page.mouse.move(moved.x + 20, moved.y + moved.height + 38, { steps: 5 });
  await page.mouse.up();
  await expect(item).toHaveAccessibleName(`Moving, ${words(day(1))}, 10:00 AM – 11:30 AM`);
  await expect.poll(() => saves).toBe(2);
  const saved = await row(page, 'Event', id);
  expect([saved.values['StartDateTime'], saved.values['EndDateTime']].map((t) => Date.parse(String(t)))).toEqual([Date.parse(await moment(page, day(1), 10)), Date.parse(await moment(page, day(1), 11, 30))]);
});

test('a calendar of close dates, and all the views', async ({ page }) => {
  await open(page, at('week'));
  await make(page, 'Opportunity', { Name: 'Harbor Mills', StageName: 'Prospecting', CloseDate: day(1) });
  await event(page, 'Plan review', 9, 10);
  await event(page, 'Call with Quarry Tools', 9, 11);
  await event(page, 'Lunch', 12, 13);
  await event(page, 'Price talk', 14, 15);
  await event(page, 'Team', 10, 11, {}, day(-2));
  await event(page, 'Conference', 0, 0, { IsAllDayEvent: true, EndDateTime: await moment(page, day(1), 0) });

  await page.getByRole('button', { name: 'My Calendars actions' }).click();
  await page.getByRole('menuitem', { name: 'New Calendar' }).click();
  const window = dialog(page, 'Create Calendar');
  await expect(window.getByText('Step 1 of 2')).toBeVisible();
  await window.getByRole('button', { name: 'Next' }).click();
  await expect(window.getByText('Complete this field.')).toBeVisible();
  await choose(page, window.getByRole('combobox', { name: /Object/ }), 'Opportunity');
  await window.getByRole('button', { name: 'Next' }).click();
  await expect(window.getByText('Step 2 of 2')).toBeVisible();
  await expect(window.getByRole('combobox', { name: /Field for End/ })).toBeDisabled();
  await window.getByRole('textbox', { name: /Calendar Name/ }).fill('Closings');
  await choose(page, window.getByRole('combobox', { name: /Field for Start/ }), 'Close Date');
  await choose(page, window.getByRole('combobox', { name: /Field Name to Display/ }), 'Opportunity Name');
  await shot(page, 'calendar-new');
  await window.getByRole('button', { name: 'Save' }).click();
  await expect(window).toHaveCount(0);
  const closing = page.getByRole('button', { name: `Harbor Mills, ${words(day(1))}, All Day` });
  await expect(closing).toBeVisible();
  await settled(page);
  await shot(page, 'calendar-week');

  const square = page.getByRole('checkbox', { name: 'Closings' });
  await square.click();
  await expect(closing).toHaveCount(0);
  await square.click();
  await expect(closing).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Closings' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Show Only This Calendar', 'Edit', 'Delete']);
  await shot(page, 'calendar-menu');
  await page.getByRole('button', { name: 'Green' }).click();
  await expect(closing).toHaveCSS('background-color', 'rgb(46, 132, 74)');

  await open(page, at('day'));
  await expect(page.getByRole('button', { name: /^Lunch/ })).toBeVisible();
  await shot(page, 'calendar-day');
  await open(page, at('month'));
  await expect(page.getByRole('button', { name: `3 more on ${words(day())}` })).toBeVisible();
  await shot(page, 'calendar-month');
  await page.getByRole('button', { name: `New event, ${words(day(3))}`, exact: true }).click();
  await expect(dialog(page, 'New Event').getByRole('combobox', { name: /Subject/ })).toBeVisible();
  await expect(dialog(page, 'New Event').getByRole('textbox', { name: /Date/ }).or(dialog(page, 'New Event').getByRole('combobox', { name: /Date/ })).first()).toHaveValue(new RegExp(String(Number(day(3).slice(8)))));
});
