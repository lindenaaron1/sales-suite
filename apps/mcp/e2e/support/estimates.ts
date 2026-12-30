// The app "Estimates", made through the tools only: one object, six fields of different kinds, a record page, a list, an automation, a report and a dashboard.
import type { Ai } from './ai.ts';

export const TASK = 'Call about the estimate';

export async function buildEstimates(ai: Ai) {
  const object = await ai.ok('create_object', { label: 'Estimate', plural_label: 'Estimates', icon: 'pencil', name_field_label: 'Estimate Name' });
  const name = object.data.name as string;
  const field = (input: Record<string, unknown>) => ai.ok('create_field', { object: name, ...input });
  await field({ label: 'Customer', type: 'Lookup', looks_up_to: 'Contact' });
  await field({ label: 'Status', type: 'Picklist', values: ['Draft', 'Sent', 'Won', 'Lost'], default_value: 'Draft' });
  await field({ label: 'Price', type: 'Currency' });
  await field({ label: 'Visit Date', type: 'Date' });
  await field({ label: 'Phone', type: 'Phone' });
  await field({ label: 'With Tax', type: 'Formula', formula: 'Price__c * 1.08', formula_result: 'Currency' });

  await ai.ok('save_design', { kind: 'compactLayout', name: `${name}.Highlights`, label: 'Highlights', body: { label: 'Highlights', fields: ['Name', 'Status__c', 'Price__c', 'Phone__c'] } });
  const design = (await ai.ok('get_design', { kind: 'object', name })).data;
  await ai.ok('save_design', { kind: 'object', name, version: design.version, body: { ...design.body, compactLayoutAssignment: 'Highlights' } });
  const page = {
    type: 'RecordPage', masterLabel: 'Estimate Page', sobjectType: name, template: { name: 'flexipage:recordHomeTemplateDesktop' },
    flexiPageRegions: [
      { name: 'header', type: 'Region', itemInstances: [{ componentInstance: { componentName: 'force:highlightsPanel', identifier: 'top', componentInstanceProperties: [] } }] },
      { name: 'main', type: 'Region', itemInstances: [{ componentInstance: { componentName: 'force:detailPanel', identifier: 'details', componentInstanceProperties: [] } }] },
      { name: 'sidebar', type: 'Region', itemInstances: [{ componentInstance: { componentName: 'runtime_sales_activities:activityPanel', identifier: 'todo', componentInstanceProperties: [] } }] },
    ],
  };
  await ai.ok('check_design', { kind: 'page', name: 'Estimate_Page', label: 'Estimate Page', body: page });
  await ai.ok('save_design', { kind: 'page', name: 'Estimate_Page', label: 'Estimate Page', body: page });

  const list = (await ai.ok('get_design', { kind: 'listView', name: `${name}.All` })).data;
  await ai.ok('save_design', { kind: 'listView', name: `${name}.All`, version: list.version, body: { ...list.body, columns: ['Name', 'Customer__r.Name', 'Status__c', 'Price__c'] } });
  await ai.ok('save_design', { kind: 'listView', name: `${name}.Open`, label: 'Open Estimates', body: { label: 'Open Estimates', columns: ['Name', 'Status__c', 'Price__c'], filterScope: 'Everything', filters: [{ field: 'Status__c', operation: 'equals', value: 'Draft,Sent' }], sortField: 'Name', sortOrder: 'Asc' } });

  const app = await ai.ok('create_app', { label: 'Estimates', icon: 'hammer', color: '#0B827C', tabs: [name, 'contacts', 'tasks', 'reports', 'dashboards'] });
  await ai.ok('activate_design', { kind: 'page', name: 'Estimate_Page', app: app.data.name });

  const flow = {
    label: 'Call after sending', description: 'When an estimate is sent, this makes a task to call three days later.', processType: 'AutoLaunchedFlow', status: 'Active',
    start: { object: name, triggerType: 'RecordAfterSave', recordTriggerType: 'CreateAndUpdate', doesRequireRecordChangedToMeetCriteria: true, filterLogic: 'and', filters: [{ field: 'Status__c', operator: 'EqualTo', value: { stringValue: 'Sent' } }], connector: { targetReference: 'Make_task' } },
    formulas: [{ name: 'InThreeDays', dataType: 'Date', expression: 'TODAY() + 3' }],
    recordCreates: [{
      name: 'Make_task', label: 'Make the task', object: 'Task',
      inputAssignments: [
        { field: 'Subject', value: { stringValue: TASK } }, { field: 'ActivityDate', value: { elementReference: 'InThreeDays' } }, { field: 'OwnerId', value: { elementReference: '$Record.OwnerId' } },
        { field: 'WhatId', value: { elementReference: '$Record.Id' } }, { field: 'Status', value: { stringValue: 'Not Started' } }, { field: 'Priority', value: { stringValue: 'Normal' } },
      ],
    }],
  };
  const saved = await ai.ok('save_design', { kind: 'flow', name: 'Call_After_Sending', label: 'Call after sending', body: flow });
  const tried = await ai.ok('test_automation', { name: 'Call_After_Sending', record: { Name: 'Made up', Status__c: 'Sent' } });
  const on = await ai.ok('activate_design', { kind: 'flow', name: 'Call_After_Sending' });

  await ai.ok('save_design', {
    kind: 'report', name: 'Estimates_by_Status', label: 'Estimates by status',
    body: { name: 'Estimates by status', format: 'Summary', reportType: name, scope: 'organization', columns: [{ field: 'Name' }, { field: 'Price__c', aggregateTypes: ['Sum'] }], groupingsDown: [{ field: 'Status__c', sortOrder: 'Asc' }], showDetails: true, showGrandTotal: true, showSubTotals: true },
  });
  await ai.ok('save_design', {
    kind: 'dashboard', name: 'Estimates_Overview', label: 'Estimates Overview',
    body: {
      title: 'Estimates Overview', dashboardType: 'LoggedInUser', gridColumns: 12,
      dashboardGridComponents: [
        { columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { title: 'Worth of all estimates', componentType: 'Metric', report: 'Estimates_by_Status', chartSummary: { aggregate: 'Sum', column: 'Price__c' }, displayUnits: 'Auto', showValues: true } },
        { columnIndex: 4, rowIndex: 0, colSpan: 8, rowSpan: 8, dashboardComponent: { title: 'Estimates by status', componentType: 'Donut', report: 'Estimates_by_Status', chartSummary: { aggregate: 'RowCount' }, groupingColumn: 'Status__c', displayUnits: 'Auto', showValues: true } },
      ],
    },
  });
  return { object: name, app: app.data.name as string, link: app.data.link as string, steps: { saved, tried, on } };
}
