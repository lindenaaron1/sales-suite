import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DesignKind, JsonObject } from '../../src/contracts.js';
import { mergePaths, referencesOf } from '../../src/design-store/references.js';
import { CRM, field, testPlatform, type TestPlatform } from '../support/platform.js';

const design = (kind: DesignKind, name: string, body: JsonObject) => ({ kind, name, label: name, body });
const report = (name: string, reportType: string, body: JsonObject) => design('report', name, { format: 'Tabular', reportType, ...body });

it('finds what the settings of an action name', () => {
  const found = referencesOf('quickAction', 'Lead.Book', { type: 'LightningWebComponent', stage: 'Not a setting', settings: { stage: 'Visit agreed', leadStatus: 'Contacted', template: 'First_Contact' } });
  expect(found.map((r) => [r.kind, r.object, r.path])).toEqual(expect.arrayContaining([['field', 'Opportunity', 'StageName'], ['field', 'Lead', 'Status'], ['emailTemplate', null, 'First_Contact']]));
  expect(found.filter((r) => r.path === 'StageName')).toHaveLength(1);
});

it('finds the fields that the formulas of an automation name, however they are written', () => {
  const start = (filterFormula: string) => ({ object: 'Lead', triggerType: 'RecordAfterSave', recordTriggerType: 'Update', filterFormula });
  const fields = (body: JsonObject): readonly string[] => [...new Set(referencesOf('flow', 'One', body).filter((r) => r.kind === 'field').map((r) => `${r.object}.${r.path}`.toLowerCase()))].sort();
  for (const formula of ['$Record.Is_Old__c', 'AND($Record.Is_Old__c, TRUE)', '{!$record.is_old__C}', '$RECORD.is_old__c = {!$Flow.InterviewGuid}']) expect(fields({ start: start(formula) }), formula).toEqual(['lead.is_old__c']);
  expect(fields({ start: start('OR({!$Record.Is_Old__c}, $Record.Fee__c > 1)') }), 'one with braces and one without').toEqual(['lead.fee__c', 'lead.is_old__c']);
  expect(fields({ start: start('{!$Record.Status} = "$Record.Fee__c {!$Record.Company}"') }), 'what stands in quotes is a text').toEqual(['lead.status']);
  const lookup = { name: 'Find', label: 'Find', object: 'Account', getFirstRecordOnly: true, storeOutputAutomatically: true };
  expect(fields({ recordLookups: [lookup], formulas: [{ name: 'F', dataType: 'String', expression: 'Find.Name & {!Find.Phone}' }] })).toEqual(['account.name', 'account.phone']);
  const condition = { conditions: [{ leftValueReference: '$record.Status', operator: 'EqualTo', rightValue: { elementReference: '$RECORD.Fee__c' } }] };
  expect(fields({ start: { ...start('TRUE') }, decisions: [{ name: 'Ask', label: 'Ask', rules: [{ name: 'So', label: 'So', conditionLogic: 'and', ...condition }] }] })).toEqual(['lead.fee__c', 'lead.status']);
});

const DESIGNS = [
  ...CRM,
  field('Task.Result__c', 'Result', { type: 'Text', length: 40 }),
  field('Task.Site__c', 'Site', { type: 'Text', length: 40 }),
  field('Lead.Site__c', 'Site', { type: 'Text', length: 40 }),
  field('Lead.Note_1__c', 'Note 1', { type: 'Text', length: 40 }),
  field('Lead.Note_2__c', 'Note 2', { type: 'Text', length: 40 }),
  field('Lead.Second_Zone__c', 'Second Zone', { type: 'Lookup', referenceTo: 'Zone__c' }),
  field('Zone__c.Region__c', 'Region', { type: 'Text', length: 40 }),
  field('Opportunity.Second_Lead__c', 'Second Lead', { type: 'Lookup', referenceTo: 'Lead' }),

  design('layout', 'Lead.Lists', {
    layoutSections: [{ label: 'Site', layoutColumns: [{ layoutItems: [{ field: 'Site__c', behavior: 'Edit' }, { field: 'Second_Zone__c', behavior: 'Edit' }] }] }],
    relatedContent: { relatedContentItems: [{ layoutItem: { field: 'Second_Zone__c', behavior: 'Readonly' } }] },
    relatedLists: [
      { relatedList: 'RelatedActivityList', fields: ['Subject', 'Site__c', 'Who.Site__c'], sortField: 'Site__c', sortOrder: 'Desc' },
      { relatedList: 'Opportunity.Lead__c', fields: ['Name', 'Amount'] },
      { relatedList: 'Opportunity.Second_Lead__c', fields: ['Name'] },
    ],
  }),
  design('page', 'Lead_Lists', {
    sobjectType: 'Lead',
    flexiPageRegions: [{ itemInstances: [{ componentInstance: { componentName: 'lst:dynamicRelatedList', componentInstanceProperties: [
      { name: 'relatedListApiName', value: 'Task.WhoId' },
      { name: 'relatedListFieldAliases', value: null, valueList: { valueListItems: [{ value: 'Result__c' }] } },
      { name: 'adminFilters', value: null, valueList: { valueListItems: [{ value: '{"field":"Status","operator":"equals","value":"Completed"}' }] } },
    ] } }] }],
  }),

  design('reportType', 'Calls', { label: 'Calls', baseObject: 'Task', joins: [{ relationship: 'Who', object: 'Lead', required: true }] }),
  report('By_path', 'Calls', { columns: [{ field: 'Who.Note_1__c' }], filter: { criteriaItems: [{ column: 'Lead.Zone__r.Region__c', operator: 'equals', value: 'x' }] } }),
  report('Buckets', 'Lead', { buckets: [{ developerName: 'Size', sourceColumnName: 'Deal_Size__c' }], columns: [{ field: 'Size' }] }),
  report('Crossed', 'Lead', { crossFilters: [{ operation: 'with', primaryTableColumn: 'Id', relatedTable: 'Task', relatedTableJoinColumn: 'WhoId', criteriaItems: [{ column: 'Result__c', operator: 'equals', value: 'x' }] }] }),
  report('Paired', 'Lead$Task.WhoId', { columns: [{ field: 'Company' }, { field: 'Task$Result__c' }], aggregates: [{ developerName: 'F', calculatedFormula: 'Lead$Fee__c:SUM / RowCount', isActive: true }] }),
  design('dashboard', 'Board', { dashboardGridComponents: [{ dashboardComponent: { report: 'By_path', groupingColumn: 'Who.Note_2__c' } }] }),
];

let p: TestPlatform;
beforeAll(async () => { p = await testPlatform(DESIGNS); });
afterAll(() => p.db.close());

const uses = async (name: string) => (await p.designs.whereUsed(p.ctx(), { kind: 'field', name })).map((u) => `${u.kind} ${u.name}`).sort();

const lists = async () => (await p.designs.get(p.ctx(), { kind: 'layout', name: 'Lead.Lists' }))!;

describe('what a report uses', () => {
  it('is found through paths, buckets, cross filters, joined objects and formulas', async () => {
    expect(await uses('Lead.Note_1__c')).toEqual(['report By_path']);
    expect(await uses('Zone__c.Region__c')).toEqual(['report By_path']);
    expect(await uses('Lead.Deal_Size__c')).toEqual(['report Buckets']);
    expect(await uses('Task.Result__c')).toEqual(['page Lead_Lists', 'report Crossed', 'report Paired']);
    expect(await uses('Lead.Fee__c')).toEqual(['field Lead.Priority__c', 'report Paired']);
    expect(await uses('Lead.Note_2__c')).toEqual(['dashboard Board']);
    expect(await uses('Task.WhoId')).toEqual(expect.arrayContaining(['page Lead_Lists', 'report By_path', 'report Crossed', 'report Paired', 'reportType Calls']));
  });

  it('is not claimed by a field of the same name on another object', async () => {
    await p.designs.seed(p.ctx('migration'), [report('Task_sites', 'Calls', { columns: [{ field: 'Site__c' }] })], { existing: 'keep' });
    expect(await uses('Task.Site__c')).toContain('report Task_sites');
    expect(await uses('Lead.Site__c')).not.toContain('report Task_sites');
  });

  it('follows the report type when that changes', async () => {
    await p.designs.seed(p.ctx('migration'), [
      design('reportType', 'Moving', { label: 'Moving', baseObject: 'Task' }), report('Moved', 'Moving', { columns: [{ field: 'Site__c' }] }),
    ], { existing: 'keep' });
    expect(await uses('Lead.Site__c')).not.toContain('report Moved');
    await p.designs.save(p.ctx('builder'), { ...design('reportType', 'Moving', { label: 'Moving', baseObject: 'Lead' }), baseVersion: 1 });
    expect(await uses('Lead.Site__c')).toContain('report Moved');
  });
});

describe('a deleted field and the related lists of a layout', () => {
  it('knows whose column it is', async () => {
    expect(await uses('Opportunity.Amount')).toEqual(['field Account.Total_Won__c', 'layout Lead.Lists']);
    expect(await uses('Lead.Second_Zone__c')).toEqual(['layout Lead.Lists']);
  });

  it('takes the column off the list of its own object only', async () => {
    await p.designs.remove(p.ctx('builder'), { kind: 'report', name: 'Task_sites' });
    await p.schema.deleteField(p.ctx('builder'), 'Task', 'Site__c');
    const { body } = await lists();
    expect((body['relatedLists'] as JsonObject[])[0]).toEqual({ relatedList: 'RelatedActivityList', fields: ['Subject', 'Who.Site__c'] });
    expect(JSON.stringify(body['layoutSections'])).toContain('Site__c');
  });

  it('takes a field of the page itself off the sections, and off lists that reach it through a lookup', async () => {
    await p.designs.remove(p.ctx('builder'), { kind: 'report', name: 'Moved' });
    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Site__c');
    await p.schema.deleteField(p.ctx('builder'), 'Lead', 'Second_Zone__c');
    const { body } = await lists();
    expect(body['layoutSections']).toEqual([{ label: 'Site', layoutColumns: [{ layoutItems: [] }] }]);
    expect(body['relatedContent']).toEqual({ relatedContentItems: [] });
    expect((body['relatedLists'] as JsonObject[])[0]!['fields']).toEqual(['Subject']);
  });

  it('takes the whole list off with the lookup it hangs on', async () => {
    await p.schema.deleteField(p.ctx('builder'), 'Opportunity', 'Second_Lead__c');
    expect(((await lists()).body['relatedLists'] as JsonObject[]).map((l) => l['relatedList'])).toEqual(['RelatedActivityList', 'Opportunity.Lead__c']);
  });
});

it('reads a text full of references that are never closed at once', () => {
  const began = performance.now();
  expect(mergePaths('{!'.repeat(40_000))).toEqual([]);
  expect(performance.now() - began).toBeLessThan(1_000);
  expect(mergePaths('{!Lead.Company} {! TODAY() - 1} {!Lead.City')).toEqual(['Lead.Company']);
}, 60_000);
