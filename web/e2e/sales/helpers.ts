import { programOf, settled, type Locator, type Page } from '../support/test';

export interface Row { readonly id: string; readonly values: Readonly<Record<string, unknown>> }

export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await settled(page);
}
export const query = async (page: Page, spec: object): Promise<readonly Row[]> => (await programOf(page).call<{ records: Row[] }>('POST', '/query', spec)).records;
/** One value of one record, as the program has it now. */
export const valueOf = async (page: Page, object: string, id: string, field: string): Promise<unknown> =>
  (await query(page, { object, fields: [field], filters: [{ field: 'Id', operator: 'equals', value: id }] }))[0]?.values[field];
export const make = async (page: Page, object: string, values: object): Promise<string> =>
  (await programOf(page).call<{ id: string }>('POST', `/records/${object}`, { values, allowDuplicate: true })).id;
export const change = (page: Page, object: string, id: string, values: object): Promise<unknown> => programOf(page).call('PATCH', `/records/${object}/${id}`, { values });
/** A lead of its own for a test. */
export const newLead = (page: Page, name: string, more: object = {}): Promise<string> =>
  make(page, 'Lead', { LastName: name, Company: `${name} Company`, Phone: '555-0150', Email: 'lead@example.com', ...more });
export const dialog = (page: Page, name: string | RegExp): Locator => page.getByRole('dialog', { name });
/** One of the ways a list can be shown. */
export async function showAs(page: Page, display: string): Promise<void> {
  await page.getByRole('button', { name: 'Select list display' }).click();
  await page.getByRole('menuitemcheckbox', { name: display }).click();
  await settled(page);
}
export const row = (page: Page, object: string, id: string): Promise<Row> => programOf(page).call('GET', `/records/${object}/${id}`);
/** Saves a list view of leads, and gives its address. */
export async function leadList(page: Page, name: string, columns: readonly string[]): Promise<string> {
  await programOf(page).call('POST', '/lists/Lead', { label: name, name: name.replaceAll(' ', '_'), body: { filterScope: 'Everything', columns, filters: [{ field: 'Company', operation: 'equals', value: name }], booleanFilter: null, sortField: 'Name', sortOrder: 'Asc' } });
  return `/sales/o/Lead/list?filterName=${name.replaceAll(' ', '_')}`;
}
