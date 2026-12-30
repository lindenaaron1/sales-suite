import { expect, saveDesign, settled, test } from '../support/test';
import type { PageBody } from '../../src/app-builder/engine';
import { choose, LEAD_PAGE, onServer, openPage, palette, properties, toolbar } from '../app-builder/helpers';
import { tick } from './helpers';

// How the automation then runs on a lead: web/e2e/sales/embedded-flow.spec.ts.
test('a screen automation on the lead page gets the record\'s id', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'Hello_Lead', 'Hello Lead', {
    processType: 'Flow', start: { connector: { targetReference: 'Hello' } }, variables: [{ name: 'recordId', dataType: 'String', isInput: true }, { name: 'own', dataType: 'String' }],
    screens: [{ name: 'Hello', label: 'Hello', fields: [{ name: 'Words', fieldType: 'DisplayText', fieldText: '{!recordId}' }] }],
  });
  await openPage(page);
  await palette(page, 'Automation').focus();
  await page.keyboard.press('Enter');
  const settings = properties(page);
  await expect(settings.getByRole('heading', { name: 'Automation', exact: true })).toBeVisible();
  await choose(settings, 'Automation', 'Hello Lead');
  await expect(settings.getByRole('textbox', { name: 'recordId' })).toBeVisible();
  await expect(settings.getByRole('textbox', { name: 'own' })).toHaveCount(0);
  await tick(settings, 'Pass record ID into this variable');
  await expect(settings.getByRole('textbox', { name: 'recordId' })).toBeDisabled();
  await toolbar(page, 'Save').click();
  await expect(toolbar(page, 'Save')).toBeDisabled();
  await settled(page);
  const { body } = (await onServer(page, 'page', LEAD_PAGE))!;
  const placed = (body as unknown as PageBody).flexiPageRegions.flatMap((r) => r.itemInstances).find((i) => i.componentInstance?.componentName === 'flowruntime:interview')!.componentInstance!;
  const given = (name: string) => placed.componentInstanceProperties?.find((p) => p.name === name);
  expect(given('flowName')).toMatchObject({ value: 'Hello_Lead' });
  expect(given('flowArguments')).toMatchObject({ valueList: { valueListItems: [{ value: 'recordId={!Record.Id}' }] } });
});
