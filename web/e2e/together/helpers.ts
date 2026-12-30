import { expect, onServer, programOf, saveDesign, settled, type Page } from '../support/test';

export interface PlacedComponent { readonly componentName: string; readonly identifier: string; componentInstanceProperties: unknown[] }
export interface PageBody { readonly flexiPageRegions: { readonly name: string; itemInstances: { readonly componentInstance?: PlacedComponent }[] }[] }

export const text = (name: string, value: string) => ({ name, value, valueList: null });
export const values = (name: string, all: readonly string[]) => ({ name, value: null, valueList: { valueListItems: all.map((value) => ({ value, visibilityRule: null })) } });

export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settled(page);
}
/** Presses the Save at the top, and waits until the page shows what was saved. */
export async function save(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Save', exact: true }).first();
  await button.click();
  await expect(button).toBeDisabled();
  await settled(page);
}
/** Saves a design as `change` leaves it. */
export async function changed<B extends object>(page: Page, kind: string, name: string, change: (body: B) => void): Promise<void> {
  const { label, body } = (await onServer(page, kind, name))!;
  const next = structuredClone(body) as unknown as B;
  change(next);
  await saveDesign(programOf(page), kind, name, label, next);
}
export const componentOf = (body: PageBody, name: string): PlacedComponent =>
  body.flexiPageRegions.flatMap((r) => r.itemInstances).find((i) => i.componentInstance?.componentName === name)!.componentInstance!;
/** Gives a component of the page these settings. */
export function set(body: PageBody, component: string, ...properties: readonly { readonly name: string }[]): void {
  const found = componentOf(body, component);
  const names = new Set(properties.map((p) => p.name));
  found.componentInstanceProperties = [...(found.componentInstanceProperties as { readonly name: string }[]).filter((p) => !names.has(p.name)), ...properties];
}
export const make = async (page: Page, object: string, given: object): Promise<string> =>
  (await programOf(page).call<{ id: string }>('POST', `/records/${object}`, { values: given, allowDuplicate: true })).id;
/** The first record of an object with this name. */
export async function find(page: Page, object: string, name: string): Promise<string> {
  const { records } = await programOf(page).call<{ records: { id: string }[] }>('POST', '/query', { object, fields: ['Id'], filters: [{ field: object === 'Task' || object === 'Event' ? 'Subject' : 'Name', operator: 'equals', value: name }], limit: 1 });
  return records[0]!.id;
}
