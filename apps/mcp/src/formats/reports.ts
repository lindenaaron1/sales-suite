import dashboardFolder from '../../../sales/seed/dashboardFolder/Sales_Dashboards.json' with { type: 'json' };
import salesOverview from '../../../sales/seed/dashboard/Sales_Overview.json' with { type: 'json' };
import openLeads from '../../../sales/seed/report/Open_Leads_by_Status.json' with { type: 'json' };
import pipeline from '../../../sales/seed/report/Pipeline_by_Stage.json' with { type: 'json' };
import reportFolder from '../../../sales/seed/reportFolder/Sales_Reports.json' with { type: 'json' };
import leadActivity from '../../../sales/seed/reportType/LeadActivity.json' with { type: 'json' };
import opportunityType from '../../../sales/seed/reportType/Opportunity.json' with { type: 'json' };
import { formats, list, num, object, oneOf, seed, str, yes, PATHS, RELATIVE_DATES } from './schema.js';

const AGGREGATES = ['Sum', 'Average', 'Maximum', 'Minimum', 'Median', 'Unique', 'RowCount'];
const OPERATORS = ['equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'contains', 'notContain', 'startsWith', 'endsWith', 'isNull', 'in', 'notIn', 'between'];
const INTERVALS = ['INTERVAL_THISWEEK', 'INTERVAL_LASTWEEK', 'INTERVAL_NEXTWEEK', 'INTERVAL_THISMONTH', 'INTERVAL_LASTMONTH', 'INTERVAL_NEXTMONTH', 'INTERVAL_CURRENTQ', 'INTERVAL_PREVQ', 'INTERVAL_CURY', 'INTERVAL_PREVY', 'INTERVAL_LAST7', 'INTERVAL_LAST30', 'INTERVAL_LAST90', 'INTERVAL_NEXT7', 'INTERVAL_NEXT30', 'INTERVAL_TODAY', 'INTERVAL_CUSTOM'];
const group = object({ field: str(PATHS), sortOrder: oneOf(['Asc', 'Desc']), dateGranularity: oneOf(['Day', 'Week', 'Month', 'Quarter', 'Year'], 'For a date.') }, ['field']);
const summary = object({ aggregate: oneOf(AGGREGATES, 'RowCount counts the records and takes no column.'), column: str() }, ['aggregate']);

export const REPORTS = formats({
  report: {
    about: 'A question about the records, answered as a list, in groups, or as a table with a chart.',
    name: 'Letters, numbers and single underscores: Estimates_by_Status.',
    notes: [
      'Saving puts it in use at once.',
      'reportType is the name of a report type. A new object has one with its own name: Job__c. For Sales: LeadList, AccountList, ContactList, Opportunity, Activity (tasks), Event, CampaignList. describe_object names it.',
      'format: Tabular is a plain list, Summary has groupingsDown (up to three), Matrix has groupingsDown and groupingsAcross.',
      'A sum shows for each group when the column has aggregateTypes.',
      'chart.groupingColumn is one of the groupings.',
    ],
    schema: object({
      name: str('The same as the label.'), description: str(), folder: str('A reportFolder: Sales_Reports. Left out: none.'), format: oneOf(['Tabular', 'Summary', 'Matrix']), scope: oneOf(['organization', 'user'], 'All records, or mine.'), reportType: str(),
      columns: list(object({ field: str(PATHS), aggregateTypes: list(oneOf(AGGREGATES.filter((a) => a !== 'RowCount'))) }, ['field'])), groupingsDown: list(group), groupingsAcross: list(group),
      filter: object({ criteriaItems: list(object({ column: str(PATHS), operator: oneOf(OPERATORS), value: str(`A checkbox takes True or False. A comma separates several values. ${RELATIVE_DATES}`) }, ['column', 'operator', 'value'])), booleanFilter: str('1 AND (2 OR 3)') }),
      timeFrameFilter: object({ dateColumn: str(), interval: oneOf(INTERVALS), startDate: str(), endDate: str() }, ['dateColumn', 'interval']),
      chart: object({ chartType: oneOf(['HorizontalBar', 'VerticalColumn', 'Bar', 'Line', 'Donut', 'Funnel', 'HorizontalBarStacked', 'VerticalColumnStacked']), groupingColumn: str(), chartSummaries: list(summary), title: str(), showValues: yes() }, ['chartType', 'groupingColumn', 'chartSummaries']),
      showDetails: yes('The single records.'), showGrandTotal: yes(), showSubTotals: yes(), sortColumn: str(), sortOrder: oneOf(['Asc', 'Desc']), rowLimit: num(),
    }, ['name', 'format', 'reportType', 'columns']),
    examples: [seed(pipeline), seed(openLeads)],
  },
  dashboard: {
    about: 'Numbers and charts of several reports on one page.',
    name: 'Letters, numbers and single underscores: Week_at_a_Glance.',
    notes: ['Save the reports first: each part names one.', 'The page is a grid of 12 columns. Nothing may overlap: columnIndex + colSpan is at most 12, and the next row starts at rowIndex + rowSpan.', 'Three or four numbers (Metric, 3 wide, 4 high) with two charts (6 wide, 8 high) below them look good.', 'Saving puts it in use at once.'],
    schema: object({
      title: str('The same as the label.'), description: str(), folder: str('A dashboardFolder: Sales_Dashboards.'), dashboardType: oneOf(['LoggedInUser']), gridColumns: num('12'), theme: oneOf(['light']),
      dashboardGridComponents: list(object({
        columnIndex: num(), rowIndex: num(), colSpan: num(), rowSpan: num(),
        dashboardComponent: object({ title: str(), componentType: oneOf(['Metric', 'Bar', 'Column', 'Line', 'Donut', 'Funnel', 'BarStacked', 'ColumnStacked', 'Gauge', 'FlexTable']), report: str('The API name of the report.'), chartSummary: summary, groupingColumn: str('One of the report\'s groupings. Not for Metric.'), displayUnits: oneOf(['Auto', 'Integer', 'Thousands', 'Millions']), showValues: yes(), showPercentage: yes(), showTotal: yes() }, ['title', 'componentType', 'report']),
      }, ['columnIndex', 'rowIndex', 'colSpan', 'rowSpan', 'dashboardComponent'])),
    }, ['title', 'dashboardType', 'gridColumns', 'dashboardGridComponents']),
    examples: [
      seed(salesOverview),
      {
        name: 'Leads_at_a_Glance', label: 'Leads at a Glance',
        body: {
          title: 'Leads at a Glance', dashboardType: 'LoggedInUser', gridColumns: 12, theme: 'light',
          dashboardGridComponents: [
            { columnIndex: 0, rowIndex: 0, colSpan: 4, rowSpan: 4, dashboardComponent: { title: 'Open leads', componentType: 'Metric', report: 'Open_Leads_by_Status', chartSummary: { aggregate: 'RowCount' }, displayUnits: 'Auto', showValues: true } },
            { columnIndex: 4, rowIndex: 0, colSpan: 8, rowSpan: 8, dashboardComponent: { title: 'Open leads by status', componentType: 'Column', report: 'Open_Leads_by_Status', chartSummary: { aggregate: 'RowCount' }, groupingColumn: 'Status', displayUnits: 'Auto', showValues: true } },
          ],
        },
      },
    ],
  },
  reportType: {
    about: 'What a report can be about: an object, alone or together with a record it leads to.',
    name: 'The object\'s own name for the first one: Job__c.',
    notes: ['A new object and a new lookup bring theirs along, so one is rarely made by hand.'],
    schema: object({ label: str(), category: str(), baseObject: str(), deployed: yes(), joins: list(object({ relationship: str('The lookup without __c or Id: Customer__r, Who.'), object: str(), required: yes() }, ['relationship'])) }, ['label', 'baseObject', 'deployed']),
    examples: [seed(opportunityType), seed(leadActivity)],
  },
  reportFolder: {
    about: 'A folder for reports.', name: 'Letters, numbers and single underscores.', notes: [],
    schema: object({ label: str(), accessType: oneOf(['Public']) }, ['label', 'accessType']),
    examples: [seed(reportFolder), { name: 'Estimate_Reports', label: 'Estimate Reports', body: { label: 'Estimate Reports', accessType: 'Public' } }],
  },
  dashboardFolder: {
    about: 'A folder for dashboards.', name: 'Letters, numbers and single underscores.', notes: [],
    schema: object({ label: str(), accessType: oneOf(['Public']) }, ['label', 'accessType']),
    examples: [seed(dashboardFolder), { name: 'Estimate_Dashboards', label: 'Estimate Dashboards', body: { label: 'Estimate Dashboards', accessType: 'Public' } }],
  },
});
