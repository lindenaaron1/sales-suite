import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LeaveProvider } from '../src/lib/unsaved';
import type { Crm } from '../src/sales/api/client';
import { CrmProvider } from '../src/sales/api/context';
import type { SessionView } from '../../packages/platform/src/api.js';
import { SfArea, ToastProvider } from '../src/ui';

// Parts of the pages drawn and used without a browser. The file that uses it begins with "// @vitest-environment jsdom".
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe(): void {} unobserve(): void {} disconnect(): void {} },
});
Element.prototype.scrollIntoView = () => undefined;
// The text editor asks these about the words at the cursor.
Object.assign(document, { queryCommandState: () => false, queryCommandValue: () => '' });
window.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;

export const SESSION = { user: { id: '005000000000001AAA', name: 'Sample Owner', email: 'owner@example.com', timeZone: 'UTC' }, objects: [], labels: {}, tabs: [], apps: [], app: { name: 'Sales', label: 'Sales', body: {} } } as unknown as SessionView;
/** A program behind the pages that answers only what a test needs. */
export function crmWith(calls: Readonly<Record<string, unknown>>): Crm {
  const crm: Record<string, unknown> = { ...calls };
  crm['forForm'] = () => crm;
  return crm as unknown as Crm;
}

let root: Root | null = null;
export async function draw(node: ReactNode, crm: Crm = crmWith({}), session: SessionView = SESSION): Promise<void> {
  if (root) await act(async () => root!.unmount());
  document.body.innerHTML = '<div id="page"></div>';
  root = createRoot(document.getElementById('page')!);
  await act(async () => root!.render(<MemoryRouter><SfArea><ToastProvider><LeaveProvider><CrmProvider crm={crm} session={session}>{node}</CrmProvider></LeaveProvider></ToastProvider></SfArea></MemoryRouter>));
  await wait();
}
export const wait = (ms = 30): Promise<void> => act(async () => { await new Promise((go) => { setTimeout(go, ms); }); });

export const buttons = (name: string): HTMLButtonElement[] => [...document.querySelectorAll('button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
export const dialogs = (): string[] => [...document.querySelectorAll('[role=dialog] h1')].map((h) => h.textContent ?? '');
/** The question before typed text is lost. */
export const QUESTION = 'Leave without saving?';
export async function press(target: Element | undefined): Promise<void> {
  if (!target) throw new Error('There is nothing to press.');
  await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await wait();
}
export async function key(target: Element, name: string, more: KeyboardEventInit = {}): Promise<void> {
  await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })); });
  await wait();
}
/** Types in a box; the cursor stays in it. */
export async function type(box: Element | null | undefined, text: string): Promise<void> {
  if (!(box instanceof HTMLElement)) throw new Error('There is no box to type in.');
  await act(async () => {
    box.focus();
    if (box.isContentEditable || box.getAttribute('contenteditable') === 'true') box.innerHTML = `<p>${text}</p>`;
    else Object.getOwnPropertyDescriptor(box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
/** The box with this label. */
export function box(label: string): HTMLInputElement {
  const found = [...document.querySelectorAll('label')].filter((l) => l.textContent?.replace(/^\*/, '').trim() === label).map((l) => document.getElementById(l.htmlFor)).find(Boolean) ?? document.querySelector(`[aria-label="${label}"]`);
  if (!found) throw new Error(`There is no box "${label}".`);
  return found as HTMLInputElement;
}
