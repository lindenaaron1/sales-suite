import { expect, settled, shot, test } from '../support/test';
import { BUILDER } from './helpers';

const SCREENS = [
  ['builder-lists', BUILDER, 'Reports'], ['sales-reports', '/sales/o/Report/home', 'Reports'], ['sales-dashboards', '/sales/o/Dashboard/home', 'Dashboards'],
  ['run-leads', '/sales/r/Report/Open_Leads_by_Status/view', 'Open leads by status'], ['run-pipeline', '/sales/r/Report/Pipeline_by_Stage/view', 'Pipeline by stage'],
  ['run-won', '/sales/r/Report/Closed_Won_This_Quarter/view', 'Closed won'], ['run-tasks', '/sales/r/Report/Tasks_Due/view', 'Tasks due'],
  ['dashboard-view', '/sales/r/Dashboard/Sales_Overview/view', 'Overview'],
  ['report-builder', `${BUILDER}/report/Open_Leads_by_Status`, 'Open leads by status'], ['dashboard-builder', `${BUILDER}/dashboard/Sales_Overview`, 'Overview'],
] as const;

for (const start of ['filled', 'empty'] as const) {
  test.describe(start, () => {
    test.use({ start });
    for (const [name, path, title] of SCREENS) {
      test(`${name} opens`, async ({ page }) => {
        await page.goto(path);
        await expect(page.getByText(new RegExp(title, 'i')).first()).toBeVisible();
        await settled(page);
        await shot(page, `${start}-${name}`);
      });
    }
  });
}
