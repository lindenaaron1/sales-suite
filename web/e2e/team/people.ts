import type { Browser, BrowserContext } from '@playwright/test';
import { codeAt, STEP } from '../../../apps/sales/test/team/codes';
import { count, expect, settled, watch, tick, type Locator, type Page } from '../support/test';
import { ADDRESS } from './server';

export const button = (at: Page | Locator, name: string | RegExp): Locator => at.getByRole('button', { name, exact: true });
/** The whole name of a box, with or without the star of one that has to be filled in. */
export const box = (at: Page | Locator, name: string): Locator => at.getByLabel(new RegExp(`^(\\* )?${name}$`));
export const strip = (page: Page): Locator => page.getByRole('navigation', { name: 'Apps' });
export const title = (page: Page, name: string): Promise<void> => expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
export const said = (page: Page, text: string | RegExp): Promise<void> => expect(page.locator('.slds-notify_toast').filter({ hasText: text }).first()).toBeVisible();
export async function choose(page: Page, at: Locator, option: string | RegExp): Promise<void> {
  await at.click();
  await page.getByRole('option', { name: option }).first().click();
}
const CODE = 'The six figures that the app shows now';

export interface About { readonly first: string; readonly last: string; readonly role: string; readonly manager: string | null }

/** A person with a browser of their own, a password and an authenticator app. */
export class Person {
  page!: Page;
  password = '';
  /** Everything the program sent to this browser, as text. */
  readonly got: { readonly address: string; readonly text: string }[] = [];
  /** Errors of the page that no test asked for. */
  errors: string[] = [];
  private secret = '';
  private lastCode = 0;
  private context!: BrowserContext;

  constructor(readonly about: About) {}

  get name(): string { return `${this.about.first} ${this.about.last}`; }
  get loginName(): string { return `${this.about.first.toLowerCase()}@example.com`; }
  /** The word that stands in every record of this person and nowhere else. */
  get secretWord(): string { return `secret-of-${this.about.first.toLowerCase()}`; }

  async open(browser: Browser): Promise<void> {
    this.context = await browser.newContext({ baseURL: ADDRESS, viewport: { width: 1440, height: 900 } });
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(15_000);
    count(this.page);
    this.errors = watch(this.page);
    this.page.on('response', (answer) => {
      const address = new URL(answer.url());
      if (!address.pathname.startsWith('/api/')) return;
      answer.text().then((text) => { this.got.push({ address: `${answer.request().method()} ${address.pathname}`, text }); }, () => undefined);
    });
  }
  async close(): Promise<void> { await this.context?.close(); }

  /** Each code counts once, so a second one within the same half minute waits for the next. */
  private async code(): Promise<string> {
    while (Math.floor(Date.now() / STEP) <= this.lastCode) await this.page.waitForTimeout(500);
    this.lastCode = Math.floor(Date.now() / STEP);
    return codeAt(this.secret, Date.now());
  }
  /** The code that was typed last. */
  get usedCode(): string { return codeAt(this.secret, this.lastCode * STEP); }

  async typeCode(): Promise<void> {
    await box(this.page, CODE).fill(await this.code());
    await button(this.page, 'Go On').click();
  }
  async typePassword(password = this.password): Promise<void> {
    await box(this.page, 'Sign-in name').fill(this.loginName);
    await box(this.page, 'Password').fill(password);
    await button(this.page, 'Sign In').click();
  }
  async signIn(): Promise<void> {
    await this.typePassword();
    await title(this.page, 'Type the code from your phone');
    await this.typeCode();
    await expect(strip(this.page)).toBeVisible();
  }
  async newPassword(password: string, first = 'Password'): Promise<void> {
    await box(this.page, first).fill(password);
    await box(this.page, 'The same password again').fill(password);
    this.password = password;
  }

  /** Where the server wants to know first that it is this person, their password and code go into the window "Is it you?". `then`: what comes afterwards. */
  async itIsMe(then: Locator): Promise<void> {
    const question = this.page.getByRole('dialog', { name: 'Is it you?' });
    await expect(question.or(then).first()).toBeVisible();
    if (await question.isVisible()) {
      await box(question, 'Your password').fill(this.password);
      await button(question, 'Go On').click();
      // The code only where the last one was typed some time ago.
      const code = box(question, 'The code from your phone');
      await expect(code.or(then).first()).toBeVisible();
      if (await code.isVisible()) {
        await code.fill(await this.code());
        await button(question, 'Go On').click();
      }
      await expect(then).toBeVisible();
      this.provoked(400);
    }
  }

  /** The app on the phone, and the recovery codes, which have to be saved. `inside`: what the person sees then. */
  async setUpPhone(inside = strip(this.page)): Promise<void> {
    await title(this.page, 'Set up your second step');
    await this.page.getByText("The camera doesn't work: type a text instead").click();
    this.secret = (await this.page.getByLabel('Text to copy').textContent() ?? '').replace(/\s/g, '');
    this.lastCode = 0;
    await this.typeCode();
    await title(this.page, 'Your recovery codes');
    await tick(this.page.getByRole('checkbox', { name: 'I have saved them' }));
    await button(this.page, 'Open Sales Suite').click();
    await expect(inside).toBeVisible();
  }

  /** An invitation to a server is an address, which the person opens in their browser. */
  async openInvitation(text: string): Promise<void> {
    expect(text.trim()).toMatch(new RegExp(`^${ADDRESS}/invitation#\\S+$`));
    await this.page.goto('about:blank');
    await this.page.goto(text.trim());
    // Nobody finds the token in the address or in the history of the browser.
    await expect(this.page).toHaveURL(`${ADDRESS}/invitation`);
  }

  async go(address: string): Promise<void> {
    await this.page.goto(address);
    await expect(strip(this.page)).toBeVisible();
    await settled(this.page);
  }
  /** Asks the program from inside the page, with the cookies of this person. */
  ask(method: string, address: string, body?: unknown): Promise<{ readonly status: number; readonly data: any }> {
    return this.page.evaluate(async ([m, a, b]) => {
      const res = await fetch(`/api/crm${a}`, { method: m, ...(b !== null && { headers: { 'content-type': 'application/json' }, body: b }) });
      const text = await res.text();
      let data: unknown = text;
      try { data = JSON.parse(text); } catch { /* a file */ }
      return { status: res.status, data };
    }, [method, address, body === undefined ? null : JSON.stringify(body)] as const);
  }

  /** How the program answers this person. The page itself keeps a question of somebody who is signed out until they are back, so this one opens the address in another tab, with the same cookies. */
  async statusOf(address: string): Promise<number> {
    const tab = await this.context.newPage();
    try { return (await tab.goto(`/api/crm${address}`))!.status(); } finally { await tab.close(); }
  }

  /** Where the program told this person a word of these others. */
  heardOf(others: readonly Person[]): readonly string[] {
    return this.got.flatMap(({ address, text }) => others.filter((other) => text.includes(other.secretWord)).map((other) => `${address} told ${this.about.first} ${other.secretWord}`));
  }
  /** Takes the lines about answers that a test asked for out of the list, such as those to a wrong password. */
  provoked(...statuses: readonly number[]): void {
    this.errors.splice(0, this.errors.length, ...this.errors.filter((line) => !(/Failed to load resource/.test(line) && statuses.some((s) => line.includes(`status of ${s}`)))));
  }
}

export const line = (page: Page, text: string): Locator => page.getByRole('row').filter({ hasText: text });
/** The line of a person in Settings, People. The name of a manager stands in the lines of others too. */
export const personLine = (page: Page, name: string): Locator => page.getByRole('row').filter({ has: button(page, name) });
/** An entry of the menu at the end of somebody's line in Settings, People. */
export async function fromMenu(page: Page, name: string, entry: string): Promise<void> {
  await personLine(page, name).getByRole('button').last().click();
  await page.getByRole('menuitem', { name: entry, exact: true }).click();
}
