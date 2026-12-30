import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HistoryView } from '@sales-suite/platform/api';
import { serverWorld, type ServerWorld } from './world.js';

let world: ServerWorld;
beforeAll(async () => {
  world = await serverWorld();
  await good('POST', '/builder/objects', { name: 'Machine__c', label: 'Machine', pluralLabel: 'Machines', nameField: { type: 'Text', label: 'Machine Name' } });
}, 180_000);
afterAll(() => world.close());

type HistoryEntry = HistoryView['entries'][number];
const good = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
  const answer = await world.call(method, path, body);
  expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body).slice(0, 500)}`).toBe(200);
  return answer.body as T;
};

/** Changes a design as its editor would and gives what the history says about it. */
async function alter(kind: string, name: string, change: (body: any) => void): Promise<HistoryEntry> {
  const path = `/builder/designs/${kind}/${encodeURIComponent(name)}`;
  const design = await good('GET', path);
  const body = structuredClone(design.body);
  change(body);
  await good('PUT', path, { label: body.masterLabel ?? body.label ?? design.label, body, baseVersion: design.version });
  return (await good<{ entries: HistoryEntry[] }>('GET', '/builder/history')).entries[0]!;
}

/** Code, the program's own names, names of files and of fields: nothing of it is for a person. */
const INTERNAL = /[{}[\]]|__[cr]\b|\w_\w|flexi|componentI|Instance|\w:\w|#\d+\b(?!\w)|\b[a-z]+[A-Z]\w*|\btrue\b|\bfalse\b|<\w/;
const FORMULA = /Expression$/;

interface Setting { name: string; value: string; valueList: null }
interface Part { componentName: string; identifier: string; componentInstanceProperties: Setting[]; visibilityRule: object | null }
const regionsOf = (page: any): { itemInstances: { componentInstance?: Part | null }[] }[] => page.flexiPageRegions;
const partsOf = (page: any): Part[] => regionsOf(page).flatMap((r) => r.itemInstances.flatMap((i) => i.componentInstance ?? []));
const setting = (name: string, value: string): Setting => ({ name, value, valueList: null });

const CASES: readonly [kind: string, name: string, change: (body: any) => void][] = [
  ['page', 'Lead_Record_Page', (b) => {
    regionsOf(b).at(-1)!.itemInstances.unshift({ componentInstance: { componentName: 'flexipage:richText', identifier: 'flexipage_richText', componentInstanceProperties: [setting('richTextValue', '<p>Hello <b>you</b></p>'), setting('decorate', 'true')], visibilityRule: { booleanFilter: null, criteria: [{ leftValue: '{!Record.LeadSource}', operator: 'EQUAL', rightValue: 'Web' }] } } });
    const panel = partsOf(b).find((c) => c.componentName === 'force:highlightsPanel')!;
    panel.componentInstanceProperties = [...panel.componentInstanceProperties.filter((p) => p.name !== 'numVisibleActions'), setting('numVisibleActions', '5')];
  }],
  ['page', 'Lead_Record_Page', (b) => {
    regionsOf(b).find((r) => r.itemInstances.length > 2)?.itemInstances.reverse();
    const text = partsOf(b).find((c) => c.identifier === 'flexipage_richText')!;
    text.visibilityRule = null;
    text.componentInstanceProperties[0]!.value = '<p>Bye</p>';
  }],
  ['page', 'Sales_Home', (b) => {
    partsOf(b)[0]!.componentInstanceProperties.find((p) => p.name === 'reportName')!.value = 'Tasks_Due';
    regionsOf(b)[1]!.itemInstances.pop();
    b.masterLabel = 'My Home';
  }],
  ['app', 'Sales', (b) => { b.tabs.push('Machine__c'); b.tabs = b.tabs.filter((t: string) => t !== 'standard-report'); b.tabs.reverse(); b.color = '#aa0000'; b.icon = 'utility:package'; }],
  ['layout', 'Lead.Lead Layout', (b) => { b.layoutSections[0].layoutColumns[0].layoutItems.pop(); b.layoutSections[0].layoutColumns[1].layoutItems.push({ behavior: 'Readonly', field: 'AnnualRevenue' }); b.layoutSections[0].layoutColumns[0].layoutItems[3].behavior = 'Required'; b.layoutSections.push({ label: 'More', customLabel: true, detailHeading: true, editHeading: false, style: 'OneColumn', layoutColumns: [{ layoutItems: [{ behavior: 'Edit', field: 'NumberOfEmployees' }] }] }); b.relatedLists?.pop(); b.platformActionList?.platformActionListItems.pop(); }],
  ['compactLayout', 'Lead.Highlights', (b) => { b.fields.push('LeadSource'); b.fields.shift(); }],
  ['listView', 'Lead.HotLeads', (b) => { b.columns.push('NumberOfEmployees'); b.filters.push({ field: 'LeadSource', operation: 'notEqual', value: 'Web' }); b.sortOrder = 'Desc'; b.sortField = 'CreatedDate'; }],
  ['report', 'Pipeline_by_Stage', (b) => { b.columns.push({ field: 'Probability', aggregateTypes: ['Average'] }); b.filter ??= {}; b.filter.criteriaItems = [...(b.filter.criteriaItems ?? []), { column: 'LeadSource', operator: 'equals', value: 'Web' }]; b.timeFrameFilter = { dateColumn: 'CloseDate', interval: 'INTERVAL_THISMONTH' }; b.showDetails = !b.showDetails; if (b.chart) b.chart.chartType = 'Donut'; }],
  ['dashboard', 'Sales_Overview', (b) => { b.dashboardGridComponents[0].dashboardComponent.report = 'Tasks_Due'; b.dashboardGridComponents[0].colSpan = 3; b.dashboardGridComponents.push({ columnIndex: 0, rowIndex: 40, colSpan: 4, rowSpan: 4, dashboardComponent: { componentType: 'Metric', title: 'New widget', report: 'Open_Leads_by_Status', chartSummary: { aggregate: 'RowCount' }, displayUnits: 'Auto' } }); }],
  ['flow', 'Won_Opportunity_Follow_Up', (b) => { b.start.filters.push({ field: 'Amount', operator: 'GreaterThan', value: { numberValue: 1000 } }); b.recordCreates[0].inputAssignments[5].value = { stringValue: 'High' }; b.recordCreates[0].locationX = 300; b.formulas[0].expression = 'TODAY() + 14'; b.recordCreates.push({ name: 'Second', label: 'A second task', object: 'Task', locationX: 1, locationY: 2, inputAssignments: [{ field: 'Subject', value: { stringValue: 'Two' } }] }); b.recordCreates[0].connector = { targetReference: 'Second' }; }],
  ['field', 'Lead.LeadSource', (b) => { b.valueSet.valueSetDefinition.value.push({ valueName: 'Podcast', label: 'Podcast', default: false }); b.valueSet.valueSetDefinition.value[0].label = 'Web Page'; b.inlineHelpText = 'Where from?'; b.required = true; }],
  ['object', 'Lead', (b) => { b.icon = 'standard:account'; b.pluralLabel = 'All Leads'; b.enableFeeds = !b.enableFeeds; }],
  ['path', 'Lead.Lead_Path', (b) => { b.pathAssistantSteps[0].info = 'Be kind'; b.pathAssistantSteps[0].fieldNames = ['Phone', 'Email', 'LeadSource']; }],
  ['quickAction', 'Task.NewTask', (b) => { b.fieldOverrides = [{ field: 'Priority', literalValue: 'High' }]; }],
  ['searchLayout', 'Lead.Search', (b) => { b.searchResults.fields.push('Industry'); }],
  ['setting', 'Lead_Conversion', (b) => { b.mapping.push({ field: 'Description', mapsTo: 'Contact.Description' }); b.stage = 'Qualification'; b.closeInDays = 30; }],
  ['pageAssignment', 'Sales.Lead', (b) => { b.page = 'Account_Record_Page'; }],
  ['reportType', 'LeadList', (b) => { b.joins = [{ relationship: 'Tasks', object: 'Task', required: false }]; }],
];

describe('the history of a design', () => {
  it.each(CASES)('says a change of the %s "%s" in the words of the App Builder', async (kind, name, change) => {
    const { changes, summary } = await alter(kind, name, change);
    expect(changes.length).toBeGreaterThan(0);
    for (const c of changes) {
      expect(c.what).not.toMatch(INTERNAL);
      if (!FORMULA.test(c.what)) for (const side of [c.before, c.after]) expect(side ?? '', c.what).not.toMatch(INTERNAL);
    }
    expect(summary).not.toMatch(/[{}[\]]|__c|flexipage|\w_\w/);
  });

  it('gives a part by its label and its settings by theirs', async () => {
    const added = await alter('page', 'Contact_Record_Page', (b) => {
      b.flexiPageRegions[0].itemInstances.push({ componentInstance: { componentName: 'flexipage:richText', identifier: 'more_words', componentInstanceProperties: [{ name: 'richTextValue', value: '<p>Be <b>kind</b></p>', valueList: null }], visibilityRule: null }, fieldInstance: null });
    });
    expect(added.changes).toEqual([{ what: 'Header > Rich Text', before: null, after: 'Text: Be kind' }]);
  });

  it('gives an action by its name, and a checkbox as its page does', async () => {
    const layout = await alter('layout', 'Lead.Lead Layout', (b) => {
      const list = b.platformActionList.platformActionListItems;
      b.platformActionList.platformActionListItems = list.filter((i: { actionName: string }) => !i.actionName.endsWith('LogACall'));
    });
    expect(JSON.stringify(layout.changes)).toContain('Log a Call');
    expect(JSON.stringify(layout.changes)).not.toContain('aCall');
    const field = await alter('field', 'Lead.HasOptedOutOfEmail', (b) => { b.defaultValue = 'true'; });
    expect(field.changes).toEqual([{ what: 'Default value', before: 'Unchecked', after: 'Checked' }]);
  });

  it('gives a tab, a field, a report and a date range by their names', async () => {
    const app = await alter('app', 'Sales', (b) => { b.tabs = b.tabs.filter((t: string) => t !== 'Machine__c'); });
    expect(app.changes).toEqual([{ what: 'Tabs > Machines', before: 'Machines', after: null }]);
    const report = await alter('report', 'Pipeline_by_Stage', (b) => { b.timeFrameFilter.interval = 'INTERVAL_CURNEXTQ'; });
    expect(report.changes).toEqual([{ what: 'Time frame filter > Interval', before: 'This month', after: 'This and the next quarter' }]);
    const list = await alter('listView', 'Lead.HotLeads', (b) => { b.filters.pop(); });
    expect(list.changes).toEqual([{ what: 'Filters > Lead Source', before: 'Lead Source not equal Web', after: null }]);
  });
});
