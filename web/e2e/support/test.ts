import { expect, test as base, type Locator, type Page, type Request } from '@playwright/test';
import path from 'node:path';
import { INSTALLED, newInstallation, Program, removeInstallation, type Installation } from './server';

export type { Program } from './server';
export { expect, type Download, type Locator, type Page, type Request } from '@playwright/test';

export interface Options {
  /** What the program holds: only what every new installation holds, or made-up records too. */
  readonly start: 'empty' | 'filled';
  /** A program of its own for each test, instead of one for the whole file. */
  readonly own: boolean;
}

const templateOf = (start: Options['start']): Installation => {
  const found = process.env[`BROWSER_TEST_${start.toUpperCase()}`];
  if (!found) throw new Error('The browser tests run with "npm run test:browser".');
  return JSON.parse(found) as Installation;
};
const launch = async (start: Options['start']): Promise<Program> => Program.start(await newInstallation(templateOf(start)));
async function end(program: Program): Promise<void> {
  await program.stop();
  await removeInstallation(program.installation);
}

/** The program of the file that runs now, and one that starts meanwhile for the test that wants its own. The installed program is open only once at a time, so none starts meanwhile. */
let open: { readonly key: string; readonly program: Program } | null = null;
let spare: { readonly start: Options['start']; readonly program: Promise<Program> } | null = null;

const next = async (start: Options['start']): Promise<Program> => {
  if (spare && spare.start !== start) { const old = spare; spare = null; await end(await old.program); }
  const program = await (spare?.program ?? launch(start));
  spare = null;
  return program;
};

/** Ticks a box, or takes the tick away, where a person clicks: on the square that the page draws over the browser's own. */
export async function tick(box: Locator, on = true): Promise<void> {
  if (await box.isChecked() !== on) await box.locator('xpath=..').locator('.slds-checkbox_faux').click();
  await expect(box).toBeChecked({ checked: on });
}

/** Requests a page waits for. The one that waits for changes by others (/changes) is always open and does not count. */
const waiting = new WeakMap<Page, Set<Request>>();
export function count(page: Page): void {
  const open = new Set<Request>();
  waiting.set(page, open);
  page.on('request', (r) => { if (!new URL(r.url()).pathname.endsWith('/changes')) open.add(r); });
  page.on('requestfinished', (r) => { open.delete(r); });
  page.on('requestfailed', (r) => { open.delete(r); });
}
/** Waits until the page has everything it asked for and shows it. */
export async function settled(page: Page): Promise<void> {
  let quiet = 0;
  await expect.poll(async () => {
    quiet = (waiting.get(page)?.size ?? 0) === 0 && await page.locator('.slds-spinner:not(.st-waiting *)').count() === 0 ? quiet + 1 : 0;
    return quiet;
  }, { intervals: [60], message: 'The page is still loading' }).toBeGreaterThanOrEqual(4);
}

const programs = new WeakMap<Page, Program>();
/** The program a page belongs to. */
export const programOf = (page: Page): Program => programs.get(page)!;
export interface SavedDesign { readonly name: string; readonly label: string; readonly version: number; readonly activeVersion: number | null; readonly body: Readonly<Record<string, unknown>> }
/** A design as the program has it now, after what the page is still sending. */
export async function onServer(page: Page, kind: string, name: string): Promise<SavedDesign | null> {
  await settled(page);
  const { status, data } = await programOf(page).ask('GET', `/builder/designs/${kind}/${encodeURIComponent(name)}`);
  if (status === 404) return null;
  if (status >= 400) throw new Error(`${kind} ${name}: ${status} ${JSON.stringify(data)}`);
  return data as SavedDesign;
}
/** Saves a design as another window would, and makes it the one in use. */
export async function saveDesign(program: Program, kind: string, name: string, label: string, body: object, active = true): Promise<SavedDesign> {
  const before = await program.ask('GET', `/builder/designs/${kind}/${encodeURIComponent(name)}`);
  const { design } = before.status === 404
    ? await program.call<{ design: SavedDesign }>('POST', '/builder/designs', { kind, name, label, body, baseVersion: null })
    : await program.call<{ design: SavedDesign }>('PUT', `/builder/designs/${kind}/${encodeURIComponent(name)}`, { label, body, baseVersion: (before.data as SavedDesign).version });
  if (active) await program.call('POST', `/builder/designs/${kind}/${encodeURIComponent(name)}/activate`, { version: design.version });
  return design;
}
/** With SHOTS=<folder> a test keeps a picture of what it shows now, for a person to look at, and with SHOTS_SMALL one more as wide as a phone. */
export async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.SHOTS) return;
  await settled(page).catch(() => undefined);
  await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`), animations: 'disabled' });
  const before = page.viewportSize();
  if (!process.env.SHOTS_SMALL || !before) return;
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page).catch(() => undefined);
  await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-390.png`), animations: 'disabled' });
  await page.setViewportSize(before);
  await settled(page).catch(() => undefined);
}

/** What must not happen on a page. */
export function watch(page: Page): string[] {
  const wrong: string[] = [];
  page.on('pageerror', (e) => wrong.push(`${e.name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') wrong.push(`${m.text()} (${m.location().url})`); });
  return wrong;
}

export interface Fixtures {
  readonly program: Program;
  /** Errors a page wrote to the console. A test that provokes one takes it out of the list; whatever is left fails the test. */
  readonly errors: string[];
}
export const test = base.extend<Fixtures & Options, { readonly after: void }>({
  start: ['filled', { option: true }],
  own: [false, { option: true }],
  after: [async ({}, use) => {
    await use();
    const [last, waiting] = [open, spare];
    open = null;
    spare = null;
    if (last) await end(last.program);
    if (waiting) await end(await waiting.program);
  }, { scope: 'worker', auto: true, timeout: INSTALLED ? 400_000 : 120_000 }],
  program: [async ({ start, own }, use, info) => {
    if (own) {
      if (INSTALLED && open) { const last = open; open = null; await end(last.program); }
      const program = await next(start);
      if (!INSTALLED) {
        spare = { start, program: launch(start) };
        spare.program.catch(() => undefined);
      }
      await use(program);
      await end(program);
      return;
    }
    const key = `${info.file} ${start}`;
    if (open?.key !== key) {
      if (open) await end(open.program);
      open = null;
      open = { key, program: await next(start) };
    }
    await use(open.program);
  }, { timeout: INSTALLED ? 400_000 : 120_000 }],
  baseURL: async ({ program }, use) => { await use(program.url); },
  errors: [async ({ page, program }, use, info) => {
    programs.set(page, program);
    count(page);
    const errors = watch(page);
    await use(errors);
    if (errors.length > 0 && info.status === info.expectedStatus) throw new Error(`The page wrote errors to the console:\n${errors.join('\n')}`);
  }, { auto: true }],
});
