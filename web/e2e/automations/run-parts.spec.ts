import { expect, programOf, saveDesign, test, type Page, type Request } from '../support/test';
import type { JsonObject } from '../../src/app-builder/engine';
import { left, openFlow, tool } from './helpers';

const input = (name: string, value: object) => ({ name, value });
const part = (name: string, extensionName: string, ...inputParameters: object[]) => ({ name, fieldType: 'ComponentInstance', extensionName, inputParameters });
const screen = (name: string, fields: object[], next?: string) => ({ name, label: name, allowBack: true, allowFinish: true, showFooter: true, showHeader: false, fields, ...(next && { connector: { targetReference: next } }) });
const FIELDS = [
  part('Files', 'forceContent:fileUpload', input('label', { stringValue: 'Plans' }), input('accept', { stringValue: '.pdf' }), input('multiple', { booleanValue: true })),
  part('Tel', 'flowruntime:phone', input('label', { stringValue: 'Direct line' }), input('pattern', { stringValue: '\\d{10}' })), part('Plain', 'flowruntime:phone', input('label', { stringValue: 'Main line' })),
  part('Rows', 'flowruntime:datatable', input('label', { stringValue: 'Leads' }), input('tableData', { elementReference: 'Get_Leads' }), input('selectionMode', { stringValue: 'MULTI_SELECT' }), input('columns', { stringValue: JSON.stringify([{ apiName: 'Company' }]) })),
];
const BODY = {
  processType: 'Flow', start: { connector: { targetReference: 'Get_Leads' } }, recordLookups: [{ name: 'Get_Leads', label: 'Get Leads', object: 'Lead', getFirstRecordOnly: false, storeOutputAutomatically: true, connector: { targetReference: 'First' } }],
  screens: [screen('First', [{ name: 'Hello', fieldType: 'DisplayText', fieldText: 'Hello' }], 'Ask'), screen('Ask', FIELDS, 'Last'), screen('Last', [{ name: 'Bye', fieldType: 'DisplayText', fieldText: 'Goodbye' }])],
};

/** Opens the run at its second screen, and keeps what the page then sends. */
async function start(page: Page) {
  const sent: Request[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') sent.push(r); });
  await saveDesign(programOf(page), 'flow', 'Ask_More', 'Ask More', BODY);
  await openFlow(page, 'Ask_More');
  await tool(page, 'Run').click();
  await left(page).getByRole('button', { name: 'Run', exact: true }).click();
  const run = page.getByRole('region', { name: 'The automation' });
  await run.getByRole('button', { name: 'Next' }).click();
  await expect(run.getByRole('group', { name: 'Plans' })).toBeVisible();
  const to = (end: string): Request[] => sent.filter((r) => new URL(r.url()).pathname.endsWith(end));
  return { run, files: run.getByRole('group', { name: 'Plans' }), to };
}
const file = (name: string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from('made up') });

test('File Upload: a wrong type and a 26th file are not uploaded, a failed one says so, and a file can be taken off', async ({ page, errors }) => {
  const { run, files, to } = await start(page);
  await files.locator('.sf-file-drop').evaluate((el) => {
    const dataTransfer = new DataTransfer();
    for (const name of ['photo.png', 'plan.pdf']) dataTransfer.items.add(new File(['made up'], name));
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect(files.getByRole('alert')).toHaveText("photo.png can't be used here. Accepted formats: .pdf.");
  await expect(files.getByText('plan.pdf', { exact: true })).toBeVisible();
  expect(to('/files')).toHaveLength(1);

  await files.locator('input[type=file]').setInputFiles(Array.from({ length: 25 }, (_, i) => file(`more ${i}.pdf`)));
  await expect(files.getByRole('alert')).toHaveText('Upload no more than 25 files.');
  expect(to('/files')).toHaveLength(1);

  await files.locator('input[type=file]').setInputFiles([{ ...file('empty.pdf'), buffer: Buffer.alloc(0) }]);
  await expect(files.getByRole('alert')).toHaveText('This file is empty.');
  // The program refused it, and the browser writes that down.
  expect(errors.splice(0)).toEqual([expect.stringContaining('400')]);
  await expect(files.getByText('empty.pdf', { exact: true })).toHaveCount(0);

  await files.locator('input[type=file]').setInputFiles([file('second.pdf')]);
  await files.getByRole('button', { name: 'Remove plan.pdf' }).click();
  await expect(files.locator('.sf-file')).toHaveCount(1);
  await expect(files.getByRole('alert')).toHaveCount(0);
  await run.getByRole('button', { name: 'Next' }).click();
  await expect(run.getByText('Goodbye')).toBeVisible();
  const sent = to('/next').at(-1)!.postDataJSON() as JsonObject;
  expect((sent['values'] as JsonObject)['Files']).toMatchObject({ uploadedFileNames: ['second.pdf'], contentDocIds: [expect.any(String)] });
});

test('nobody leaves the screen while a file is on its way', async ({ page }) => {
  const { run, files } = await start(page);
  let release = (): void => undefined;
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/files', async (route) => { await held; await route.continue(); });
  await files.locator('input[type=file]').setInputFiles([file('slow.pdf')]);
  await expect(files.getByRole('status')).toHaveText('Uploading...');
  for (const name of ['Next', 'Previous']) await expect(run.getByRole('button', { name })).toBeDisabled();
  release();
  await expect(files.getByText('slow.pdf', { exact: true })).toBeVisible();
  await run.getByRole('button', { name: 'Previous' }).click();
  await expect(run.getByText('Hello')).toBeVisible();
});

test('a phone number with a pattern stays as it is typed, and ticks in a table ask the server once', async ({ page }) => {
  const { run, to } = await start(page);
  const [direct, plain] = [run.getByRole('textbox', { name: 'Direct line' }), run.getByRole('textbox', { name: 'Main line' })];
  for (const box of [direct, plain]) { await box.fill('2025550102'); await box.press('Tab'); }
  await expect(plain).toHaveValue('(202) 555-0102');
  await expect(direct).toHaveValue('2025550102');
  await expect(direct).toHaveAttribute('inputmode', 'tel');

  const refreshes = () => to('/refresh').map((r) => ((r.postDataJSON() as JsonObject)['values'] as JsonObject)['Rows'] as JsonObject);
  // The first box is that of the whole table. Both ticks from inside the page: the test itself may be slower than the wait.
  const boxes = run.getByRole('grid', { name: 'Leads' }).getByRole('checkbox');
  expect(await boxes.count()).toBeGreaterThan(2);
  await boxes.evaluateAll(async (all) => {
    for (const box of all.slice(1, 3) as HTMLInputElement[]) { box.click(); await new Promise((next) => { setTimeout(next, 0); }); }
  });
  await expect.poll(refreshes).toHaveLength(1);
  expect(Object.keys(refreshes()[0]!)).toEqual(['selectedRows']);
  expect(refreshes()[0]!['selectedRows']).toHaveLength(2);
});
