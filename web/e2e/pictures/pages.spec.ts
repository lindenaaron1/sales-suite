import path from 'node:path';
import { expect, settled, test, type Page } from '../support/test';

// Takes a picture of every page and window, of a new installation and of one with made-up records:
// PICTURES=<folder> npm run test:browser
const FOLDER = process.env.PICTURES!;

const shoot = (page: Page, name: string): Promise<Buffer> => page.screenshot({ path: path.join(FOLDER, `${name.replaceAll(/[^\w-]+/g, '-')}.png`) });
async function visit(page: Page, at: string): Promise<void> {
  await page.goto(at);
  await settled(page);
  await page.waitForTimeout(150);
}
async function show(page: Page, at: string, name: string): Promise<void> {
  await visit(page, at);
  await shoot(page, name);
}

const TABS = ['Home', 'Leads', 'Accounts', 'Contacts', 'Opportunities', 'Tasks', 'Calendar', 'Notes', 'Campaigns', 'Reports', 'Dashboards'];
const BUILDER = [
  '', '/pages', '/pages/new', '/pages/Lead_Record_Page', '/pages/Sales_Home', '/list-views', '/list-views/Lead/HotLeads', '/automations', '/automations/new', '/automations/Won_Opportunity_Follow_Up',
  '/automations/trigger-explorer/Lead', '/texts', '/reports', '/reports/dashboards', '/reports/new-report', '/apps', '/apps/Sales', '/data', '/data/import', '/data/export', '/history', '/bin', '/objects',
  ...['', '/fields', '/fields/new', '/fields/Status', '/field-dependencies', '/page-layouts', '/page-layouts/Lead%20Layout', '/record-pages', '/actions', '/compact-layouts', '/limits', '/search-layouts',
    '/list-view-buttons', '/validation-rules', '/validation-rules/new', '/path', '/flow-triggers', '/lead-conversion', '/duplicate-rules', '/list-settings'].map((at) => `/objects/Lead${at}`),
  '/reports/report/Open_Leads_by_Status', '/reports/dashboard/Sales_Overview',
];
const LISTS = [
  'o/Lead/list?filterName=AllLeads', 'o/Account/list?filterName=AllAccounts', 'o/Contact/list?filterName=AllContacts', 'o/Opportunity/list?filterName=AllOpportunities', 'o/Task/list?filterName=OpenTasks',
  'o/Event/list?filterName=AllEvents', 'o/Campaign/list?filterName=AllCampaigns', 'o/Lead/pipelineInspection', 'o/Event/home?view=month', 'o/Event/home?view=day', 'n/Feed',
  'r/Report/Open_Leads_by_Status/view', 'r/Report/Pipeline_by_Stage/view', 'r/Report/Tasks_Due/view', 'r/Report/Closed_Won_This_Quarter/view', 'r/Dashboard/Sales_Overview/view',
];
const RECORDS = ['Lead', 'Account', 'Contact', 'Opportunity', 'Task', 'Event', 'Campaign'];

/** Windows: where, what to press one after the other (a button, or an entry of a menu that opened), and the picture's name. */
const WINDOWS: readonly (readonly [at: string, press: readonly string[], name: string])[] = [
  ['/sales/o/Lead/list?filterName=AllLeads', ['New'], 'new-lead'],
  ['/sales/o/Lead/list?filterName=AllLeads', ['List View Controls', 'New'], 'new-list'],
  ['/sales/o/Lead/list?filterName=AllLeads', ['List View Controls', 'Select Fields to Display'], 'list-fields'],
  ['/sales/o/Lead/list?filterName=AllLeads', ['Show filters'], 'list-filters'],
  ['/sales/o/Lead/list?filterName=AllLeads', ['Show charts'], 'list-charts'],
  ['/sales/o/Event/home', ['New Event'], 'new-event'],
  ['/sales/o/Event/home', ['Global Actions', 'New Task'], 'new-task'],
  ['/sales/o/Opportunity/list?filterName=AllOpportunities', ['New'], 'new-opportunity'],
  ['/sales/o/Account/list?filterName=AllAccounts', ['New'], 'new-account'],
  ['LEAD', ['Edit'], 'lead-edit'],
  ['LEAD', ['Show more actions'], 'lead-menu'],
  ['LEAD', ['Show more actions', 'Convert'], 'lead-convert'],
  ['LEAD', ['Show more actions', 'Delete'], 'lead-delete'],
  ['LEAD', ['Show more actions', 'Clone'], 'lead-clone'],
  ['LEAD', ['Show more actions', 'Add to Campaign'], 'lead-campaign'],
  ['LEAD', ['Show more actions', 'Assign Label'], 'lead-label'],
  ['/builder/pages/Lead_Record_Page', ['Activation...'], 'page-activation'],
  ['/builder/objects', ['Create Custom Object'], 'object-create'],
  ['/builder/apps', ['New App'], 'app-new'],
  ['/builder/list-views/Lead/HotLeads', ['List View Controls', 'New'], 'builder-list-new'],
];

for (const start of ['empty', 'filled'] as const) {
  test.describe(start, () => {
    test.use({ start });
    test('the tabs of Sales', async ({ page }) => {
      test.setTimeout(300_000);
      await page.goto('/sales');
      for (const name of TABS) {
        await page.getByRole('navigation', { name: 'Global' }).getByRole('link', { name, exact: true }).click();
        await settled(page);
        await page.waitForTimeout(150);
        await shoot(page, `${start}-sales-${name}`);
      }
      await show(page, '/sales/page/recyclebin', `${start}-sales-recycle-bin`);
      await show(page, '/sales/search?q=field', `${start}-sales-search`);
      for (const at of LISTS) await show(page, `/sales/${at}`, `${start}-sales-${at.replace('filterName=', '')}`);
    });
    test('the App Builder', async ({ page }) => {
      test.setTimeout(300_000);
      for (const at of BUILDER) await show(page, `/builder${at}`, `${start}-builder${at}`);
    });
    test('the settings', async ({ page }) => {
      for (const at of ['', '/ai', '/not-sent']) await show(page, `/settings${at}`, `${start}-settings${at}`);
    });
    test('records', async ({ page, program }) => {
      test.setTimeout(180_000);
      for (const object of RECORDS) {
        const { records } = await program.call<{ records: { id: string }[] }>('POST', '/query', { object, fields: ['Id'], sort: [{ field: 'CreatedDate', direction: 'asc' }], limit: 1 });
        if (records[0]) await show(page, `/sales/r/${object}/${records[0].id}/view`, `${start}-record-${object}`);
      }
    });
  });
}

test.describe('windows', () => {
  test.use({ start: 'filled' });
  for (const [at, press, name] of WINDOWS) {
    test(name, async ({ page, program }) => {
      const { records } = await program.call<{ records: { id: string }[] }>('POST', '/query', { object: 'Lead', fields: ['Id'], sort: [{ field: 'CreatedDate', direction: 'asc' }], limit: 1 });
      await visit(page, at === 'LEAD' ? `/sales/r/Lead/${records[0]!.id}/view` : at);
      for (const label of press) {
        const entry = page.getByRole('menuitem', { name: label, exact: true });
        const target = (await entry.count()) > 0 ? entry : page.getByRole('button', { name: label, exact: true }).or(page.getByRole('link', { name: label, exact: true }));
        await expect(target.first()).toBeVisible();
        await target.first().click();
        await page.waitForTimeout(400);
      }
      await settled(page);
      await shoot(page, `window-${name}`);
    });
  }
});
