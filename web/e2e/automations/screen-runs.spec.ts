import { expect, saveDesign, settled, shot, test, type Program } from '../support/test';
import { left, openFlow, tick, tool } from './helpers';

// Debug and Run of an activated automation with screens: what stays in the database, and what the log says.
const screen = (name: string, text: string, next: string | null, more: readonly object[] = []) => ({
  name, label: name, allowBack: false, allowFinish: true, allowPause: false, showFooter: true, showHeader: false, ...(next && { connector: { targetReference: next } }),
  fields: [{ name: `${name}_Text`, fieldType: 'DisplayText', fieldText: `<p>${text}</p>` }, ...more],
});
const FLOW = {
  label: 'New Company', processType: 'Flow', status: 'Draft', start: { connector: { targetReference: 'Ask' } },
  screens: [
    screen('Ask', 'Which company?', 'Create_Account', [{ name: 'Company', fieldText: 'Company', fieldType: 'InputField', dataType: 'String', isRequired: true }]),
    screen('Done', 'It is made.', null),
  ],
  recordCreates: [{ name: 'Create_Account', label: 'Create Account', object: 'Account', storeOutputAutomatically: true, inputAssignments: [{ field: 'Name', value: { elementReference: 'Company' } }], connector: { targetReference: 'Done' } }],
};
const accounts = async (program: Program, name: string): Promise<number> =>
  (await program.call<{ records: unknown[] }>('POST', '/query', { object: 'Account', fields: ['Name'], filters: [{ field: 'Name', operator: 'equals', value: name }], limit: 5 })).records.length;
test.use({ own: true });

test('Debug in rollback mode leaves no record behind and shows its log; without it the record stays', async ({ page, program }) => {
  await saveDesign(program, 'flow', 'New_Company', 'New Company', FLOW);
  await openFlow(page, 'New_Company');
  await expect(tool(page, 'Deactivate')).toBeVisible();
  await tool(page, 'Debug').click();
  const debug = left(page);
  const run = page.getByRole('region', { name: 'The automation' });
  const log = debug.getByRole('list', { name: 'Debug details' });
  const runWith = async (company: string): Promise<void> => {
    await debug.getByRole('button', { name: /^Run( Again)?$/ }).click();
    await run.getByRole('textbox', { name: /Company/ }).fill(company);
    await run.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(run).toContainText('It is made.');
    await expect(log).toContainText('Create Account');
    await run.getByRole('button', { name: 'Finish', exact: true }).click();
  };

  await expect(debug.getByRole('checkbox', { name: /rollback mode/ })).toBeChecked();
  await runWith('Sample Rolled Back');
  await expect(debug).toContainText('The automation finished. Every change was rolled back.');
  await expect(log).toContainText('Create Account');
  await shot(page, 'debug-screens-rolled-back');
  await settled(page);
  expect(await accounts(program, 'Sample Rolled Back')).toBe(0);

  await tick(debug, 'rollback mode');
  await runWith('Sample Kept');
  await expect(debug).toContainText('The automation finished. The changes were kept.');
  await settled(page);
  expect(await accounts(program, 'Sample Kept')).toBe(1);
});
